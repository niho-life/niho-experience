import type { Pool, PoolClient } from "pg";
import { recordBookingEvent, requestChannelReconciliation } from "./booking-status.ts";
import { StoreAccessDeniedError, StoreError, StoreValidationError } from "./errors.ts";
import { isHostAccountId } from "./host-accounts.ts";
import { HAS_HOST_ACCESS } from "./host-mail-shared.ts";
import { lockTeam, requireCurrentOwner, type HostTeamActor } from "./host-team.ts";
import { lockProviderInventory } from "./inventory.ts";
import { enqueueCalendarRecalculation } from "./inventory-outbox.ts";
import { enqueueProviderClosedOfficeNotice } from "./office-notices.ts";
import { lockConsents } from "./payout-account-consents.ts";
import { isoValue, type DbRow } from "./rows.ts";
import { nihoSupportSnapshotSql } from "./sales-kind.ts";
import { withTransaction } from "./transaction.ts";
import { assertStoreIdentifier } from "./validation.ts";

/*
 * What still stands in the way of closing a host (#942, owner decision 2026-12-02). Read only: nothing here changes a booking, a refund
 * or a payout, and closing itself is a later step. The rule is the owner's: a host closes only when everything is settled, and a state whose
 * outcome is not known yet (a payment under review, a transfer whose result is unknown, a hold a late payment could still confirm) counts as
 * "not yet". Money already settled may still come back as a refund or a dispute after closing; the NIHO office handles that (decision A).
 *
 * The checks follow what the store already leans on: #assertNoReservationsAfter (repository.ts) for bookings, holds and partner reservations,
 * and payoutState (host-sales-platform.ts) for platform money, where only paid/transferred/cancelled is settled.
 */

/** One kind of thing to clear before closing, in the order the host screen lists them. */
export const PROVIDER_CLOSURE_BLOCKERS = [
  "UPCOMING_BOOKINGS",
  "HOLDS",
  "APPROVALS",
  "PAYMENT_REVIEWS",
  "CANCELLATION_REQUESTS",
  "REFUNDS",
  "DISPUTES",
  "PAYOUTS",
  "PARTNER_RESERVATIONS",
  "OFFICE",
  "MESSAGES",
  "QUEUED",
] as const;
export type ProviderClosureBlockerKind = typeof PROVIDER_CLOSURE_BLOCKERS[number];

export interface ProviderClosureBlocker {
  readonly kind: ProviderClosureBlockerKind;
  /** How many rows of this kind; always at least 1 (a kind with none is left out). */
  readonly count: number;
}

export interface ProviderClosureCheck {
  readonly providerId: string;
  /** Empty when nothing is left: the host could close. */
  readonly blockers: readonly ProviderClosureBlocker[];
  readonly checkedAtUtc: string;
}

/**
 * A checkout that lapsed can still be paid: Stripe retries a webhook for up to three days, and a late payment turns the booking into
 * PAYMENT_REVIEW (repository.ts). An expired checkout with no payment recorded counts as unknown until this long after the hold ended.
 */
export const LATE_PAYMENT_GRACE_HOURS = 72;

/** Mail and office notices count as queued only this long after they were made (see QUEUED in the check). */
export const QUEUED_WINDOW_HOURS = 72;

const CHECK_SQL = `
  SELECT
    -- Confirmed bookings whose session has not ended (an ongoing one counts). No occurrence row: its snapshot's end; neither: unknown, so it counts.
    (SELECT count(*) FROM bookings b
       LEFT JOIN schedule_occurrences o ON o.provider_id=b.provider_id AND o.occurrence_id=b.occurrence_id
      WHERE b.provider_id=$1 AND b.status='CONFIRMED'
        AND COALESCE(o.end_at,(b.occurrence_snapshot->>'endUtc')::timestamptz,'infinity'::timestamptz) > clock_timestamp()) AS upcoming_bookings,
    -- Every hold (a lapsed one stays HOLD until the sweep and may still be paid), and an expired checkout a late payment could still confirm.
    (SELECT count(*) FROM bookings b
       LEFT JOIN booking_guests g ON g.provider_id=b.provider_id AND g.booking_id=b.id
      WHERE b.provider_id=$1 AND (
        (b.status='HOLD' AND g.approval_status IS DISTINCT FROM 'PENDING')
        OR (b.status='EXPIRED' AND b.stripe_payment_ref IS NULL AND g.checkout_session_ref IS NOT NULL
            AND b.hold_expires_at > clock_timestamp() - make_interval(hours => $2::int)))) AS holds,
    -- Requests the NIHO office has not decided yet (MANAGED_20, NIHO_SUPPORT_15).
    (SELECT count(*) FROM bookings b
       JOIN booking_guests g ON g.provider_id=b.provider_id AND g.booking_id=b.id
      WHERE b.provider_id=$1 AND b.status='HOLD' AND g.approval_status='PENDING') AS approvals,
    (SELECT count(*) FROM bookings b WHERE b.provider_id=$1 AND b.status='PAYMENT_REVIEW') AS payment_reviews,
    (SELECT count(*) FROM booking_cancellation_requests r WHERE r.provider_id=$1 AND r.status='OPEN') AS cancellation_requests,
    (SELECT count(*) FROM booking_refunds r
      WHERE r.provider_id=$1 AND (r.status IN ('REQUESTED','PENDING') OR (r.status='FAILED' AND r.closed_at IS NULL AND r.superseded_by IS NULL))) AS refunds,
    (SELECT count(*) FROM managed_booking_disputes d WHERE d.provider_id=$1 AND d.status IN ('NEEDS_RESPONSE','UNDER_REVIEW')) AS disputes,
    (
      -- Platform money captured for a booking whose payout is not settled; no payout row yet counts too (payoutState: received but not
      -- paid). Only the current state of each payout counts, never an old row of its history, and a sale refunded in full is left out only
      -- when nothing about it is still open:
      --   AGENT_15: cancelled, or transferred with every refund and lost dispute already taken in (a later one is rechecked by the job and
      --     becomes an adjustment, counted below);
      --   MANAGED_20: its compensation paid. Any other state counts, refunded or not (a recalculation after a refund leaves
      --     ADJUSTMENT_REQUIRED). With no compensation yet, only a sale refunded or lost in full has nothing to pay;
      --   NIHO Support: its month's statement had nothing to pay, or its transfer arrived and the booking's line still matches its refunds
      --     and lost disputes (payoutState: a refund after the payout is not settled).
      (SELECT count(*) FROM (
         SELECT b.id,
                CASE WHEN ${nihoSupportSnapshotSql("b.seller_snapshot")} THEN 'support'
                     WHEN b.seller_snapshot->>'salesPlan'='SUPPORTED_15' AND b.seller_snapshot->>'sellerParty'='PROVIDER'
                       AND b.seller_snapshot->>'feeBasisPoints'='1500' THEN 'agent'
                     WHEN b.seller_snapshot->>'salesPlan'='MANAGED_20' AND b.seller_snapshot->>'feeBasisPoints'='2000'
                       AND COALESCE(b.seller_snapshot->>'sellerParty','NIHO')='NIHO' THEN 'managed'
                END AS source,
                date_trunc('month',(b.occurrence_snapshot->>'localDate')::date)::date AS payout_month,
                (SELECT l.amount FROM payment_ledger_entries l WHERE l.provider_id=b.provider_id AND l.booking_id=b.id
                  AND l.kind='PAYMENT_CAPTURED' ORDER BY l.created_at DESC LIMIT 1) AS captured,
                COALESCE((SELECT sum(r.amount) FROM booking_refunds r
                  WHERE r.provider_id=b.provider_id AND r.booking_id=b.id AND r.status='SUCCEEDED'),0) AS refunded,
                COALESCE((SELECT sum(d.amount) FROM managed_booking_disputes d
                  WHERE d.provider_id=b.provider_id AND d.booking_id=b.id AND d.status='LOST'),0) AS lost
           FROM bookings b
          WHERE b.provider_id=$1 AND b.seller_snapshot->>'chargeMode'='PLATFORM'
            AND EXISTS (SELECT 1 FROM payment_ledger_entries l
                         WHERE l.provider_id=b.provider_id AND l.booking_id=b.id AND l.kind='PAYMENT_CAPTURED')
       ) sale
       WHERE sale.source IS NULL
          OR (sale.source='agent' AND NOT EXISTS (SELECT 1 FROM experience_agent_payouts a
               WHERE a.provider_id=$1 AND a.booking_id=sale.id
                 AND (a.status='CANCELLED' OR (a.status='TRANSFERRED' AND a.refunded_amount=sale.refunded AND a.disputed_amount=sale.lost))))
          OR (sale.source='managed' AND (
               EXISTS (SELECT 1 FROM managed_provider_compensations m WHERE m.provider_id=$1 AND m.booking_id=sale.id AND m.status <> 'PAID')
               OR (NOT EXISTS (SELECT 1 FROM managed_provider_compensations m WHERE m.provider_id=$1 AND m.booking_id=sale.id)
                   AND sale.refunded + sale.lost < sale.captured)))
          OR (sale.source='support' AND NOT EXISTS (SELECT 1 FROM experience_support_payout_statements s
               WHERE s.provider_id=$1 AND s.payout_month=sale.payout_month AND (
                 s.status='NOTHING_TO_PAY'
                 OR (s.status='COMMANDED'
                     AND EXISTS (SELECT 1 FROM experience_support_payout_lines line
                                  WHERE line.statement_id=s.id AND line.provider_id=$1 AND line.booking_id=sale.id
                                    AND line.refunded_amount=sale.refunded AND line.disputed_amount=sale.lost)
                     AND EXISTS (SELECT 1 FROM experience_support_payout_commands c
                       JOIN experience_support_payout_transfers t ON t.command_id=c.id
                      WHERE c.statement_id=s.id AND t.status='TRANSFERRED' AND t.payout_status='PAID' AND t.payout_arrived_at IS NOT NULL))))))
      + (SELECT count(*) FROM experience_agent_payout_adjustments j
          WHERE j.provider_id=$1 AND j.status IN ('REVERSAL_PENDING','RESULT_UNKNOWN','OFFSET_PENDING','REVIEW_REQUIRED'))
      + (SELECT count(*) FROM experience_booking_settlements s
          WHERE s.provider_id=$1 AND (s.status <> 'SETTLED' OR s.compensation_status NOT IN ('NOT_REQUIRED','TRANSFERRED')))
      -- A failed transfer is retried with a new command (prepareCompensation); only the latest command of each booking and action counts.
      + (SELECT count(*) FROM (
           SELECT DISTINCT ON (c.booking_id,c.action) c.status FROM experience_settlement_commands c
            WHERE c.provider_id=$1 ORDER BY c.booking_id,c.action,c.created_at DESC,c.command_id DESC
         ) latest WHERE latest.status <> 'TRANSFERRED')
      + (SELECT count(*) FROM experience_product_sales_plan_states p WHERE p.provider_id=$1 AND p.phase <> 'ACTIVE')
      -- Checkouts of the switch still under way only (a finished switch has none left unresolved).
      + (SELECT count(*) FROM experience_sales_plan_transition_checkouts c
           JOIN experience_product_sales_plan_states p ON p.provider_id=c.provider_id AND p.product_id=c.product_id AND p.transition_command_id=c.command_id
          WHERE c.provider_id=$1 AND c.status IN ('PENDING','UNKNOWN'))
    ) AS payouts,
    (
      (SELECT count(*) FROM external_reservations e
        WHERE e.provider_id=$1 AND ((e.status IN ('PENDING','CONFIRMED') AND e.source_end_at > clock_timestamp()) OR e.needs_review))
      + (SELECT count(*) FROM external_reservation_conflict_cases c WHERE c.provider_id=$1 AND c.status='OPEN')
      + (SELECT count(*) FROM channel_runtime_incidents i WHERE i.provider_id=$1 AND i.resolved_at IS NULL)
    ) AS partner_reservations,
    -- An office member who took a session that has not started yet.
    (SELECT count(*) FROM occurrence_assignments a
       JOIN schedule_occurrences o ON o.provider_id=a.provider_id AND o.occurrence_id=a.occurrence_id
      WHERE a.provider_id=$1 AND a.released_at IS NULL AND o.end_at > clock_timestamp()) AS office,
    (
      (SELECT count(*) FROM guest_question_threads t WHERE t.provider_id=$1 AND t.needs_reply)
      -- A reply still being sent, or one that failed and no later reply reached the guest (the host's 要対応 reads it the same way).
      + (SELECT count(*) FROM guest_question_messages m
          WHERE m.provider_id=$1 AND (m.delivery_status IN ('PENDING','SENDING') OR (m.delivery_status='FAILED' AND NOT EXISTS (
            SELECT 1 FROM guest_question_messages later
             WHERE later.provider_id=m.provider_id AND later.thread_id=m.thread_id AND later.author IN ('HOST','SUPPORT')
               AND later.delivery_status IS DISTINCT FROM 'FAILED' AND (later.created_at,later.id) > (m.created_at,m.id)))))
    ) AS messages,
    -- Mail and office notices queued lately: nothing to decide, they go out on their own. An older one still queued is not waiting for
    -- anything (its sender is off, or it was given up), so waiting would not clear it; it is no booking or money, so it is left out.
    (
      (SELECT count(*) FROM outbox_messages m
        WHERE m.provider_id=$1 AND m.processed_at IS NULL AND m.created_at > clock_timestamp() - make_interval(hours => $3::int))
      + (SELECT count(*) FROM experience_office_notices n
          WHERE n.provider_id=$1 AND n.status IN ('PENDING','SENDING') AND n.created_at > clock_timestamp() - make_interval(hours => $3::int))
    ) AS queued,
    to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS checked_at`;

const COLUMN: Record<ProviderClosureBlockerKind, string> = {
  UPCOMING_BOOKINGS: "upcoming_bookings",
  HOLDS: "holds",
  APPROVALS: "approvals",
  PAYMENT_REVIEWS: "payment_reviews",
  CANCELLATION_REQUESTS: "cancellation_requests",
  REFUNDS: "refunds",
  DISPUTES: "disputes",
  PAYOUTS: "payouts",
  PARTNER_RESERVATIONS: "partner_reservations",
  OFFICE: "office",
  MESSAGES: "messages",
  QUEUED: "queued",
};

function count(row: DbRow, column: string): number {
  const value = Number(row[column]);
  if (!Number.isSafeInteger(value) || value < 0) throw new StoreError("The closure check returned an invalid count.");
  return value;
}

/** The blockers the check found, in the screen's order, from one row of CHECK_SQL. */
function blockersOf(row: DbRow | undefined): readonly ProviderClosureBlocker[] {
  if (!row || typeof row.checked_at !== "string") throw new StoreError("The closure check returned no row.");
  return PROVIDER_CLOSURE_BLOCKERS
    .map((kind) => ({ kind, count: count(row, COLUMN[kind]) }))
    .filter((blocker) => blocker.count > 0);
}

/**
 * What closing took down, by count only (no names, contacts or amounts). Written to the closure record and shown nowhere else: the host
 * screen says what closing does before it happens, not afterwards.
 */
export interface ProviderClosureSummary {
  /** Pages and bookings stopped (self-stopped; the external channel slots close by the usual reconciliation). */
  readonly listings: number;
  /** Articles about the host taken off the site. */
  readonly articles: number;
  /** 街の人 listings removed. */
  readonly peopleListings: number;
  /** Member profiles taken off the site (their photos with them). */
  readonly memberProfiles: number;
  /** The host's bio (0 or 1). */
  readonly hostBio: number;
  /** Host photos revoked: their files are deleted by the media cleanup job. */
  readonly photos: number;
  /** Memberships ended, the OWNER's included. */
  readonly members: number;
  /** Open team and product-operator invitations ended. */
  readonly invitations: number;
  /** Product-operator grants ended. */
  readonly operatorGrants: number;
  /** The Google calendar connection and the bookings feed (each 0 or 1). */
  readonly googleCalendar: number;
  /** 1 when the Google grant is left in place at Google because another host's connection is plainly the same person's. */
  readonly googleGrantKept: number;
  readonly calendarFeed: number;
  /** Mail addresses and push subscriptions of people who have no host left. */
  readonly notificationAddresses: number;
  readonly pushSubscriptions: number;
  /** Payout-account consents withdrawn. */
  readonly payoutConsents: number;
  /** Seller disclosure copied and erased (0 or 1). */
  readonly sellerDisclosure: number;
}

export type ProviderCloseResult =
  | {
    readonly outcome: "CLOSED";
    readonly closedAtUtc: string;
    readonly summary: ProviderClosureSummary;
    /**
     * The sealed Google refresh token whose connection the close deleted, so the caller can revoke it at Google after the commit (a failure
     * there changes nothing here). Null when the host had no Google calendar. Server only: never logged, never sent to a browser.
     */
    readonly sealedGoogleRefreshToken: string | null;
  }
  /** It was closed already, by this very OWNER (a second press, another tab): nothing changed. */
  | { readonly outcome: "ALREADY_CLOSED"; readonly closedAtUtc: string }
  /** Something is still open: nothing changed. The same kinds `closureBlockers` reports. */
  | { readonly outcome: "BLOCKED"; readonly blockers: readonly ProviderClosureBlocker[] }
  /** The name typed to confirm is not the host's: nothing changed. */
  | { readonly outcome: "NAME_MISMATCH" };

/** The host's name as the /host console shows it (HostAccountRepository.listProviderMemberships): the one the OWNER types to confirm. */
const HOST_NAME_SQL = `SELECT coalesce(nullif(btrim(public_profile.public_display_name), ''), nullif(btrim(seller.provider_display_name), ''), provider.id) AS name
   FROM experience_providers provider
   LEFT JOIN experience_provider_public_profiles public_profile ON public_profile.provider_id=provider.id
   LEFT JOIN experience_host_seller_profiles seller ON seller.provider_id=provider.id
  WHERE provider.id=$1`;

/**
 * The typed name is the host's when they read the same: width and composed forms folded (NFKC), spaces at either end and runs of spaces
 * ignored. The account screen folds the same way before it lets the button be pressed (apps/web/src/host/closure.ts).
 */
export function sameProviderName(typed: string, name: string): boolean {
  const fold = (value: string) => value.normalize("NFKC").trim().replace(/\s+/g, " ");
  return fold(name).length > 0 && fold(typed) === fold(name);
}

const COMMAND_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** People whose last host this was: no active membership left anywhere, no product-operator grant, no invitation's grace. */
const LOST_ALL_ACCESS = (user: string) => `NOT ${HAS_HOST_ACCESS(user)}`;

async function rowCount(client: PoolClient, sql: string, params: readonly unknown[]): Promise<number> {
  const result = await client.query(sql, params as unknown[]);
  return result.rowCount ?? 0;
}

/**
 * Takes the closed host's seller disclosure down (#942): first a copy of what was shown (特定商取引法の表示), kept seven years for the guests
 * of past bookings, whose own snapshot holds only the seller's name and the page's address; then the row keeps no personal field (WITHDRAWN).
 * 0 when there was nothing shown.
 */
async function withdrawSellerDisclosure(client: PoolClient, providerId: string, actorId: string): Promise<number> {
  const found = await client.query<DbRow>(
    `SELECT method,seller_kind,seller_display_name,representative_name,public_address,public_phone,public_email,external_url,
            consent_version,consented_at,consented_by_actor_id,version
       FROM provider_seller_disclosures WHERE provider_id=$1 FOR UPDATE`,
    [providerId],
  );
  const row = found.rows[0];
  if (!row || (row.method !== "NATIVE" && row.method !== "EXTERNAL")) return 0;
  await client.query(
    `INSERT INTO provider_seller_disclosure_snapshots
       (provider_id,reason,disclosure_version,method,seller_kind,seller_display_name,representative_name,public_address,public_phone,
        public_email,external_url,consent_version,consented_at,consented_by_actor_id,captured_by_actor_id)
     VALUES ($1,'PROVIDER_CLOSED',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [providerId, row.version, row.method, row.seller_kind, row.seller_display_name, row.representative_name, row.public_address,
      row.public_phone, row.public_email, row.external_url, row.consent_version, row.consented_at, row.consented_by_actor_id, actorId],
  );
  await client.query(
    `UPDATE provider_seller_disclosures
        SET method='WITHDRAWN',representative_name=NULL,public_address=NULL,public_phone=NULL,public_email=NULL,external_url=NULL,
            withdrawn_at=clock_timestamp(),withdrawn_by_actor_id=$2,version=version+1,updated_at=clock_timestamp()
      WHERE provider_id=$1`,
    [providerId, actorId],
  );
  return 1;
}

/** Stops every page and its bookings, as 「公開を止める」 does on each, with the reason PROVIDER_CLOSED. */
async function stopListings(client: PoolClient, providerId: string, actorId: string): Promise<number> {
  const stopped = await client.query<{ product_id: string; booking_publication_id: string | number | null; version: string | number; selling: boolean }>(
    `UPDATE experience_product_publication_states
        SET self_stopped_at=clock_timestamp(),version=version+1,updated_at=clock_timestamp()
      WHERE provider_id=$1 AND current_publication_id IS NOT NULL AND self_stopped_at IS NULL
      RETURNING product_id,booking_publication_id,version,
                (booking_publication_id IS NOT NULL AND operations_suspended_at IS NULL AND owner_resume_required=false) AS selling`,
    [providerId],
  );
  for (const row of stopped.rows) {
    if (row.selling) {
      await recordBookingEvent(client, { providerId, productId: row.product_id, version: Number(row.version) },
        Number(row.booking_publication_id), "STOPPED", "PROVIDER_CLOSED", actorId);
    }
  }
  // The partner sites' slots close too (a no-op without an active channel listing).
  await requestChannelReconciliation(client, providerId, "provider_closed");
  return stopped.rowCount ?? 0;
}

/**
 * The host's Google calendar (its rows; the grant itself is revoked by the caller after the commit) and the bookings feed.
 *
 * Revoking at Google ends the grant of that Google account to NIHO as a whole, so it would also cut another host connected with the same
 * Google account (its busy reads turn REVOKED and its bookings close). The grant is kept (not handed back to revoke) when another host's
 * connection is plainly the same person's: connected by the same host account, or reading or writing one of the same calendars. A
 * different host account on the same Google account with other calendars cannot be told apart here (no Google identity is stored).
 */
async function disconnectCalendars(client: PoolClient, providerId: string): Promise<{ readonly sealed: string | null; readonly google: number; readonly googleShared: number; readonly feed: number }> {
  const connection = await client.query<{ encrypted_refresh_token: string; shared: boolean }>(
    `DELETE FROM provider_google_connections c WHERE c.provider_id=$1
      RETURNING c.encrypted_refresh_token,
        EXISTS (SELECT 1 FROM provider_google_connections other
                 WHERE other.provider_id<>c.provider_id
                   AND (other.connected_by_actor_id=c.connected_by_actor_id
                        OR other.busy_calendar_id IN (c.busy_calendar_id,c.booking_calendar_id)
                        OR other.booking_calendar_id IN (c.busy_calendar_id,c.booking_calendar_id))) AS shared`,
    [providerId],
  );
  const deleted = connection.rows[0];
  const sealed = deleted && !deleted.shared ? deleted.encrypted_refresh_token : null;
  await client.query("DELETE FROM provider_google_calendars WHERE provider_id=$1", [providerId]);
  await client.query("DELETE FROM provider_google_calendar_inventory WHERE provider_id=$1", [providerId]);
  if (deleted) {
    // As 「接続を解除」 does: the resource calendars wait for a connection that will not come, and availability is recalculated.
    await client.query(
      `UPDATE resource_google_calendars SET sync_status='STALE',fresh_until=NULL,sync_dirty=true,
         next_sync_due_at=clock_timestamp(),sync_claim_id=NULL,sync_claimed_by=NULL,sync_lease_expires_at=NULL,failing_since=NULL,updated_at=clock_timestamp()
        WHERE provider_id=$1 AND enabled=true`,
      [providerId],
    );
    await enqueueCalendarRecalculation(client, { providerId, aggregateType: "google_calendar", aggregateId: providerId, cause: "provider_closed" });
  }
  const feed = await rowCount(client, "DELETE FROM provider_calendar_feeds WHERE provider_id=$1", [providerId]);
  return { sealed, google: deleted ? 1 : 0, googleShared: deleted?.shared === true ? 1 : 0, feed };
}

/** Reads what a host's OWNER would have to clear before closing it, and closes it. */
export class ProviderClosureRepository {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  /**
   * What stands in the way of closing `providerId`, for its current OWNER only (it reads money). Read in one snapshot, so the counts agree
   * with each other. An empty `blockers` means nothing is left; it is not a promise: closing must check again in its own transaction.
   */
  async closureBlockers(input: HostTeamActor): Promise<ProviderClosureCheck> {
    assertStoreIdentifier(input?.providerId, "providerId");
    if (!isHostAccountId(input?.hostAccountId)) throw new StoreValidationError("hostAccountId must be an Experience host account ID.");
    return withTransaction(this.#pool, async (client) => {
      // One snapshot for every count. Not READ ONLY: the OWNER check takes a share lock on the membership.
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
      await requireCurrentOwner(client, input);
      const result = await client.query<DbRow>(CHECK_SQL, [input.providerId, LATE_PAYMENT_GRACE_HOURS, QUEUED_WINDOW_HOURS]);
      const blockers = blockersOf(result.rows[0]);
      return { providerId: input.providerId, blockers, checkedAtUtc: String(result.rows[0]!.checked_at) };
    });
  }

  /**
   * Closes `providerId` for good (#942), by its current OWNER, in one transaction: everything below happens, or (on any failure) nothing.
   *
   * - The same check as `closureBlockers`, again, after the locks a booking takes (the provider's inventory) and the team's: a booking that
   *   came in between the screen's read and this press is seen here, and the host does not close (BLOCKED, nothing changed).
   * - Pages and bookings stop; the seller disclosure is copied, then erased; the bio, the photos, the member profiles, the 街の人 listings and
   *   the articles about the host come off the site; every membership (the OWNER's too) and open invitation ends; the Google calendar and the
   *   bookings feed are cut; the mail addresses and push subscriptions of people with no host left are deleted; the payout-account consent is
   *   withdrawn. Bookings, payments, refunds, payouts, consents and published versions stay (owner decision A: what comes in after closing,
   *   a refund or a dispute, is the NIHO office's).
   * - The OWNER confirms by typing the host's name (NAME_MISMATCH otherwise, nothing changed).
 * - Idempotent: once closed, the same OWNER pressing again (any command, any name) gets ALREADY_CLOSED; anyone else is refused.
   *
   * The caller revokes `sealedGoogleRefreshToken` at Google after this returns.
   */
  async close(input: HostTeamActor & { readonly commandId: string; readonly confirmName: string }): Promise<ProviderCloseResult> {
    assertStoreIdentifier(input?.providerId, "providerId");
    if (!isHostAccountId(input?.hostAccountId)) throw new StoreValidationError("hostAccountId must be an Experience host account ID.");
    if (typeof input.commandId !== "string" || !COMMAND_ID.test(input.commandId)) throw new StoreValidationError("commandId must be a lowercase UUID.");
    if (typeof input.confirmName !== "string" || input.confirmName.length > 400) throw new StoreValidationError("confirmName must be the host's name.");
    const { providerId, hostAccountId: actorId, commandId } = input;
    return withTransaction(this.#pool, async (client) => {
      // The order every other writer of these takes: the inventory (bookings, stops, the office's suspension), the OWNER's row, the open
      // invitations, the team, the provider's row, the consents. Two presses of close take turns on the inventory lock, so the closed mark
      // is read here without a row lock.
      await lockProviderInventory(client, providerId);
      const provider = await client.query<DbRow>("SELECT closed_at,closed_by_actor_id FROM experience_providers WHERE id=$1", [providerId]);
      const closed = provider.rows[0];
      if (!closed) throw new StoreAccessDeniedError();
      if (closed.closed_at !== null) {
        // Asked before the OWNER check: closing ended that OWNER's membership.
        if (closed.closed_by_actor_id !== actorId) throw new StoreAccessDeniedError();
        return { outcome: "ALREADY_CLOSED", closedAtUtc: isoValue(closed, "closed_at") };
      }
      await requireCurrentOwner(client, input, "FOR UPDATE");
      const named = await client.query<{ name: string }>(HOST_NAME_SQL, [providerId]);
      if (!sameProviderName(input.confirmName, named.rows[0]?.name ?? "")) return { outcome: "NAME_MISMATCH" };
      // An invitation's acceptance locks its row and then the team (host-team-invitations.ts): the open ones are taken before the team.
      await client.query(
        "SELECT 1 FROM provider_team_invitations WHERE provider_id=$1 AND accepted_at IS NULL AND revoked_at IS NULL ORDER BY id FOR UPDATE",
        [providerId]);
      const teamRevision = await lockTeam(client, providerId);
      // The provider's row after the team, FOR NO KEY UPDATE: a membership's foreign-key check (KEY SHARE) never waits for it, while the
      // membership trigger's FOR SHARE does (0116), so a member added at this moment waits for the close and is then refused.
      await client.query("SELECT 1 FROM experience_providers WHERE id=$1 FOR NO KEY UPDATE", [providerId]);
      await lockConsents(client, providerId);

      const check = await client.query<DbRow>(CHECK_SQL, [providerId, LATE_PAYMENT_GRACE_HOURS, QUEUED_WINDOW_HOURS]);
      const blockers = blockersOf(check.rows[0]);
      if (blockers.length > 0) return { outcome: "BLOCKED", blockers };

      const sellerDisclosure = await withdrawSellerDisclosure(client, providerId, actorId);
      const listings = await stopListings(client, providerId, actorId);
      await enqueueProviderClosedOfficeNotice(client, providerId);

      const payoutConsents = await rowCount(client,
        `UPDATE provider_payout_account_consents SET revoked_at=GREATEST(clock_timestamp(),consented_at),revoked_by_actor_id=$2
          WHERE provider_id=$1 AND revoked_at IS NULL`,
        [providerId, actorId]);
      await client.query(
        `UPDATE provider_publication_readiness
            SET payment_reuse_consent_accepted=false,payment_reuse_consent_version=NULL,payment_reuse_consented_at=NULL,
                version=version+1,updated_at=clock_timestamp()
          WHERE provider_id=$1 AND payment_reuse_consent_accepted`,
        [providerId]);

      const hostBio = await rowCount(client, "DELETE FROM provider_host_bios WHERE provider_id=$1", [providerId]);
      const memberProfiles = await rowCount(client,
        `UPDATE experience_provider_member_profile_publications
            SET withdrawn_at=clock_timestamp(),photo_consent_withdrawn_at=clock_timestamp()
          WHERE provider_id=$1 AND withdrawn_at IS NULL`,
        [providerId]);
      await client.query(
        "UPDATE experience_provider_member_proxy_permissions SET revoked_at=clock_timestamp() WHERE provider_id=$1 AND revoked_at IS NULL",
        [providerId]);
      await client.query(
        `UPDATE experience_provider_member_profiles SET pending_consent_method=NULL,pending_consent_at=NULL,pending_consent_by=NULL
          WHERE provider_id=$1 AND pending_consent_method IS NOT NULL`,
        [providerId]);
      // The photos (the host's and its members'): unselected and revoked, so the media cleanup job deletes their files.
      await client.query("DELETE FROM experience_provider_media_selection WHERE provider_id=$1", [providerId]);
      const photos = await rowCount(client,
        "UPDATE experience_provider_media_assets SET state='REVOKED' WHERE provider_id=$1 AND state='READY'",
        [providerId]);
      await client.query("UPDATE experience_provider_media_state SET version=version+1,updated_at=clock_timestamp() WHERE provider_id=$1", [providerId]);
      const peopleListings = await rowCount(client, "DELETE FROM experience_people_listings WHERE provider_id=$1", [providerId]);
      const articles = await rowCount(client,
        `UPDATE guide_articles SET status='STOPPED',current_publication_id=NULL,revision=revision+1,updated_at=clock_timestamp()
          WHERE subject_kind='PROVIDER' AND subject_provider_id=$1 AND status='PUBLISHED'`,
        [providerId]);

      // The team: every membership ends (the trigger dates it), and nobody can join a closed host again (also the trigger).
      const ended = await client.query<{ member_identity_id: string }>(
        `UPDATE provider_memberships SET active=false,ended_reason='PROVIDER_CLOSED',updated_at=clock_timestamp()
          WHERE provider_id=$1 AND active RETURNING member_identity_id`,
        [providerId]);
      await client.query("UPDATE provider_team_revisions SET version=$2,updated_at=clock_timestamp() WHERE provider_id=$1", [providerId, teamRevision + 1]);
      const teamInvitations = await rowCount(client,
        `UPDATE provider_team_invitations SET revoked_at=GREATEST(clock_timestamp(),created_at),email=NULL,email_key=NULL
          WHERE provider_id=$1 AND accepted_at IS NULL AND revoked_at IS NULL`,
        [providerId]);
      const operatorInvitations = await rowCount(client,
        `UPDATE product_operator_invitations SET state='REVOKED',revoked_at=clock_timestamp(),revision=revision+1,updated_at=clock_timestamp()
          WHERE provider_id=$1 AND state='PENDING'`,
        [providerId]);
      const operators = await client.query<{ operator_identity_id: string }>(
        `UPDATE product_operator_grants SET active=false,revoked_at=clock_timestamp(),version=version+1,updated_at=clock_timestamp()
          WHERE provider_id=$1 AND active RETURNING operator_identity_id`,
        [providerId]);

      const calendars = await disconnectCalendars(client, providerId);

      // Mail and push go to people; only those who have no host left lose theirs (someone still in another host keeps them).
      const people = [...new Set([...ended.rows.map((row) => row.member_identity_id), ...operators.rows.map((row) => row.operator_identity_id)])];
      const notificationAddresses = people.length === 0 ? 0 : await rowCount(client,
        `DELETE FROM host_notification_addresses a WHERE a.host_identity_id=ANY($1::text[]) AND ${LOST_ALL_ACCESS("a.host_identity_id")}`,
        [people]);
      if (people.length > 0) {
        await client.query(
          `DELETE FROM host_notification_address_confirmations c WHERE c.host_identity_id=ANY($1::text[]) AND ${LOST_ALL_ACCESS("c.host_identity_id")}`,
          [people]);
      }
      const pushSubscriptions = people.length === 0 ? 0 : await rowCount(client,
        `DELETE FROM host_push_subscriptions s WHERE s.host_identity_id=ANY($1::text[]) AND ${LOST_ALL_ACCESS("s.host_identity_id")}`,
        [people]);

      const summary: ProviderClosureSummary = {
        listings, articles, peopleListings, memberProfiles, hostBio, photos,
        members: ended.rowCount ?? 0,
        invitations: teamInvitations + operatorInvitations,
        operatorGrants: operators.rowCount ?? 0,
        googleCalendar: calendars.google,
        googleGrantKept: calendars.googleShared,
        calendarFeed: calendars.feed,
        notificationAddresses, pushSubscriptions, payoutConsents, sellerDisclosure,
      };
      const marked = await client.query<DbRow>(
        "UPDATE experience_providers SET closed_at=clock_timestamp(),closed_by_actor_id=$2 WHERE id=$1 RETURNING closed_at",
        [providerId, actorId]);
      await client.query(
        `INSERT INTO experience_provider_closures (provider_id,command_id,closed_by_actor_id,closed_at,summary)
         VALUES ($1,$2::uuid,$3,$4,$5::jsonb)`,
        [providerId, commandId, actorId, marked.rows[0]!.closed_at, JSON.stringify(summary)]);
      return { outcome: "CLOSED", closedAtUtc: isoValue(marked.rows[0]!, "closed_at"), summary, sealedGoogleRefreshToken: calendars.sealed };
    });
  }
}
