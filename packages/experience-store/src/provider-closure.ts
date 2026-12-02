import type { Pool } from "pg";
import { StoreError, StoreValidationError } from "./errors.ts";
import { isHostAccountId } from "./host-accounts.ts";
import { requireCurrentOwner, type HostTeamActor } from "./host-team.ts";
import type { DbRow } from "./rows.ts";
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
      -- Platform money captured for a booking whose payout is not settled: no payout row yet counts too (payoutState: received but not
      -- paid). AGENT_15 is settled when transferred or cancelled, MANAGED_20 when paid, NIHO Support when its month's statement has nothing
      -- to pay or its transfer has arrived at the bank.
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
                  WHERE r.provider_id=b.provider_id AND r.booking_id=b.id AND r.status='SUCCEEDED'),0) AS refunded
           FROM bookings b
          WHERE b.provider_id=$1 AND b.seller_snapshot->>'chargeMode'='PLATFORM'
            AND EXISTS (SELECT 1 FROM payment_ledger_entries l
                         WHERE l.provider_id=b.provider_id AND l.booking_id=b.id AND l.kind='PAYMENT_CAPTURED')
       ) sale
       WHERE sale.source IS NULL
          OR (sale.source='agent' AND NOT EXISTS (SELECT 1 FROM experience_agent_payouts a
               WHERE a.provider_id=$1 AND a.booking_id=sale.id AND a.status IN ('TRANSFERRED','CANCELLED')))
          -- The office prepares MANAGED_20 compensation by hand; a sale refunded in full has nothing to pay and may never get a row.
          OR (sale.source='managed' AND sale.refunded < sale.captured AND NOT EXISTS (SELECT 1 FROM managed_provider_compensations m
               WHERE m.provider_id=$1 AND m.booking_id=sale.id AND m.status='PAID'))
          OR (sale.source='support' AND NOT EXISTS (SELECT 1 FROM experience_support_payout_statements s
               WHERE s.provider_id=$1 AND s.payout_month=sale.payout_month AND (
                 s.status='NOTHING_TO_PAY'
                 OR (s.status='COMMANDED' AND EXISTS (SELECT 1 FROM experience_support_payout_commands c
                       JOIN experience_support_payout_transfers t ON t.command_id=c.id
                      WHERE c.statement_id=s.id AND t.status='TRANSFERRED' AND t.payout_status='PAID' AND t.payout_arrived_at IS NOT NULL))))))
      + (SELECT count(*) FROM experience_agent_payout_adjustments j
          WHERE j.provider_id=$1 AND j.status IN ('REVERSAL_PENDING','RESULT_UNKNOWN','OFFSET_PENDING','REVIEW_REQUIRED'))
      + (SELECT count(*) FROM experience_booking_settlements s
          WHERE s.provider_id=$1 AND (s.status <> 'SETTLED' OR s.compensation_status NOT IN ('NOT_REQUIRED','TRANSFERRED')))
      + (SELECT count(*) FROM experience_settlement_commands c WHERE c.provider_id=$1 AND c.status <> 'TRANSFERRED')
      + (SELECT count(*) FROM experience_product_sales_plan_states p WHERE p.provider_id=$1 AND p.phase <> 'ACTIVE')
      + (SELECT count(*) FROM experience_sales_plan_transition_checkouts c WHERE c.provider_id=$1 AND c.status IN ('PENDING','UNKNOWN'))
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
      + (SELECT count(*) FROM guest_question_messages m WHERE m.provider_id=$1 AND m.delivery_status IN ('PENDING','SENDING','FAILED'))
    ) AS messages,
    -- Mail and office notices still queued: nothing to decide, they go out on their own.
    (
      (SELECT count(*) FROM outbox_messages m WHERE m.provider_id=$1 AND m.processed_at IS NULL)
      + (SELECT count(*) FROM experience_office_notices n WHERE n.provider_id=$1 AND n.status IN ('PENDING','SENDING'))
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

/** Reads what a host's OWNER would have to clear before closing it. */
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
      const result = await client.query<DbRow>(CHECK_SQL, [input.providerId, LATE_PAYMENT_GRACE_HOURS]);
      const row = result.rows[0];
      if (!row || typeof row.checked_at !== "string") throw new StoreError("The closure check returned no row.");
      const blockers = PROVIDER_CLOSURE_BLOCKERS
        .map((kind) => ({ kind, count: count(row, COLUMN[kind]) }))
        .filter((blocker) => blocker.count > 0);
      return { providerId: input.providerId, blockers, checkedAtUtc: row.checked_at };
    });
  }
}
