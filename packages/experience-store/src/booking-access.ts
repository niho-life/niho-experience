import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { cancellationTermsOf, freeCancellationDeadlineUtc } from "./cancellation-terms.ts";
import { StoreError, StoreValidationError } from "./errors.ts";
import { meetingGuideForLanguage, validateGuestMeetingGuide, type GuestBookingMeetingGuide } from "./guest-meeting-guides.ts";
import { isoValue, type DbRow } from "./rows.ts";
import { salesKindOf, type SalesKindInput } from "./sales-kind.ts";
import { withTransaction } from "./transaction.ts";
import { productPageFlagsSql } from "./public-publication-scope.ts";
import type { GuestCancellationPolicy } from "./types.ts";

/*
 * 予約者の予約ページ (#285 slice 6, migration 0028, docs/guest-booking.md): a guest opens their booking on this
 * site from a link in an email. The link carries a one-time grant; opening it starts a session for that one
 * booking on that device (the web layer keeps the session id in an HttpOnly cookie). Neither is an account and
 * neither proves who the guest is: the link is a bearer credential for one booking. Only the SHA-256 of a grant
 * token or a session id is stored; the raw values leave this module in the return values only. Nothing here
 * returns the guest's email address, and nothing takes an IP address.
 */

export const BOOKING_ACCESS_LIMITS = {
  /** A grant opens a session within this many days of being issued. */
  grantTtlDays: 30,
  /** Grants and sessions end this many days after the experience ends, whatever else. */
  daysAfterExperience: 30,
  /** A session nobody used for this long ends. */
  sessionIdleDays: 30,
  /** A session's last use is written at most once in this many seconds. */
  touchIntervalSeconds: 3_600,
  /** Link emails one booking gets in an hour through "Find your booking". */
  linkEmailsPerBookingPerHour: 3,
  /** Bookings one "Find your booking" request sends a link for. */
  linkBookingsPerRequest: 10,
  purgeLimitMax: 5_000,
} as const;

/** "Find your booking" puts one row per booking to email in `outbox_messages`; the mail job sends them. */
export const BOOKING_LINK_TOPIC = "booking.access_link";

/** A booking whose page a guest may open: never a hold or an abandoned one. */
export const GUEST_BOOKING_VIEW_STATUSES = ["CONFIRMED", "PAYMENT_REVIEW", "CANCELLED"] as const;
export type GuestBookingViewStatus = (typeof GUEST_BOOKING_VIEW_STATUSES)[number];

/**
 * Bookings "Find your booking" sends a link for: every one whose page opens, a cancelled one included (#885): the guest who
 * cancelled, or whose host did, can still see what became of the refund until the page closes (30 days after the experience).
 */
const LINK_STATUSES = GUEST_BOOKING_VIEW_STATUSES;

export interface BookingAccessGrant {
  /** For `/bookings/open#g=<token>`: in the URL fragment only, never in a path, a query, a log or the outbox. */
  readonly token: string;
  readonly expiresAtUtc: string;
}

export interface OpenedBookingSession {
  /** The cookie's value. It exists only here and in the guest's HttpOnly cookie. */
  readonly sessionId: string;
  readonly publicBookingId: string;
  /** When the session ends at the latest (30 days after the experience): the cookie lives no longer. */
  readonly expiresAtUtc: string;
}

/** What the guest's booking page shows. The guest's own name, never their address. */
export interface GuestBookingView {
  readonly publicBookingId: string;
  readonly status: GuestBookingViewStatus;
  readonly experienceTitle: string;
  readonly experienceSlug: string;
  /**
   * Whether the experience's public page opens (not self-stopped, not suspended, not archived, its media ready: the page readers' own
   * conditions). False means the page is gone, so the booking page does not link to it (#885). Absent is listed.
   */
  readonly experienceListed?: boolean;
  /** Whether that page also takes bookings now: "see other dates" is offered only then. Absent is open. */
  readonly experienceAcceptsBookings?: boolean;
  /** The occurrence as booked (the snapshot), in its own time zone. */
  readonly localDate: string;
  readonly localStartTime: string;
  readonly timeZone: string;
  readonly startUtc: string;
  readonly endUtc: string;
  readonly adultCount: number;
  readonly childCount: number;
  /** What the guest paid, in the currency's smallest unit. */
  readonly totalAmount: number;
  readonly currency: string;
  /** Fixed at booking; null only for a snapshot without one. */
  readonly cancellationPolicy: GuestCancellationPolicy | null;
  /** The guest refund rate within the booking's free-cancellation window. */
  readonly cancellationRefundBasisPoints: number;
  /** When the guest's self-cancellation window ends; null when there is none. */
  readonly freeCancellationUntilUtc: string | null;
  /** The seller's name fixed at booking. */
  readonly hostDisplayName: string;
  /** Legal seller fixed at booking. Additive: hostDisplayName keeps its legacy meaning for old clients. */
  readonly sellerDisplayName?: string;
  /** Actual public provider fixed at booking and localized for this booking. Absent on historical snapshots. */
  readonly providerDisplayName?: string;
  /** Who owns the booking thread, derived only from the immutable seller snapshot. Absent in older fixtures. */
  readonly bookingContact?: "INDEPENDENT" | "NIHO_SUPPORT";
  readonly guestName: string;
  /** The display language chosen at checkout (#59). The page is English only in v0; a "JA" booking gets a Japanese notice. */
  readonly guestLanguage: "EN" | "JA";
  readonly bookedAtUtc: string;
  readonly cancelledAtUtc: string | null;
  /** Who cancelled (取消と返金, #285 slice 7); null while it is not cancelled. */
  readonly cancelledBy: GuestCancelledBy | null;
  /** Why, as a fixed reason (CANCELLATION_REASONS); null while it is not cancelled. */
  readonly cancellationReason: string | null;
  /** The guest's self-cancellation window is still open by the database clock. */
  readonly freeCancellationOpen: boolean;
  /** The experience has ended: nothing is offered any more. */
  readonly experienceEnded: boolean;
  /** The booking's refunds, oldest first; one support settled by hand or tried again is left out. */
  readonly refunds: readonly GuestRefundView[];
  /** The guest's latest "Ask to cancel" while it is open or after support declined it; null otherwise. */
  readonly cancellationRequest: GuestCancellationRequestView | null;
  /** Private logistics captured at payment confirmation; null when the host has not supplied them. */
  readonly meetingGuide?: GuestBookingMeetingGuide | null;
}

export type GuestCancelledBy = "GUEST" | "HOST" | "SUPPORT";

/** A refund as the guest reads it: on its way (Stripe has not finished), done, or failed. */
export interface GuestRefundView {
  readonly status: "PROCESSING" | "REFUNDED" | "FAILED";
  readonly amount: number;
  readonly currency: string;
  /** When Stripe finished it; null until then. */
  readonly refundedAtUtc: string | null;
}

export interface GuestCancellationRequestView {
  readonly status: "OPEN" | "DECLINED";
  readonly requestedAtUtc: string;
  /** Support's words when it declined; null while open (and once erased). */
  readonly declineMessage: string | null;
}

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ANY_CONTROL = /[\u0000-\u001F\u007F]/;
const POLICIES: ReadonlySet<string> = new Set(["FREE_UNTIL_24H", "FREE_UNTIL_48H", "NONE"]);
const END = "(b.occurrence_snapshot->>'endUtc')::timestamptz";

/** A grant token or a session id: 32 random bytes, base64url. */
const isSecret = (value: unknown): value is string => typeof value === "string" && TOKEN.test(value);
const isBookingId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
const digest = (secret: string): Buffer => createHash("sha256").update(secret, "utf8").digest();
const newSecret = (): string => randomBytes(32).toString("base64url");

function boundedInteger(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new StoreValidationError(`${path} must be an integer from ${min} to ${max}.`);
  return value;
}

const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {});

function text(value: unknown, key: string): string {
  if (typeof value !== "string" || value.length === 0) throw new StoreError(`Database returned an invalid ${key}.`);
  return value;
}

function count(value: unknown, key: string): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new StoreError(`Database returned an invalid ${key}.`);
  return parsed;
}

function viewFromRow(row: DbRow): GuestBookingView {
  const occurrence = record(row.occurrence_snapshot);
  const pricing = record(row.pricing_snapshot);
  const seller = record(row.seller_snapshot);
  const providerDisplayName = row.guest_language !== "JA" && typeof seller.providerDisplayNameEn === "string" && seller.providerDisplayNameEn.length > 0
    ? seller.providerDisplayNameEn
    : typeof seller.providerDisplayName === "string" && seller.providerDisplayName.length > 0 ? seller.providerDisplayName : null;
  const salesKind = salesKindOf(seller as SalesKindInput);
  const bookingContact = salesKind === "NIHO_SUPPORT_15" ? "NIHO_SUPPORT" as const
    : salesKind === "DIRECT" && seller.chargeMode === "CONNECT_DIRECT" && seller.salesPlan === "INDEPENDENT_10"
      && seller.sellerParty === "PROVIDER" && seller.feeBasisPoints === 1000 ? "INDEPENDENT" as const : null;
  const policy = typeof pricing.cancellationPolicy === "string" && POLICIES.has(pricing.cancellationPolicy) ? pricing.cancellationPolicy as GuestCancellationPolicy : null;
  const startUtc = text(occurrence.startUtc, "occurrence_snapshot.startUtc");
  const cancellation = cancellationTermsOf(pricing);
  const freeCancellationUntilUtc = freeCancellationDeadlineUtc(startUtc, cancellation.cancellationWindowMinutesBeforeStart);
  const status = text(row.status, "status");
  if (!(GUEST_BOOKING_VIEW_STATUSES as readonly string[]).includes(status)) throw new StoreError("Database returned an invalid status.");
  const isDayOf = status === "CONFIRMED" && isOccurrenceDay(row.db_now, occurrence);
  const rawGuide = row.meeting_guide;
  const guide = status === "CONFIRMED" && rawGuide && typeof rawGuide === "object"
    ? validateGuestMeetingGuide(rawGuide)
    : null;
  return {
    publicBookingId: text(row.public_booking_id, "public_booking_id"),
    status: status as GuestBookingViewStatus,
    experienceTitle: text(row.public_title, "public_title"),
    experienceSlug: text(row.slug, "slug"),
    experienceListed: row.page_visible === true,
    experienceAcceptsBookings: row.booking_open === true,
    localDate: text(occurrence.localDate, "occurrence_snapshot.localDate"),
    localStartTime: text(occurrence.localStartTime, "occurrence_snapshot.localStartTime"),
    timeZone: text(occurrence.timeZone, "occurrence_snapshot.timeZone"),
    startUtc,
    endUtc: text(occurrence.endUtc, "occurrence_snapshot.endUtc"),
    adultCount: count(row.adult_count, "adult_count"),
    childCount: count(row.child_count, "child_count"),
    totalAmount: count(pricing.totalAmount, "pricing_snapshot.totalAmount"),
    currency: text(pricing.currency, "pricing_snapshot.currency"),
    cancellationPolicy: policy,
    cancellationRefundBasisPoints: cancellation.refundBasisPoints,
    freeCancellationUntilUtc,
    hostDisplayName: text(seller.displayName, "seller_snapshot.displayName"),
    ...(bookingContact ? {
      sellerDisplayName: text(seller.displayName, "seller_snapshot.displayName"),
      ...(providerDisplayName ? { providerDisplayName } : {}),
      bookingContact,
    } : {}),
    guestName: text(row.guest_name, "guest_name"),
    guestLanguage: row.guest_language === "JA" ? "JA" : "EN",
    bookedAtUtc: isoValue(row, "created_at"),
    cancelledAtUtc: row.cancelled_at === null || row.cancelled_at === undefined ? null : isoValue(row, "cancelled_at"),
    cancelledBy: CANCELLED_BY.has(String(row.cancelled_by)) ? row.cancelled_by as GuestCancelledBy : null,
    cancellationReason: typeof row.cancellation_reason === "string" ? row.cancellation_reason : null,
    freeCancellationOpen: status === "CONFIRMED" && freeCancellationUntilUtc !== null && Date.parse(freeCancellationUntilUtc) > Date.parse(isoValue(row, "db_now")),
    experienceEnded: row.ended === true,
    refunds: (Array.isArray(row.refunds) ? row.refunds : []).map(refundView),
    cancellationRequest: requestView(row.request),
    // What the guest reads is chosen by the booking's language (#887): the English set when there is one, else the host's own words.
    meetingGuide: guide ? (() => {
      const chosen = meetingGuideForLanguage(guide, row.guest_language === "JA" ? "JA" : "EN");
      return {
        ...chosen.text,
        mapUrl: guide.mapUrl,
        photoAssetId: guide.photoAssetId,
        isDayOf,
        photoUrl: guide.photoAssetId ? `/api/public/bookings/${encodeURIComponent(text(row.public_booking_id, "public_booking_id"))}/meeting-photo` : null,
        inHostLanguage: chosen.inHostLanguage,
        addressJa: chosen.addressJa,
      };
    })() : null,
  };
}

function isOccurrenceDay(databaseNow: unknown, occurrence: Record<string, unknown>): boolean {
  const localDate = occurrence.localDate;
  const timeZone = occurrence.timeZone;
  const now = databaseNow instanceof Date ? databaseNow : typeof databaseNow === "string" ? new Date(databaseNow) : null;
  if (typeof localDate !== "string" || typeof timeZone !== "string" || !now || !Number.isFinite(now.getTime())) return false;
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
    const date = `${parts.find((item) => item.type === "year")?.value}-${parts.find((item) => item.type === "month")?.value}-${parts.find((item) => item.type === "day")?.value}`;
    return date === localDate;
  } catch { return false; }
}

const CANCELLED_BY: ReadonlySet<string> = new Set(["GUEST", "HOST", "SUPPORT"]);

/** A timestamp from a JSON aggregate (PostgreSQL's own text form), as a canonical UTC instant. */
function jsonInstant(value: unknown, key: string): string {
  const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(at)) throw new StoreError(`Database returned an invalid ${key}.`);
  return new Date(at).toISOString();
}

function refundView(value: unknown): GuestRefundView {
  const refund = record(value);
  const status = refund.status === "SUCCEEDED" ? "REFUNDED" : refund.status === "FAILED" ? "FAILED" : "PROCESSING";
  return {
    status,
    amount: count(refund.amount, "booking_refunds.amount"),
    currency: text(refund.currency, "booking_refunds.currency"),
    refundedAtUtc: status === "REFUNDED" && refund.settled_at ? jsonInstant(refund.settled_at, "booking_refunds.settled_at") : null,
  };
}

function requestView(value: unknown): GuestCancellationRequestView | null {
  if (value === null || value === undefined) return null;
  const request = record(value);
  if (request.status !== "OPEN" && request.status !== "DECLINED") return null;
  return {
    status: request.status,
    requestedAtUtc: jsonInstant(request.created_at, "booking_cancellation_requests.created_at"),
    declineMessage: request.status === "DECLINED" && typeof request.decline_message === "string" ? request.decline_message : null,
  };
}

/**
 * The booking a session may act on (取消, #285 slice 7), under the same checks as readBookingSession: its
 * provider and row id, or null alike for anything else. Used inside the cancelling transaction.
 */
export async function sessionBookingRef(client: PoolClient, sessionId: string, publicBookingId: string): Promise<{ providerId: string; bookingId: string; absoluteExpiresAtUtc: string } | null> {
  if (!isSecret(sessionId) || !isBookingId(publicBookingId)) return null;
  const found = await client.query<DbRow>(
    `SELECT s.provider_id, s.booking_id::text AS booking_id, s.absolute_expires_at
       FROM booking_sessions s
       JOIN booking_guests g ON g.provider_id = s.provider_id AND g.booking_id = s.booking_id
       JOIN bookings b ON b.provider_id = s.provider_id AND b.id = s.booking_id
      WHERE s.session_hash = $1 AND b.public_booking_id = $2::uuid
        AND s.revoked_at IS NULL AND s.idle_expires_at > clock_timestamp() AND s.absolute_expires_at > clock_timestamp()
        AND s.access_version = g.access_version AND g.pii_erased_at IS NULL AND b.status = ANY($3::text[])`,
    [digest(sessionId), publicBookingId.toLowerCase(), GUEST_BOOKING_VIEW_STATUSES],
  );
  const row = found.rows[0];
  return row ? { providerId: text(row.provider_id, "provider_id"), bookingId: text(row.booking_id, "booking_id"), absoluteExpiresAtUtc: isoValue(row, "absolute_expires_at") } : null;
}

/** The guest's side of a booking made on this site: links, sessions and "Find your booking". */
export class GuestBookingAccess {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  /**
   * A one-time grant for an email that links to the booking: 30 days, and never past 30 days after the
   * experience. null when the booking has no page to open (no guest record, a hold or an abandoned one,
   * erased guest data, or more than 30 days after the experience). The raw token is in the result only.
   */
  async issueBookingAccessGrant(publicBookingId: string): Promise<BookingAccessGrant | null> {
    if (!isBookingId(publicBookingId)) throw new StoreValidationError("publicBookingId must be a UUID.");
    const token = newSecret();
    const issued = await this.#pool.query<DbRow>(
      `WITH now AS (SELECT clock_timestamp() AS at)
       INSERT INTO booking_access_grants (token_hash, provider_id, booking_id, access_version, created_at, expires_at)
       SELECT $1, g.provider_id, g.booking_id, g.access_version, now.at,
              LEAST(now.at + make_interval(days => $3), ${END} + make_interval(days => $4))
         FROM now, bookings b
         JOIN booking_guests g ON g.provider_id = b.provider_id AND g.booking_id = b.id
        WHERE b.public_booking_id = $2::uuid AND b.status = ANY($5::text[]) AND g.pii_erased_at IS NULL
          AND ${END} + make_interval(days => $4) > now.at
       RETURNING expires_at`,
      [digest(token), publicBookingId.toLowerCase(), BOOKING_ACCESS_LIMITS.grantTtlDays, BOOKING_ACCESS_LIMITS.daysAfterExperience, GUEST_BOOKING_VIEW_STATUSES],
    );
    const row = issued.rows[0];
    return row ? { token, expiresAtUtc: isoValue(row, "expires_at") } : null;
  }

  /**
   * Opens a session from a grant and marks the grant used, at once: a grant opens one session. null for a
   * token that is unknown, used, expired or issued before the booking's access was revoked, and for a
   * booking whose page cannot be opened (see issueBookingAccessGrant); the caller cannot tell which.
   */
  async openBookingSession(token: string): Promise<OpenedBookingSession | null> {
    if (!isSecret(token)) return null;
    return withTransaction(this.#pool, async (client) => {
      const found = await client.query<DbRow>(
        `SELECT a.provider_id, a.booking_id, a.access_version, b.public_booking_id::text AS public_booking_id,
                ${END} + make_interval(days => $2) AS absolute_expires_at
           FROM booking_access_grants a
           JOIN booking_guests g ON g.provider_id = a.provider_id AND g.booking_id = a.booking_id
           JOIN bookings b ON b.provider_id = a.provider_id AND b.id = a.booking_id
          WHERE a.token_hash = $1 AND a.used_at IS NULL AND a.expires_at > clock_timestamp()
            AND a.access_version = g.access_version AND g.pii_erased_at IS NULL AND b.status = ANY($3::text[])
            AND ${END} + make_interval(days => $2) > clock_timestamp()
          FOR UPDATE OF a`,
        [digest(token), BOOKING_ACCESS_LIMITS.daysAfterExperience, GUEST_BOOKING_VIEW_STATUSES],
      );
      const grant = found.rows[0];
      if (!grant) return null;
      await client.query("UPDATE booking_access_grants SET used_at = clock_timestamp() WHERE token_hash = $1", [digest(token)]);
      const sessionId = newSecret();
      const opened = await client.query<DbRow>(
        `WITH now AS (SELECT clock_timestamp() AS at)
         INSERT INTO booking_sessions (session_hash, provider_id, booking_id, access_version, created_at, last_seen_at, idle_expires_at, absolute_expires_at)
         SELECT $1, $2, $3, $4, now.at, now.at, LEAST(now.at + make_interval(days => $5), $6::timestamptz), $6::timestamptz FROM now
         RETURNING absolute_expires_at`,
        [digest(sessionId), grant.provider_id, grant.booking_id, grant.access_version, BOOKING_ACCESS_LIMITS.sessionIdleDays, grant.absolute_expires_at],
      );
      return { sessionId, publicBookingId: text(grant.public_booking_id, "public_booking_id"), expiresAtUtc: isoValue(opened.rows[0]!, "absolute_expires_at") };
    });
  }

  /**
   * The booking a session reads, or null: a session reads the one booking it was opened for, until 30 idle
   * days, 30 days after the experience, a sign-out on the device or a revocation. Another booking's ID, an
   * unknown session, erased guest data and a booking that cannot be opened are all null alike. Its last use
   * is written at most once an hour, which moves the idle end.
   */
  async readBookingSession(sessionId: string, publicBookingId: string): Promise<GuestBookingView | null> {
    if (!isSecret(sessionId) || !isBookingId(publicBookingId)) return null;
    const found = await this.#pool.query<DbRow>(
      `SELECT b.public_booking_id::text AS public_booking_id, b.status, b.occurrence_snapshot, b.pricing_snapshot, b.seller_snapshot,
              b.created_at, b.cancelled_at, b.cancelled_by, b.cancellation_reason, g.guest_name, g.guest_language, g.adult_count, g.child_count, p.public_title, p.slug, ${productPageFlagsSql("b.provider_id", "b.product_id")},
              s.last_seen_at <= clock_timestamp() - make_interval(secs => $4) AS stale,
              clock_timestamp() AS db_now, ${END} <= clock_timestamp() AS ended,
              guide_snapshot.guide AS meeting_guide,
              (SELECT jsonb_agg(jsonb_build_object('status', r.status, 'amount', r.amount, 'currency', r.currency, 'settled_at', r.settled_at) ORDER BY r.created_at)
                 FROM booking_refunds r WHERE r.provider_id = b.provider_id AND r.booking_id = b.id AND r.closed_at IS NULL) AS refunds,
              (SELECT jsonb_build_object('status', q.status, 'created_at', q.created_at, 'decline_message', q.decline_message)
                 FROM booking_cancellation_requests q
                WHERE q.provider_id = b.provider_id AND q.booking_id = b.id AND q.status IN ('OPEN', 'DECLINED')
                ORDER BY q.created_at DESC LIMIT 1) AS request
         FROM booking_sessions s
         JOIN booking_guests g ON g.provider_id = s.provider_id AND g.booking_id = s.booking_id
         JOIN bookings b ON b.provider_id = s.provider_id AND b.id = s.booking_id
         JOIN experience_products p ON p.provider_id = b.provider_id AND p.id = b.product_id
         LEFT JOIN booking_meeting_guide_snapshots guide_snapshot ON guide_snapshot.provider_id=b.provider_id AND guide_snapshot.booking_id=b.id
        WHERE s.session_hash = $1 AND b.public_booking_id = $2::uuid
          AND s.revoked_at IS NULL AND s.idle_expires_at > clock_timestamp() AND s.absolute_expires_at > clock_timestamp()
          AND s.access_version = g.access_version AND g.pii_erased_at IS NULL AND b.status = ANY($3::text[])`,
      [digest(sessionId), publicBookingId.toLowerCase(), GUEST_BOOKING_VIEW_STATUSES, BOOKING_ACCESS_LIMITS.touchIntervalSeconds],
    );
    const row = found.rows[0];
    if (!row) return null;
    if (row.stale === true) {
      await this.#pool.query(
        `WITH now AS (SELECT clock_timestamp() AS at)
         UPDATE booking_sessions s
            SET last_seen_at = now.at, idle_expires_at = LEAST(now.at + make_interval(days => $2), s.absolute_expires_at)
           FROM now
          WHERE s.session_hash = $1 AND s.revoked_at IS NULL AND s.last_seen_at <= now.at - make_interval(secs => $3)`,
        [digest(sessionId), BOOKING_ACCESS_LIMITS.sessionIdleDays, BOOKING_ACCESS_LIMITS.touchIntervalSeconds],
      );
    }
    return viewFromRow(row);
  }

  /** A rights-confirmed guide photo is readable only with the same live, one-booking session as the page. */
  async readBookingMeetingPhoto(sessionId: string, publicBookingId: string): Promise<{ objectKey: string; byteSize: number } | null> {
    if (!isSecret(sessionId) || !isBookingId(publicBookingId)) return null;
    const found = await this.#pool.query<DbRow>(
      `SELECT asset.object_key, asset.byte_size
         FROM booking_sessions s
         JOIN booking_guests g ON g.provider_id=s.provider_id AND g.booking_id=s.booking_id
         JOIN bookings b ON b.provider_id=s.provider_id AND b.id=s.booking_id
         JOIN booking_meeting_guide_snapshots guide ON guide.provider_id=b.provider_id AND guide.booking_id=b.id
         JOIN experience_product_media_assets asset
           ON asset.provider_id=b.provider_id AND asset.product_id=b.product_id
          AND asset.id::text=guide.guide->>'photoAssetId' AND asset.state='READY' AND asset.rights_confirmed_at IS NOT NULL
        WHERE s.session_hash=$1 AND b.public_booking_id=$2::uuid AND b.status='CONFIRMED'
          AND s.revoked_at IS NULL AND s.idle_expires_at>clock_timestamp() AND s.absolute_expires_at>clock_timestamp()
          AND s.access_version=g.access_version AND g.pii_erased_at IS NULL
          AND (b.occurrence_snapshot->>'endUtc')::timestamptz + make_interval(days => $3) > clock_timestamp()`,
      [digest(sessionId), publicBookingId.toLowerCase(), BOOKING_ACCESS_LIMITS.daysAfterExperience],
    );
    const row = found.rows[0];
    if (!row || typeof row.object_key !== "string") return null;
    return { objectKey: row.object_key, byteSize: count(row.byte_size, "meeting_photo.byte_size") };
  }

  /** Signs out on the device: the session reads nothing more. An unknown or ended session changes nothing. */
  async endBookingSession(sessionId: string): Promise<void> {
    if (!isSecret(sessionId)) return;
    await this.#pool.query("UPDATE booking_sessions SET revoked_at = clock_timestamp() WHERE session_hash = $1 AND revoked_at IS NULL", [digest(sessionId)]);
  }

  /**
   * For support: every grant and session of the booking issued so far stops working (its access_version
   * moves on). Links emailed afterwards work again. false when there is no guest booking with this ID.
   */
  async revokeBookingAccess(publicBookingId: string): Promise<boolean> {
    if (!isBookingId(publicBookingId)) throw new StoreValidationError("publicBookingId must be a UUID.");
    const revoked = await this.#pool.query(
      `UPDATE booking_guests g SET access_version = g.access_version + 1
         FROM bookings b
        WHERE b.provider_id = g.provider_id AND b.id = g.booking_id AND b.public_booking_id = $1::uuid`,
      [publicBookingId.toLowerCase()],
    );
    return (revoked.rowCount ?? 0) > 0;
  }

  /**
   * "Find your booking": queues one link email (BOOKING_LINK_TOPIC, IDs only) for each booking (cancelled too, #885)
   * with this address whose experience ends in the future or ended within 30 days, nearest first, at
   * most 10, and at most 3 an hour per booking. Resolves the same whether anything matched, was limited or
   * not: the caller answers alike. The mail job issues each email's grant when it builds the email.
   * StoreValidationError only for something that is not an address.
   */
  async requestBookingLink(input: { readonly email: string }): Promise<void> {
    const email = typeof input?.email === "string" ? input.email.trim() : "";
    if (email.length < 3 || email.length > 254 || ANY_CONTROL.test(email) || !EMAIL.test(email)) throw new StoreValidationError("email must be an email address.");
    await withTransaction(this.#pool, async (client) => {
      // Requests for one address take turns, so the hourly count holds under concurrency.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('booking-link:' || lower($1::text), 41))", [email]);
      await client.query(
        `WITH due AS (
           SELECT b.provider_id, b.public_booking_id::text AS public_booking_id
             FROM booking_guests g
             JOIN bookings b ON b.provider_id = g.provider_id AND b.id = g.booking_id
            WHERE g.guest_email_key = lower($1::text) AND g.pii_erased_at IS NULL AND b.status = ANY($2::text[])
              AND ${END} + make_interval(days => $3) > clock_timestamp()
              AND (SELECT count(*) FROM outbox_messages m
                    WHERE m.topic = $4 AND m.provider_id = b.provider_id AND m.aggregate_id = b.public_booking_id::text
                      AND m.created_at > clock_timestamp() - interval '1 hour') < $5
            -- Confirmed and under-review bookings count first, a cancelled one only in the places left: with the limit of 10, a cancelled
            -- booking never pushes a live one's link out (#885).
            ORDER BY b.status = 'CANCELLED', ${END} <= clock_timestamp(), abs(extract(epoch FROM ${END} - clock_timestamp())), b.id
            LIMIT $6
         )
         INSERT INTO outbox_messages (provider_id, aggregate_type, aggregate_id, topic, deduplication_key, payload)
         SELECT due.provider_id, 'booking', due.public_booking_id, $4, 'booking-link:' || due.public_booking_id || ':' || $7::text, '{}'::jsonb
           FROM due`,
        [
          email, LINK_STATUSES, BOOKING_ACCESS_LIMITS.daysAfterExperience, BOOKING_LINK_TOPIC,
          BOOKING_ACCESS_LIMITS.linkEmailsPerBookingPerHour, BOOKING_ACCESS_LIMITS.linkBookingsPerRequest, randomUUID(),
        ],
      );
    });
  }

  /**
   * Deletes up to `limit` grants that can no longer open anything (used or expired) and as many sessions
   * that can no longer read anything (signed out, idle or past their end); returns how many in all.
   * A session of a revoked booking goes once it is idle or past its end.
   */
  async purgeExpiredAccess(options: { readonly limit: number }): Promise<number> {
    const limit = boundedInteger(options?.limit, "limit", 1, BOOKING_ACCESS_LIMITS.purgeLimitMax);
    const grants = await this.#pool.query(
      `WITH due AS (
         SELECT token_hash FROM booking_access_grants
          WHERE used_at IS NOT NULL OR expires_at <= clock_timestamp()
          ORDER BY expires_at
          LIMIT $1
          FOR UPDATE SKIP LOCKED
       )
       DELETE FROM booking_access_grants a USING due WHERE a.token_hash = due.token_hash`,
      [limit],
    );
    const sessions = await this.#pool.query(
      `WITH due AS (
         SELECT session_hash FROM booking_sessions
          WHERE revoked_at IS NOT NULL OR idle_expires_at <= clock_timestamp() OR absolute_expires_at <= clock_timestamp()
          ORDER BY absolute_expires_at
          LIMIT $1
          FOR UPDATE SKIP LOCKED
       )
       DELETE FROM booking_sessions s USING due WHERE s.session_hash = due.session_hash`,
      [limit],
    );
    return (grants.rowCount ?? 0) + (sessions.rowCount ?? 0);
  }
}
