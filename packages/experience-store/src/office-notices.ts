import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { StoreNotFoundError, StoreValidationError } from "./errors.ts";
import type { DbRow } from "./rows.ts";
import { withTransaction } from "./transaction.ts";

/*
 * 事務局への知らせ (#711): the first time a host's page is published and the first time a host's bookings open, one email to
 * the office's mailbox (EXPERIENCE_MAIL_REPLY_TO). The row is queued in the transaction that made the change, keyed by
 * (provider, kind), so a notice is never queued twice. It carries public names and an experience title only: no guest and no
 * owner address. The mail job claims one row at a time with a lease and reports SENT, RETRY or FAILED (as the inquiry mails).
 */

export const OFFICE_NOTICE_KINDS = [
  "FIRST_PAGE_PUBLISHED",
  "FIRST_BOOKING_OPENED",
  "PROVIDER_CLOSED",
  "CLOSED_PROVIDER_EXTERNAL_RESERVATION",
] as const;
export type OfficeNoticeKind = (typeof OFFICE_NOTICE_KINDS)[number];
export type OfficeNoticeOutcome = "SENT" | "RETRY" | "FAILED";
export type OfficeNoticeStatus = "PENDING" | "SENDING" | "SENT" | "FAILED";

export const OFFICE_NOTICE_LIMITS = { attempts: 5, claimLimitMax: 50, leaseSecondsMin: 30, leaseSecondsMax: 3600 } as const;

export interface ClaimedOfficeNotice {
  readonly providerId: string;
  readonly kind: OfficeNoticeKind;
  readonly dedupeKey: string;
  readonly attempts: number;
  /** Changes with every claim: the report of this claim must carry it, so a worker whose lease ran out changes nothing. */
  readonly claimToken: string;
  readonly hostName: string;
  readonly hostNameEn: string | null;
  readonly route: "SELF" | "OFFICE";
  readonly experienceTitle: string | null;
  readonly channelListings: readonly {
    readonly site: string;
    readonly accountRef: string;
    readonly productId: string;
    readonly externalProductId: string;
    readonly externalOptionId: string | null;
  }[];
  readonly externalReservation: {
    readonly site: string;
    readonly accountRef: string;
    readonly productId: string;
    readonly externalProductId: string;
    readonly externalOptionId: string | null;
    readonly sourceStartAtUtc: string;
    readonly sourceEndAtUtc: string;
    readonly status: "PENDING" | "CONFIRMED";
  } | null;
  readonly createdAt: string;
}

/** What the host had done before this change: decided before the write, in the provider's locked transaction. */
export interface HostFirsts {
  readonly firstPage: boolean;
  readonly firstBooking: boolean;
}

/**
 * Whether this host has ever had a page published (any experience with first_published_at) or bookings opened (any OPENED
 * event, the migration's BACKFILL included: a host that was already selling is not new). Call under the provider's lock.
 */
export async function readHostFirsts(client: PoolClient, providerId: string): Promise<HostFirsts> {
  const result = await client.query<{ page: boolean; booking: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM experience_product_publication_states WHERE provider_id=$1 AND first_published_at IS NOT NULL) AS page,
            EXISTS (SELECT 1 FROM experience_product_booking_events WHERE provider_id=$1 AND kind='OPENED') AS booking`,
    [providerId],
  );
  return { firstPage: result.rows[0]?.page !== true, firstBooking: result.rows[0]?.booking !== true };
}

/** Queues the notices a change earned, in its transaction. Repeats and existing hosts add nothing (the key). */
export async function enqueueOfficeNotices(
  client: PoolClient,
  providerId: string,
  productId: string,
  firsts: HostFirsts,
  opened: boolean,
): Promise<void> {
  const kinds: OfficeNoticeKind[] = [];
  if (firsts.firstPage) kinds.push("FIRST_PAGE_PUBLISHED");
  if (opened && firsts.firstBooking) kinds.push("FIRST_BOOKING_OPENED");
  if (kinds.length === 0) return;
  const facts = await client.query<DbRow>(
    `SELECT profile.public_display_name,profile.public_display_name_en,
            (registration.provider_id IS NOT NULL) AS self_registered,
            COALESCE(publication.public_title,product.public_title) AS title
       FROM experience_providers provider
       LEFT JOIN experience_provider_public_profiles profile ON profile.provider_id=provider.id
       LEFT JOIN experience_provider_self_registrations registration ON registration.provider_id=provider.id
       LEFT JOIN experience_products product ON product.provider_id=provider.id AND product.id=$2
       LEFT JOIN experience_product_publication_states state ON state.provider_id=provider.id AND state.product_id=$2
       LEFT JOIN experience_product_publications publication ON publication.id=state.current_publication_id
      WHERE provider.id=$1`,
    [providerId, productId],
  );
  const row = facts.rows[0];
  const payload = {
    hostName: typeof row?.public_display_name === "string" ? row.public_display_name : providerId,
    hostNameEn: typeof row?.public_display_name_en === "string" ? row.public_display_name_en : null,
    route: row?.self_registered === true ? "SELF" : "OFFICE",
    experienceTitle: typeof row?.title === "string" ? row.title : null,
  };
  for (const kind of kinds) {
    await client.query(
      "INSERT INTO experience_office_notices (provider_id,kind,payload) VALUES ($1,$2,$3::jsonb) ON CONFLICT (provider_id,kind) DO NOTHING",
      [providerId, kind, JSON.stringify(payload)],
    );
  }
}

/** One notice for closing a host, with only the external mapping facts staff need to finish the hand-off. */
export async function enqueueProviderClosedOfficeNotice(client: PoolClient, providerId: string): Promise<void> {
  const facts = await client.query<DbRow>(
    `SELECT COALESCE(NULLIF(btrim(profile.public_display_name),''),provider.id) AS host_name,
            profile.public_display_name_en,
            COALESCE(jsonb_agg(jsonb_build_object(
              'site',account.site,'accountRef',account.id,'productId',listing.product_id,
              'externalProductId',listing.external_product_id,
              'externalOptionId',NULLIF(listing.external_option_id,'')) ORDER BY account.site,account.id,listing.id)
              FILTER (WHERE listing.id IS NOT NULL),'[]'::jsonb) AS channel_listings
       FROM experience_providers provider
       LEFT JOIN experience_provider_public_profiles profile ON profile.provider_id=provider.id
       LEFT JOIN channel_external_accounts account ON account.provider_id=provider.id
       LEFT JOIN channel_listings listing ON listing.account_id=account.id AND listing.provider_id=provider.id
      WHERE provider.id=$1
      GROUP BY provider.id,profile.public_display_name,profile.public_display_name_en`,
    [providerId],
  );
  const row = facts.rows[0];
  if (!row) throw new StoreNotFoundError("provider");
  const payload = {
    hostName: typeof row.host_name === "string" ? row.host_name : providerId,
    hostNameEn: typeof row.public_display_name_en === "string" ? row.public_display_name_en : null,
    route: "OFFICE",
    experienceTitle: null,
    channelListings: Array.isArray(row.channel_listings) ? row.channel_listings : [],
  };
  await client.query(
    `INSERT INTO experience_channel_office_notices (provider_id,kind,dedupe_key,payload)
     VALUES ($1,'PROVIDER_CLOSED','PROVIDER_CLOSED',$2::jsonb)
     ON CONFLICT (provider_id,kind,dedupe_key) DO NOTHING`,
    [providerId, JSON.stringify(payload)],
  );
}

export interface ClosedProviderExternalReservationNotice {
  readonly providerId: string;
  readonly accountRef: string;
  readonly site: string;
  readonly externalAccountId: string;
  readonly externalReservationId: string;
  readonly productId: string;
  readonly externalProductId: string;
  readonly externalOptionId: string;
  readonly sourceStartAtUtc: string;
  readonly sourceEndAtUtc: string;
  readonly status: "PENDING" | "CONFIRMED";
}

/**
 * A closed host can still receive a reservation from an external site before staff completes the manual hand-off.
 * The source reservation identity is hashed for a bounded, non-personal dedupe key. Re-reading the same reservation adds no mail.
 */
export async function enqueueClosedProviderExternalReservationNotice(
  client: PoolClient,
  input: ClosedProviderExternalReservationNotice,
): Promise<void> {
  const provider = await client.query<DbRow>(
    `SELECT COALESCE(NULLIF(btrim(profile.public_display_name),''),provider.id) AS host_name,
            profile.public_display_name_en,product.public_title
       FROM experience_providers provider
       LEFT JOIN experience_provider_public_profiles profile ON profile.provider_id=provider.id
       LEFT JOIN experience_products product ON product.provider_id=provider.id AND product.id=$2
      WHERE provider.id=$1 AND provider.closed_at IS NOT NULL`,
    [input.providerId, input.productId],
  );
  const row = provider.rows[0];
  if (!row) return;
  const dedupeKey = createHash("sha256").update(JSON.stringify([
    input.site, input.externalAccountId, input.externalReservationId,
  ]), "utf8").digest("hex");
  const payload = {
    hostName: typeof row.host_name === "string" ? row.host_name : input.providerId,
    hostNameEn: typeof row.public_display_name_en === "string" ? row.public_display_name_en : null,
    route: "OFFICE",
    experienceTitle: typeof row.public_title === "string" ? row.public_title : null,
    externalReservation: {
      site: input.site,
      accountRef: input.accountRef,
      productId: input.productId,
      externalProductId: input.externalProductId,
      externalOptionId: input.externalOptionId || null,
      sourceStartAtUtc: input.sourceStartAtUtc,
      sourceEndAtUtc: input.sourceEndAtUtc,
      status: input.status,
    },
  };
  await client.query(
    `INSERT INTO experience_channel_office_notices (provider_id,kind,dedupe_key,payload)
     VALUES ($1,'CLOSED_PROVIDER_EXTERNAL_RESERVATION',$2,$3::jsonb)
     ON CONFLICT (provider_id,kind,dedupe_key) DO NOTHING`,
    [input.providerId, dedupeKey, JSON.stringify(payload)],
  );
}

function boundedInteger(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new StoreValidationError(`${name} must be an integer from ${min} to ${max}.`);
  return value;
}

const PUBLICATION_NOTICE_QUEUE = "experience_office_notices";
const CHANNEL_NOTICE_QUEUE = "experience_channel_office_notices";

async function claimNoticeQueue(
  client: PoolClient,
  queue: typeof PUBLICATION_NOTICE_QUEUE | typeof CHANNEL_NOTICE_QUEUE,
  limit: number,
  leaseSeconds: number,
): Promise<DbRow[]> {
  const key = queue === CHANNEL_NOTICE_QUEUE ? "dedupe_key" : "kind";
  await client.query(
    `UPDATE ${queue} SET status='FAILED',lease_until=NULL
      WHERE status='SENDING' AND lease_until <= clock_timestamp() AND attempts >= $1`,
    [OFFICE_NOTICE_LIMITS.attempts],
  );
  const claimed = await client.query<DbRow>(
    `WITH due AS (
       SELECT provider_id,kind,${key} AS notice_key FROM ${queue}
        WHERE status IN ('PENDING','SENDING') AND attempts < $3 AND (lease_until IS NULL OR lease_until <= clock_timestamp())
        ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED
     )
     UPDATE ${queue} n
        SET status='SENDING',attempts=n.attempts+1,claim_token=gen_random_uuid(),lease_until=clock_timestamp() + make_interval(secs => $2)
       FROM due WHERE n.provider_id=due.provider_id AND n.kind=due.kind AND n.${key}=due.notice_key
     RETURNING n.provider_id,n.kind,n.${key} AS dedupe_key,n.attempts,n.claim_token,n.payload,n.created_at`,
    [limit, leaseSeconds, OFFICE_NOTICE_LIMITS.attempts],
  );
  return claimed.rows;
}

export class OfficeNotices {
  readonly #pool: Pool;

  constructor(pool: Pool) { this.#pool = pool; }

  /** Up to `limit` due notices (PENDING, or SENDING with a lease that ran out), each claimed with a lease. */
  async claimNotices(options: { limit: number; leaseSeconds: number }): Promise<ClaimedOfficeNotice[]> {
    const limit = boundedInteger(options?.limit, "limit", 1, OFFICE_NOTICE_LIMITS.claimLimitMax);
    const leaseSeconds = boundedInteger(options?.leaseSeconds, "leaseSeconds", OFFICE_NOTICE_LIMITS.leaseSecondsMin, OFFICE_NOTICE_LIMITS.leaseSecondsMax);
    const claimed = await withTransaction(this.#pool, async (client) => {
      const channel = await claimNoticeQueue(client, CHANNEL_NOTICE_QUEUE, limit, leaseSeconds);
      const publication = channel.length < limit ? await claimNoticeQueue(client, PUBLICATION_NOTICE_QUEUE, limit - channel.length, leaseSeconds) : [];
      return [...channel, ...publication];
    });
    return claimed.map((row): ClaimedOfficeNotice => {
      const payload = (row.payload ?? {}) as Record<string, unknown>;
      return {
        providerId: String(row.provider_id),
        kind: String(row.kind) as OfficeNoticeKind,
        dedupeKey: String(row.dedupe_key),
        attempts: Number(row.attempts),
        claimToken: String(row.claim_token),
        hostName: typeof payload.hostName === "string" ? payload.hostName : String(row.provider_id),
        hostNameEn: typeof payload.hostNameEn === "string" ? payload.hostNameEn : null,
        route: payload.route === "SELF" ? "SELF" : "OFFICE",
        experienceTitle: typeof payload.experienceTitle === "string" ? payload.experienceTitle : null,
        channelListings: Array.isArray(payload.channelListings) ? payload.channelListings.flatMap((item) => {
          if (!item || typeof item !== "object" || Array.isArray(item)) return [];
          const value = item as Record<string, unknown>;
          if ([value.site, value.accountRef, value.productId, value.externalProductId].some((entry) => typeof entry !== "string")) return [];
          return [{
            site: String(value.site), accountRef: String(value.accountRef), productId: String(value.productId),
            externalProductId: String(value.externalProductId),
            externalOptionId: typeof value.externalOptionId === "string" ? value.externalOptionId : null,
          }];
        }) : [],
        externalReservation: (() => {
          const value = payload.externalReservation;
          if (!value || typeof value !== "object" || Array.isArray(value)) return null;
          const item = value as Record<string, unknown>;
          if ([item.site, item.accountRef, item.productId, item.externalProductId, item.sourceStartAtUtc, item.sourceEndAtUtc]
            .some((entry) => typeof entry !== "string") || (item.status !== "PENDING" && item.status !== "CONFIRMED")) return null;
          return {
            site: String(item.site), accountRef: String(item.accountRef), productId: String(item.productId),
            externalProductId: String(item.externalProductId),
            externalOptionId: typeof item.externalOptionId === "string" ? item.externalOptionId : null,
            sourceStartAtUtc: String(item.sourceStartAtUtc), sourceEndAtUtc: String(item.sourceEndAtUtc), status: item.status,
          };
        })(),
        createdAt: (row.created_at instanceof Date ? row.created_at : new Date(String(row.created_at))).toISOString(),
      };
    }).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** What the mail worker reports for one claimed notice. RETRY goes back with a backoff while attempts remain. */
  /** Reports the claim `claimToken` names. A report from an earlier claim (its lease ran out and another worker claimed) changes nothing. */
  async recordNotice(providerId: string, kind: OfficeNoticeKind, outcome: OfficeNoticeOutcome, claimToken: string, dedupeKey: string = kind): Promise<OfficeNoticeStatus> {
    if (typeof claimToken !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(claimToken)) throw new StoreValidationError("claimToken must be a UUID.");
    if (typeof providerId !== "string" || providerId.length < 1 || providerId.length > 256) throw new StoreValidationError("providerId is not valid.");
    if (!(OFFICE_NOTICE_KINDS as readonly string[]).includes(kind)) throw new StoreValidationError("kind is not valid.");
    if (outcome !== "SENT" && outcome !== "RETRY" && outcome !== "FAILED") throw new StoreValidationError("outcome must be SENT, RETRY or FAILED.");
    const queue = kind === "PROVIDER_CLOSED" || kind === "CLOSED_PROVIDER_EXTERNAL_RESERVATION" ? CHANNEL_NOTICE_QUEUE : PUBLICATION_NOTICE_QUEUE;
    const key = queue === CHANNEL_NOTICE_QUEUE ? "dedupe_key" : "kind";
    const updated = await this.#pool.query<DbRow>(
      `UPDATE ${queue}
          SET status = CASE WHEN $3='SENT' THEN 'SENT' WHEN $3='RETRY' AND attempts < $4 THEN 'PENDING' ELSE 'FAILED' END,
              sent_at = CASE WHEN $3='SENT' THEN clock_timestamp() END,
              lease_until = CASE WHEN $3='RETRY' AND attempts < $4 THEN clock_timestamp() + make_interval(mins => (2 ^ attempts)::int) END,
              claim_token = NULL
        WHERE provider_id=$1 AND kind=$2 AND ${key}=$6 AND status='SENDING' AND claim_token=$5::uuid
        RETURNING status`,
      [providerId, kind, outcome, OFFICE_NOTICE_LIMITS.attempts, claimToken, dedupeKey],
    );
    if (updated.rows[0]) return String(updated.rows[0].status) as OfficeNoticeStatus;
    const current = await this.#pool.query<DbRow>(`SELECT status FROM ${queue} WHERE provider_id=$1 AND kind=$2 AND ${key}=$3`, [providerId, kind, dedupeKey]);
    if (!current.rows[0]) throw new StoreNotFoundError("office notice");
    return String(current.rows[0].status) as OfficeNoticeStatus;
  }
}
