import type { Pool } from "pg";
import { BOOKING_ACCESS_LIMITS, BOOKING_LINK_TOPIC } from "./booking-access.ts";
import { REVIEW_INVITATION_TOPIC } from "./booking-attendance.ts";
import { GUEST_NOTICE_TOPICS } from "./booking-cancellations.ts";
import { HOST_NOTIFICATION_TOPICS } from "./host-notification-outbox.ts";
import { enqueueHostBookingMails, HOST_MAIL_TOPICS } from "./host-mail-shared.ts";
import { MANAGED_GUEST_MAIL_TOPICS, MANAGED_OPERATIONS_MAIL_TOPICS } from "./managed-booking-mail.ts";
import { StoreError, StoreValidationError } from "./errors.ts";
import { isNihoPlatformApprovalSale, salesKindOf, type SalesKindInput } from "./sales-kind.ts";
import { cancellationTermsOf, freeCancellationDeadlineUtc } from "./cancellation-terms.ts";
import { meetingGuideForLanguage, validateGuestMeetingGuide } from "./guest-meeting-guides.ts";
import { productPageFlagsSql } from "./public-publication-scope.ts";
import { isoValue, type DbRow } from "./rows.ts";
import { withTransaction } from "./transaction.ts";
import type { BookingRecord, GuestCancellationPolicy } from "./types.ts";

/**
 * The booking emails to a guest who booked on this site (#285, docs/guest-booking.md): the confirmation
 * (slice 5), the link to the booking page "Find your booking" asks for (slice 6, BOOKING_LINK_TOPIC), and the
 * notices of a cancellation, a refund done and a declined "Ask to cancel" (slice 7, GUEST_NOTICE_TOPICS).
 * `confirmBookingPayment` writes `booking.confirmed` to `outbox_messages`; the mail job claims only the rows
 * of guest bookings (those with a `booking_guests` row). Other bookings' rows and every other topic stay
 * untouched, as `HostNotificationOutbox` leaves this topic alone. Like that consumer, there is no lease
 * column: a claim moves `available_at` past the lease, so a row the job never finishes comes back by itself.
 */
export const GUEST_MAIL_TOPIC = "booking.confirmed";
export const MEETING_GUIDE_DAY_BEFORE_TOPIC = "booking.meeting_guide_day_before";

export const GUEST_MAIL_LIMITS = {
  /** Claims of one confirmation, the first included. Retries wait 2, 4, 8, 16, 32, 60 and 60 minutes (about 3 hours). */
  confirmationAttempts: 8,
  /** Claims of one booking link email, the first included: 2, 4, 8 and 16 minutes (the guest is waiting for it). */
  linkAttempts: 5,
  /** Claims of one cancellation, refund or declined-request email: as a confirmation. */
  noticeAttempts: 8,
  reviewInvitationAttempts: 8,
  meetingGuideAttempts: 8,
  managedAttempts: 8,
  claimLimitMax: 50,
  leaseSecondsMin: 30,
  leaseSecondsMax: 3600,
} as const;

/** What the confirmation email says. The guest's address and name leave the store only here. */
export interface BookingConfirmationEmail {
  readonly publicBookingId: string;
  readonly guestEmail: string;
  readonly guestName: string;
  /** The guest's display language at checkout ("EN" or "JA"). It decides the language of every email to the guest (#59). */
  readonly guestLanguage: "EN" | "JA";
  readonly experienceTitle: string;
  readonly experienceSlug: string;
  /** False once the experience's public page is gone (the page readers' own conditions): the email does not link to it (#885). Omitted is listed. */
  readonly experienceListed?: boolean;
  /** Whether that page also takes bookings now. Omitted is open. */
  readonly experienceAcceptsBookings?: boolean;
  /**
   * 日本語を原文にした商品（#59）。英語側の詳細ページは無く、商品ページは `/ja/experiences/{slug}` だけにある。
   * 省略は false（英語原文の商品）。並行する変更が作る fixture を壊さないよう、省略できる。
   */
  readonly japaneseOnly?: boolean;
  /** The occurrence's own date and start time (a host may have moved it), in `timeZone`. */
  readonly localDate: string;
  readonly localStartTime: string;
  readonly timeZone: string;
  /** Canonical UTC instant of the start, for the end of free cancellation. */
  readonly startUtc: string;
  readonly adultCount: number;
  readonly childCount: number;
  /** What the guest paid, in the currency's smallest unit (yen). */
  readonly totalAmount: number;
  readonly currency: string;
  /** Fixed at booking; null only for a snapshot without one. */
  readonly cancellationPolicy: GuestCancellationPolicy | null;
  /** Exact refund window/rate accepted at checkout; null window means no automatic guest refund. */
  readonly cancellationWindowMinutesBeforeStart: number | null;
  readonly cancellationRefundBasisPoints: number;
  /** The seller's name fixed at booking. */
  readonly hostDisplayName: string;
  /** Exact seller/provider/contact identity for the two active sales plans. */
  readonly bookingIdentity?: {
    readonly sellerDisplayName: string;
    readonly providerDisplayName: string | null;
    readonly bookingContact: "NIHO_SUPPORT" | "PROVIDER";
  };
  /** A platform booking has a separate seller and a consented public provider name. */
  readonly managedSeller?: { readonly displayName: string; readonly providerDisplayName: string | null };
  /** 代理受領 (#725): the host sells and NIHO's receiving party takes the payment for it. Absent for every other booking. */
  readonly agentSeller?: { readonly displayName: string; readonly receivingAgentName: string };
}

/** One claimed `booking.confirmed` row. */
export interface ClaimedBookingConfirmation {
  /** The outbox row's bigint as text. */
  readonly id: string;
  /** Opaque value sent in X-NIHO-Mail-Ref and returned by the NIHO feedback producer. */
  readonly deliveryRef: string;
  /** Claims so far, this one included. */
  readonly attempts: number;
  /**
   * What to send, or null when nothing should go out: the guest's details were already erased, or the
   * booking is no longer CONFIRMED (cancelled before the job ran). The job completes such a row unsent.
   */
  readonly email: BookingConfirmationEmail | null;
}

export interface BookingConfirmationClaim {
  readonly confirmations: readonly ClaimedBookingConfirmation[];
  /** Rows whose last attempt's lease ran out without a report: closed unsent. */
  readonly abandoned: number;
}

/** What the email with a link to the booking says ("Find your booking"). The job adds the link's grant. */
export interface BookingLinkEmail {
  readonly publicBookingId: string;
  readonly guestEmail: string;
  readonly guestName: string;
  /** The guest's display language at checkout ("EN" or "JA"). It decides the language of every email to the guest (#59). */
  readonly guestLanguage: "EN" | "JA";
  readonly experienceTitle: string;
  readonly localDate: string;
  readonly localStartTime: string;
  readonly timeZone: string;
}

/** One claimed BOOKING_LINK_TOPIC row. */
export interface ClaimedBookingLink {
  readonly id: string;
  readonly deliveryRef: string;
  readonly attempts: number;
  /**
   * What to send, or null when the page can no longer be opened: the guest's details were erased, or the
   * experience ended more than 30 days ago (a cancelled booking's page still opens, #885). The job completes such a row unsent.
   */
  readonly email: BookingLinkEmail | null;
}

export interface BookingLinkClaim {
  readonly links: readonly ClaimedBookingLink[];
  readonly abandoned: number;
}

export interface ReviewInvitationEmail {
  readonly providerId: string;
  readonly bookingId: string;
  readonly guestEmail: string;
  readonly guestName: string;
  /** The guest's display language at checkout ("EN" or "JA"). It decides the language of every email to the guest (#59). */
  readonly guestLanguage: "EN" | "JA";
  readonly experienceTitle: string;
}

export interface ClaimedReviewInvitation {
  readonly id: string;
  readonly deliveryRef: string;
  readonly attempts: number;
  readonly email: ReviewInvitationEmail | null;
}

export interface ReviewInvitationClaim {
  readonly invitations: readonly ClaimedReviewInvitation[];
  readonly abandoned: number;
}

/** Private logistics for one confirmed booking, fixed by its immutable meeting-guide snapshot. */
export interface BookingMeetingGuideEmail {
  readonly publicBookingId: string;
  readonly guestEmail: string;
  readonly guestName: string;
  /** The guest's display language at checkout ("EN" or "JA"). It decides the language of every email to the guest (#59). */
  readonly guestLanguage: "EN" | "JA";
  readonly experienceTitle: string;
  readonly localDate: string;
  readonly localStartTime: string;
  readonly timeZone: string;
  readonly collectionOverview: string;
  readonly address: string;
  readonly accessInstructions: string;
  readonly entranceInstructions: string;
  readonly mapUrl: string | null;
  readonly photoAssetId: string;
  readonly itemsToBring: readonly string[];
  readonly weatherPlan: string;
  /** The words are the host's own language because there is no set in the guest's (#887); the email says so. */
  readonly inHostLanguage: boolean;
  /** An English guest also gets the Japanese address (for taxis and maps); null when there is nothing to add. */
  readonly addressJa: string | null;
}

export interface ClaimedBookingMeetingGuide {
  readonly id: string;
  readonly deliveryRef: string;
  readonly attempts: number;
  readonly email: BookingMeetingGuideEmail | null;
}

export interface BookingMeetingGuideClaim {
  readonly guides: readonly ClaimedBookingMeetingGuide[];
  readonly abandoned: number;
}

/** What every notice says of its booking. */
export interface BookingNoticeFacts {
  readonly publicBookingId: string;
  readonly guestEmail: string;
  readonly guestName: string;
  /** The guest's display language at checkout ("EN" or "JA"). It decides the language of every email to the guest (#59). */
  readonly guestLanguage: "EN" | "JA";
  readonly experienceTitle: string;
  readonly experienceSlug: string;
  readonly localDate: string;
  readonly localStartTime: string;
  readonly timeZone: string;
  readonly hostDisplayName: string;
  /** Whether the experience still has a public page, and whether that page is the Japanese one only (#885): where "see other dates" may lead. */
  readonly experienceListed?: boolean;
  /** Whether that page also takes bookings now: "see other dates" is offered only then. */
  readonly experienceAcceptsBookings?: boolean;
  readonly japaneseOnly?: boolean;
  /** Exact seller/provider/contact identity for the two active sales plans. */
  readonly bookingIdentity?: BookingConfirmationEmail["bookingIdentity"];
}

/** A cancellation, a refund Stripe finished, support's answer to "Ask to cancel" (#285 slice 7), a date moved, or a payment whose place is being checked (#885). */
export type BookingNoticeEmail =
  | (BookingNoticeFacts & {
      readonly kind: "CANCELLED";
      readonly cancelledBy: "GUEST" | "HOST" | "SUPPORT";
      readonly reason: string | null;
      /** The refund requested with the cancellation (and not failed), in the currency's smallest unit; 0 for none. */
      readonly refundAmount: number;
      /** Present on notices produced by the store; optional for existing mail-template callers. */
      readonly totalAmount?: number;
      readonly currency: string;
    })
  | (BookingNoticeFacts & { readonly kind: "REFUNDED"; readonly amount: number; readonly currency: string })
  /** The payment is received and the place is being checked (#885): nothing is to be paid again; it is refunded in full when no place can be given. */
  | (BookingNoticeFacts & { readonly kind: "PAYMENT_REVIEW"; readonly totalAmount: number; readonly currency: string })
  | (BookingNoticeFacts & { readonly kind: "REQUEST_DECLINED"; readonly message: string })
  /**
   * 予約の日時変更 (#720): the guest moved the booking. The facts are its new date and time; `from*` the ones it moved from.
   * The price stays what was paid; `freeCancellationUntilUtc` is the new free-cancellation deadline (null when none).
   */
  | (BookingNoticeFacts & {
      readonly kind: "CHANGED";
      readonly fromLocalDate: string;
      readonly fromLocalStartTime: string;
      readonly fromTimeZone: string;
      readonly totalAmount: number;
      readonly currency: string;
      readonly freeCancellationUntilUtc: string | null;
    });

export interface ClaimedBookingNotice {
  readonly id: string;
  readonly deliveryRef: string;
  readonly attempts: number;
  /**
   * What to send, or null when nothing should go out: the guest's details were erased, the booking is not in the
   * state the notice was about any more (a declined request whose booking was cancelled after all), or the refund
   * did not succeed after all. The job completes such a row unsent.
   */
  readonly email: BookingNoticeEmail | null;
}

export interface BookingNoticeClaim {
  readonly notices: readonly ClaimedBookingNotice[];
  readonly abandoned: number;
}

interface ManagedGuestMailFacts {
  readonly publicBookingId: string;
  readonly guestEmail: string;
  readonly guestName: string;
  readonly guestLanguage: "EN" | "JA";
  readonly experienceTitle: string;
  readonly localDate: string;
  readonly localStartTime: string;
  readonly timeZone: string;
  /** Until when the places are held: what the request had until it is approved, then the payment window the approval set (#888). */
  readonly holdExpiresAtUtc: string;
  /** When the office approved the request (#888), so the payment email can say when the window is shorter than a day. */
  readonly approvedAtUtc?: string;
  /**
   * What the request says of itself (#885): the group, the total and the cancellation terms fixed with it, so the first emails of an
   * approval sale say what the guest agreed to. Optional so existing callers keep working; absent means not said.
   */
  readonly adultCount?: number;
  readonly childCount?: number;
  readonly totalAmount?: number;
  readonly currency?: string;
  readonly startUtc?: string;
  readonly cancellationPolicy?: GuestCancellationPolicy | null;
  readonly cancellationWindowMinutesBeforeStart?: number | null;
  readonly cancellationRefundBasisPoints?: number;
}

type ManagedCheckoutBooking = Pick<BookingRecord, "publicBookingId" | "sellerSnapshot">;

export type ManagedGuestMailEmail =
  | (ManagedGuestMailFacts & { readonly kind: "REQUEST_RECEIVED" })
  | (ManagedGuestMailFacts & { readonly kind: "PAYMENT_READY"; readonly checkoutSessionRef: string; readonly booking: ManagedCheckoutBooking })
  | (ManagedGuestMailFacts & { readonly kind: "REQUEST_DECLINED" | "PAYMENT_FAILED" })
  | (ManagedGuestMailFacts & { readonly kind: "REQUEST_EXPIRED"; readonly checkoutSessionRef: string | null; readonly booking: ManagedCheckoutBooking });

export interface ClaimedManagedGuestMail {
  readonly id: string;
  readonly deliveryRef: string;
  readonly attempts: number;
  readonly email: ManagedGuestMailEmail | null;
}

export interface ManagedGuestMailClaim {
  readonly mails: readonly ClaimedManagedGuestMail[];
  readonly abandoned: number;
}

export interface ManagedOperationsMailEmail {
  readonly role: "OFFICE" | "PROVIDER";
  readonly kind: "NEW_REQUEST" | "CONFIRMED" | "CANCELLED";
  readonly providerId: string;
  readonly productId: string;
  readonly publicBookingId: string;
  readonly experienceTitle: string;
  readonly localDate: string;
  readonly localStartTime: string;
  readonly timeZone: string;
  readonly adultCount: number;
  readonly childCount: number;
}

export interface ClaimedManagedOperationsMail {
  readonly id: string;
  readonly attempts: number;
  readonly email: ManagedOperationsMailEmail | null;
}

export interface ManagedOperationsMailClaim {
  readonly mails: readonly ClaimedManagedOperationsMail[];
  readonly abandoned: number;
}

const NOTICE_TOPICS: readonly string[] = Object.values(GUEST_NOTICE_TOPICS);
const MANAGED_GUEST_TOPICS: readonly string[] = Object.values(MANAGED_GUEST_MAIL_TOPICS);
const MANAGED_OPERATIONS_TOPICS: readonly string[] = Object.values(MANAGED_OPERATIONS_MAIL_TOPICS);
const GUEST_BOOKING_MAIL_TOPICS: readonly string[] = [
  GUEST_MAIL_TOPIC,
  BOOKING_LINK_TOPIC,
  REVIEW_INVITATION_TOPIC,
  MEETING_GUIDE_DAY_BEFORE_TOPIC,
  ...NOTICE_TOPICS,
  ...Object.values(MANAGED_GUEST_MAIL_TOPICS),
];

/** After a transient failure: tried again later, given up (attempts used up), or no longer this claim's row. */
export type BookingConfirmationRetry = "RETRY" | "FAILED" | "STALE";

export type GuestMailDeliveryFeedback = {
  readonly eventId: string;
  readonly deliveryRef: string;
  readonly reportType: "BOUNCE" | "COMPLAINT";
  readonly verification: "CORRELATED_DSN" | "UNVERIFIED_ARF";
  readonly classification: "NO_SUCH_ADDRESS" | "NO_SUCH_DOMAIN" | "REJECTED_BY_SERVER" | "MAILBOX_FULL" | "TEMPORARY_FAILED" | "SPAM_COMPLAINT" | "OTHER";
  readonly reportedAt: Date;
};

export type GuestMailDeliveryFeedbackResult = "RECORDED" | "DUPLICATE" | "UNMATCHED";

const ROW_ID = /^[1-9][0-9]{0,18}$/;
const MAIL_DELIVERY_REF = /^ex1_[0-9a-f]{32}$/;
const EXTERNAL_MAIL_EVENT_ID = /^[A-Za-z0-9_-]{10,80}$/;
const HOST_NOTIFICATION_TITLE_MAX = 200;
const UUID_TEXT = "'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'";
const POLICIES: ReadonlySet<string> = new Set(["FREE_UNTIL_24H", "FREE_UNTIL_48H", "NONE"]);

function hostNotificationTitle(value: string): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length <= HOST_NOTIFICATION_TITLE_MAX) return clean;
  let clipped = "";
  for (const character of clean) {
    if (clipped.length + character.length > HOST_NOTIFICATION_TITLE_MAX - 1) break;
    clipped += character;
  }
  return `${clipped}…`;
}

function sameFeedbackEvent(row: DbRow, input: GuestMailDeliveryFeedback): boolean {
  if (row.mail_delivery_ref !== input.deliveryRef || row.report_type !== input.reportType
      || row.verification !== input.verification || row.classification !== input.classification) return false;
  // A repeated provider report can arrive as a different Gmail message. The delivery ref and
  // outcome define that duplicate; the first report's id and timestamp remain canonical.
  if (row.external_event_id !== input.eventId) return true;
  return row.reported_at instanceof Date && row.reported_at.getTime() === input.reportedAt.getTime();
}

/**
 * The row's booking, matched through its public ID. `aggregate_id` is text: the cast runs only on a UUID's
 * shape, so a foreign row with another id never fails the query.
 */
const BOOKING_OF = (row: string) =>
  `b.provider_id = ${row}.provider_id
   AND b.public_booking_id = (CASE WHEN ${row}.aggregate_id ~ ${UUID_TEXT} THEN ${row}.aggregate_id::uuid END)`;

/** This consumer's rows: the topic, of a booking that has a guest record. */
const GUEST_ROW = (row: string) =>
  `${row}.topic = ANY($1::text[]) AND ${row}.aggregate_type = 'booking' AND ${row}.processed_at IS NULL
   AND EXISTS (SELECT 1 FROM bookings b JOIN booking_guests g ON g.provider_id = b.provider_id AND g.booking_id = b.id
                WHERE ${BOOKING_OF(row)}
                  AND NOT EXISTS (SELECT 1 FROM booking_guests suppressed
                                   WHERE suppressed.provider_id=g.provider_id AND suppressed.guest_email_key=g.guest_email_key
                                     AND suppressed.mail_suppressed_at IS NOT NULL))`;

function boundedInteger(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new StoreValidationError(`${path} must be an integer from ${min} to ${max}.`);
  return value;
}

function assertRowId(id: string): void {
  if (typeof id !== "string" || !ROW_ID.test(id)) throw new StoreValidationError("id must be an outbox row id.");
}

const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {});

function text(value: unknown, key: string): string {
  if (typeof value !== "string" || value.length === 0) throw new StoreError(`Database returned an invalid ${key}.`);
  return value;
}

/**
 * The experience's name as the guest reads it: a Japanese-language booking says the name of the Japanese manuscript
 * of the current publication (#59: a Japanese-only product has no English name), else the public title.
 */
function experienceTitleFor(row: DbRow): string {
  return guestLanguageOf(row) === "JA" && typeof row.public_title_ja === "string" && row.public_title_ja !== ""
    ? row.public_title_ja : text(row.public_title, "public_title");
}

/** `booking_guests.guest_language` ("EN" | "JA", NOT NULL with a CHECK): anything else reads as English. */
function guestLanguageOf(row: DbRow): "EN" | "JA" {
  return row.guest_language === "JA" ? "JA" : "EN";
}

/** Public provider identity fixed at booking; old rows may safely fall back to the current public profile, never the seller. */
function providerNameForBooking(row: DbRow, seller: Record<string, unknown>): string | null {
  if (guestLanguageOf(row) === "EN" && typeof seller.providerDisplayNameEn === "string" && seller.providerDisplayNameEn.length > 0) {
    return seller.providerDisplayNameEn;
  }
  if (typeof seller.providerDisplayName === "string" && seller.providerDisplayName.length > 0) return seller.providerDisplayName;
  if (guestLanguageOf(row) === "EN" && typeof row.provider_public_name_en === "string" && row.provider_public_name_en.length > 0) {
    return row.provider_public_name_en;
  }
  return typeof row.provider_public_name === "string" && row.provider_public_name.length > 0 ? row.provider_public_name : null;
}

function bookingIdentity(row: DbRow, seller: Record<string, unknown>): BookingConfirmationEmail["bookingIdentity"] {
  const kind = salesKindOf(seller as SalesKindInput);
  const bookingContact = kind === "NIHO_SUPPORT_15" ? "NIHO_SUPPORT" as const
    : kind === "DIRECT" && seller.chargeMode === "CONNECT_DIRECT" && seller.salesPlan === "INDEPENDENT_10"
      && seller.sellerParty === "PROVIDER" && seller.feeBasisPoints === 1000 ? "PROVIDER" as const : null;
  return bookingContact ? {
    sellerDisplayName: text(seller.displayName, "seller_snapshot.displayName"),
    providerDisplayName: providerNameForBooking(row, seller),
    bookingContact,
  } : undefined;
}

function count(value: unknown, key: string): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new StoreError(`Database returned an invalid ${key}.`);
  return parsed;
}

function emailFromRow(row: DbRow): BookingConfirmationEmail | null {
  if (row.status !== "CONFIRMED" || row.guest_email === null || row.guest_name === null) return null;
  const occurrence = record(row.occurrence_snapshot);
  const pricing = record(row.pricing_snapshot);
  const seller = record(row.seller_snapshot);
  const policy = pricing.cancellationPolicy;
  const cancellation = cancellationTermsOf(pricing);
  const sellerName = text(seller.displayName, "seller_snapshot.displayName");
  const identity = bookingIdentity(row, seller);
  return {
    publicBookingId: text(row.public_booking_id, "public_booking_id"),
    guestEmail: text(row.guest_email, "guest_email"),
    guestName: text(row.guest_name, "guest_name"),
    guestLanguage: guestLanguageOf(row),
    experienceTitle: experienceTitleFor(row),
    experienceSlug: text(row.slug, "slug"),
    experienceListed: row.page_visible === true,
    experienceAcceptsBookings: row.booking_open === true,
    japaneseOnly: row.japanese_only === true,
    localDate: text(occurrence.localDate, "occurrence_snapshot.localDate"),
    localStartTime: text(occurrence.localStartTime, "occurrence_snapshot.localStartTime"),
    timeZone: text(occurrence.timeZone, "occurrence_snapshot.timeZone"),
    startUtc: text(occurrence.startUtc, "occurrence_snapshot.startUtc"),
    adultCount: count(row.adult_count, "adult_count"),
    childCount: count(row.child_count, "child_count"),
    totalAmount: count(pricing.totalAmount, "pricing_snapshot.totalAmount"),
    currency: text(pricing.currency, "pricing_snapshot.currency"),
    cancellationPolicy: typeof policy === "string" && POLICIES.has(policy) ? policy as GuestCancellationPolicy : null,
    cancellationWindowMinutesBeforeStart: cancellation.cancellationWindowMinutesBeforeStart,
    cancellationRefundBasisPoints: cancellation.refundBasisPoints,
    hostDisplayName: sellerName,
    ...(identity ? { bookingIdentity: identity } : {}),
    // NIHO is the seller under the 20% sale and under NIHOサポート 15% (#507): the same "Seller / Host" lines, in the guest's language.
    ...((seller.chargeMode === "PLATFORM" && seller.salesPlan === "MANAGED_20") || salesKindOf(seller as SalesKindInput) === "NIHO_SUPPORT_15" ? {
      managedSeller: {
        displayName: sellerName,
        // The provider as the guest's language names them: an English guest reads the English public name when there is one (#587).
        providerDisplayName: providerNameForBooking(row, seller),
      },
    } : {}),
    ...(salesKindOf(seller as SalesKindInput) === "AGENT_15" && typeof seller.receivingAgentName === "string" && seller.receivingAgentName.length > 0 ? {
      agentSeller: { displayName: sellerName, receivingAgentName: seller.receivingAgentName },
    } : {}),
  };
}

function linkEmailFromRow(row: DbRow): BookingLinkEmail | null {
  if ((row.status !== "CONFIRMED" && row.status !== "PAYMENT_REVIEW" && row.status !== "CANCELLED") || row.link_open !== true || row.guest_email === null || row.guest_name === null) return null;
  const occurrence = record(row.occurrence_snapshot);
  return {
    publicBookingId: text(row.public_booking_id, "public_booking_id"),
    guestEmail: text(row.guest_email, "guest_email"),
    guestName: text(row.guest_name, "guest_name"),
    guestLanguage: guestLanguageOf(row),
    experienceTitle: experienceTitleFor(row),
    localDate: text(occurrence.localDate, "occurrence_snapshot.localDate"),
    localStartTime: text(occurrence.localStartTime, "occurrence_snapshot.localStartTime"),
    timeZone: text(occurrence.timeZone, "occurrence_snapshot.timeZone"),
  };
}

function reviewInvitationFromRow(row: DbRow): ReviewInvitationEmail | null {
  if (row.status !== "CONFIRMED" || row.attendance_status !== "ATTENDED" || row.guest_email === null || row.guest_name === null) return null;
  return {
    providerId: text(row.provider_id, "provider_id"),
    bookingId: text(row.booking_id, "booking_id"),
    guestEmail: text(row.guest_email, "guest_email"),
    guestName: text(row.guest_name, "guest_name"),
    guestLanguage: guestLanguageOf(row),
    experienceTitle: experienceTitleFor(row),
  };
}

function meetingGuideEmailFromRow(row: DbRow): BookingMeetingGuideEmail | null {
  if (row.status !== "CONFIRMED" || row.guest_email === null || row.guest_name === null || row.before_start !== true) return null;
  const occurrence = record(row.occurrence_snapshot);
  const guide = validateGuestMeetingGuide(row.meeting_guide);
  if (!guide.photoAssetId) return null;
  const guestLanguage = guestLanguageOf(row);
  const chosen = meetingGuideForLanguage(guide, guestLanguage);
  return {
    publicBookingId: text(row.public_booking_id, "public_booking_id"),
    guestEmail: text(row.guest_email, "guest_email"),
    guestName: text(row.guest_name, "guest_name"),
    guestLanguage: guestLanguageOf(row),
    experienceTitle: experienceTitleFor(row),
    localDate: text(occurrence.localDate, "occurrence_snapshot.localDate"),
    localStartTime: text(occurrence.localStartTime, "occurrence_snapshot.localStartTime"),
    timeZone: text(occurrence.timeZone, "occurrence_snapshot.timeZone"),
    ...chosen.text,
    mapUrl: guide.mapUrl,
    photoAssetId: guide.photoAssetId,
    inHostLanguage: chosen.inHostLanguage,
    addressJa: chosen.addressJa,
  };
}

function noticeFromRow(row: DbRow): BookingNoticeEmail | null {
  if (row.guest_email === null || row.guest_name === null) return null;
  const occurrence = record(row.occurrence_snapshot);
  const seller = record(row.seller_snapshot);
  const identity = bookingIdentity(row, seller);
  const facts: BookingNoticeFacts = {
    publicBookingId: text(row.public_booking_id, "public_booking_id"),
    guestEmail: text(row.guest_email, "guest_email"),
    guestName: text(row.guest_name, "guest_name"),
    guestLanguage: guestLanguageOf(row),
    experienceTitle: experienceTitleFor(row),
    experienceSlug: text(row.slug, "slug"),
    localDate: text(occurrence.localDate, "occurrence_snapshot.localDate"),
    localStartTime: text(occurrence.localStartTime, "occurrence_snapshot.localStartTime"),
    timeZone: text(occurrence.timeZone, "occurrence_snapshot.timeZone"),
    hostDisplayName: text(seller.displayName, "seller_snapshot.displayName"),
    experienceListed: row.page_visible === true,
    experienceAcceptsBookings: row.booking_open === true,
    japaneseOnly: row.japanese_only === true,
    ...(identity ? { bookingIdentity: identity } : {}),
  };
  if (row.topic === GUEST_NOTICE_TOPICS.cancelled) {
    const by = row.cancelled_by;
    if (row.status !== "CANCELLED" || (by !== "GUEST" && by !== "HOST" && by !== "SUPPORT")) return null;
    return {
      ...facts,
      kind: "CANCELLED",
      cancelledBy: by,
      reason: typeof row.cancellation_reason === "string" ? row.cancellation_reason : null,
      refundAmount: count(row.refunding_amount ?? 0, "refunding_amount"),
      totalAmount: count(record(row.pricing_snapshot).totalAmount, "pricing_snapshot.totalAmount"),
      currency: text(record(row.pricing_snapshot).currency, "pricing_snapshot.currency"),
    };
  }
  if (row.topic === GUEST_NOTICE_TOPICS.paymentReview) {
    // Says what is so when it is sent: a booking support has since confirmed or cancelled is told by those emails instead.
    if (row.status !== "PAYMENT_REVIEW") return null;
    const payment = record(row.outbox_payload);
    return { ...facts, kind: "PAYMENT_REVIEW", totalAmount: count(payment.capturedAmount, "outbox_messages.payload.capturedAmount"), currency: text(payment.capturedCurrency, "outbox_messages.payload.capturedCurrency") };
  }
  if (row.topic === GUEST_NOTICE_TOPICS.refunded) {
    if (row.refund_status !== "SUCCEEDED") return null;
    return { ...facts, kind: "REFUNDED", amount: count(row.refund_amount, "refund_amount"), currency: text(row.refund_currency, "refund_currency") };
  }
  if (row.topic === GUEST_NOTICE_TOPICS.requestDeclined) {
    if (row.status !== "CONFIRMED" || typeof row.decline_message !== "string") return null;
    return { ...facts, kind: "REQUEST_DECLINED", message: row.decline_message };
  }
  if (row.topic === GUEST_NOTICE_TOPICS.changed) {
    // A move a later one replaced, or a booking cancelled since, says nothing: the latest move's email tells the date.
    if (row.status !== "CONFIRMED" || typeof row.change_to_occurrence_id !== "string" || row.change_to_occurrence_id !== row.occurrence_id) return null;
    const from = record(row.change_from_snapshot);
    const pricing = record(row.pricing_snapshot);
    return {
      ...facts,
      kind: "CHANGED",
      fromLocalDate: text(from.localDate, "booking_changes.from_snapshot.localDate"),
      fromLocalStartTime: text(from.localStartTime, "booking_changes.from_snapshot.localStartTime"),
      fromTimeZone: text(from.timeZone, "booking_changes.from_snapshot.timeZone"),
      totalAmount: count(pricing.totalAmount, "pricing_snapshot.totalAmount"),
      currency: text(pricing.currency, "pricing_snapshot.currency"),
      freeCancellationUntilUtc: freeCancellationDeadlineUtc(
        text(occurrence.startUtc, "occurrence_snapshot.startUtc"),
        cancellationTermsOf(pricing).cancellationWindowMinutesBeforeStart,
      ),
    };
  }
  return null;
}

/** The group, total and cancellation terms of an approval request (#885); nothing when the row does not carry them. */
function managedRequestTerms(row: DbRow): Partial<ManagedGuestMailFacts> {
  const pricing = record(row.pricing_snapshot);
  const occurrence = record(row.occurrence_snapshot);
  if (typeof pricing.totalAmount !== "number" || typeof pricing.currency !== "string" || typeof occurrence.startUtc !== "string") return {};
  const policy = pricing.cancellationPolicy;
  const terms = cancellationTermsOf(pricing);
  return {
    adultCount: count(row.adult_count, "adult_count"),
    childCount: count(row.child_count, "child_count"),
    totalAmount: pricing.totalAmount,
    currency: pricing.currency,
    startUtc: occurrence.startUtc,
    cancellationPolicy: typeof policy === "string" && POLICIES.has(policy) ? policy as GuestCancellationPolicy : null,
    cancellationWindowMinutesBeforeStart: terms.cancellationWindowMinutesBeforeStart,
    cancellationRefundBasisPoints: terms.refundBasisPoints,
  };
}

function managedGuestMailFromRow(row: DbRow): ManagedGuestMailEmail | null {
  if (row.guest_email === null || row.guest_name === null) return null;
  const seller = record(row.seller_snapshot);
  if (!isNihoPlatformApprovalSale(seller)) return null;
  const occurrence = record(row.occurrence_snapshot);
  const facts: ManagedGuestMailFacts = {
    publicBookingId: text(row.public_booking_id, "public_booking_id"),
    guestEmail: text(row.guest_email, "guest_email"),
    guestName: text(row.guest_name, "guest_name"),
    guestLanguage: row.guest_language === "JA" ? "JA" : "EN",
    experienceTitle: experienceTitleFor(row),
    localDate: text(occurrence.localDate, "occurrence_snapshot.localDate"),
    localStartTime: text(occurrence.localStartTime, "occurrence_snapshot.localStartTime"),
    timeZone: text(occurrence.timeZone, "occurrence_snapshot.timeZone"),
    holdExpiresAtUtc: isoValue(row, "hold_expires_at"),
    ...(row.approval_decided_at === null || row.approval_decided_at === undefined ? {} : { approvedAtUtc: isoValue(row, "approval_decided_at") }),
    ...managedRequestTerms(row),
  };
  const booking: ManagedCheckoutBooking = { publicBookingId: facts.publicBookingId, sellerSnapshot: seller as unknown as BookingRecord["sellerSnapshot"] };
  if (row.topic === MANAGED_GUEST_MAIL_TOPICS.requestReceived) {
    return row.status === "HOLD" && row.hold_active === true && (row.approval_status === "PENDING" || row.approval_status === "APPROVED")
      && row.stripe_payment_ref === null ? { ...facts, kind: "REQUEST_RECEIVED" } : null;
  }
  if (row.topic === MANAGED_GUEST_MAIL_TOPICS.paymentReady) {
    return row.status === "HOLD" && row.hold_active === true && row.approval_status === "APPROVED"
      && typeof row.checkout_session_ref === "string" && row.stripe_payment_ref === null
      ? { ...facts, kind: "PAYMENT_READY", checkoutSessionRef: row.checkout_session_ref, booking } : null;
  }
  if (row.topic === MANAGED_GUEST_MAIL_TOPICS.requestDeclined) {
    return row.status === "EXPIRED" && row.approval_status === "DECLINED"
      ? { ...facts, kind: "REQUEST_DECLINED" } : null;
  }
  if (row.topic === MANAGED_GUEST_MAIL_TOPICS.paymentFailed) {
    return row.status === "EXPIRED" && row.approval_status === "APPROVED" && row.stripe_payment_ref === null
      ? { ...facts, kind: "PAYMENT_FAILED" } : null;
  }
  if (row.topic === MANAGED_GUEST_MAIL_TOPICS.requestExpired) {
    return (row.status === "HOLD" || row.status === "EXPIRED") && (row.hold_due === true || row.status === "EXPIRED")
      && (row.approval_status === "PENDING" || row.approval_status === "APPROVED") && row.stripe_payment_ref === null
      ? { ...facts, kind: "REQUEST_EXPIRED", checkoutSessionRef: typeof row.checkout_session_ref === "string" ? row.checkout_session_ref : null, booking }
      : null;
  }
  return null;
}

function managedOperationsMailFromRow(row: DbRow): ManagedOperationsMailEmail | null {
  const seller = record(row.seller_snapshot);
  if (!(salesKindOf(seller as SalesKindInput) === "MANAGED_20" || isNihoPlatformApprovalSale(seller))) return null;
  const topic = String(row.topic);
  const role = topic.startsWith("managed.office.") ? "OFFICE" : topic.startsWith("managed.provider.") ? "PROVIDER" : null;
  const kind = topic.endsWith(".new_request") ? "NEW_REQUEST" : topic.endsWith(".confirmed") ? "CONFIRMED" : topic.endsWith(".cancelled") ? "CANCELLED" : null;
  if (role === null || kind === null) return null;
  if ((kind === "NEW_REQUEST" && (row.status !== "HOLD" || row.approval_status !== "PENDING" || row.hold_active !== true))
    || (kind === "CONFIRMED" && row.status !== "CONFIRMED")
    || (kind === "CANCELLED" && row.status !== "CANCELLED")) return null;
  const occurrence = record(row.occurrence_snapshot);
  return {
    role,
    kind,
    providerId: text(row.provider_id, "provider_id"),
    productId: text(row.product_id, "product_id"),
    publicBookingId: text(row.public_booking_id, "public_booking_id"),
    experienceTitle: text(row.public_title, "public_title"),
    localDate: text(occurrence.localDate, "occurrence_snapshot.localDate"),
    localStartTime: text(occurrence.localStartTime, "occurrence_snapshot.localStartTime"),
    timeZone: text(occurrence.timeZone, "occurrence_snapshot.timeZone"),
    adultCount: count(row.adult_count, "adult_count"),
    childCount: count(row.child_count, "child_count"),
  };
}

/** bigint ids as text, in numeric order. */
const byId = (a: { id: string }, b: { id: string }) => a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The mail job's side of `booking.confirmed` and BOOKING_LINK_TOPIC for guest bookings. */
export class GuestMailOutbox {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  /**
   * Up to `limit` due confirmations of guest bookings, oldest first, each claimed for `leaseSeconds`.
   * Concurrent claimers never share a row. A row whose last attempt's lease ran out is closed first.
   */
  async claimBookingConfirmations(options: { limit: number; leaseSeconds: number }): Promise<BookingConfirmationClaim> {
    const { rows, abandoned } = await this.#claim(GUEST_MAIL_TOPIC, GUEST_MAIL_LIMITS.confirmationAttempts, options);
    const confirmations = rows
      .map((row): ClaimedBookingConfirmation => ({ id: String(row.id), deliveryRef: text(row.mail_delivery_ref, "mail_delivery_ref"), attempts: count(row.attempts, "attempts"), email: emailFromRow(row) }))
      .sort(byId);
    return { confirmations, abandoned };
  }

  /**
   * Sent, refused for good, or nothing to send: the row is done. A late report after the lease ran out
   * still closes it, so a confirmation that went out is not sent again by a later claim. Only this
   * consumer's rows: any other id changes nothing.
   */
  async completeBookingConfirmation(id: string): Promise<void> {
    await this.#complete(GUEST_MAIL_TOPIC, id);
  }

  /**
   * A transient failure for the claim counted `attempts`: wait 2^attempts minutes (60 at most), or give up
   * once the attempts are used up. Once the lease ran out and another run claimed the row, nothing changes.
   */
  async retryBookingConfirmation(id: string, attempts: number): Promise<BookingConfirmationRetry> {
    return this.#retry(GUEST_MAIL_TOPIC, GUEST_MAIL_LIMITS.confirmationAttempts, id, attempts);
  }

  /** Up to `limit` due booking link emails ("Find your booking"), as claimBookingConfirmations. */
  async claimBookingLinks(options: { limit: number; leaseSeconds: number }): Promise<BookingLinkClaim> {
    const { rows, abandoned } = await this.#claim(BOOKING_LINK_TOPIC, GUEST_MAIL_LIMITS.linkAttempts, options);
    const links = rows
      .map((row): ClaimedBookingLink => ({ id: String(row.id), deliveryRef: text(row.mail_delivery_ref, "mail_delivery_ref"), attempts: count(row.attempts, "attempts"), email: linkEmailFromRow(row) }))
      .sort(byId);
    return { links, abandoned };
  }

  /** As completeBookingConfirmation, for a booking link email. */
  async completeBookingLink(id: string): Promise<void> {
    await this.#complete(BOOKING_LINK_TOPIC, id);
  }

  /** As retryBookingConfirmation, for a booking link email (GUEST_MAIL_LIMITS.linkAttempts). */
  async retryBookingLink(id: string, attempts: number): Promise<BookingConfirmationRetry> {
    return this.#retry(BOOKING_LINK_TOPIC, GUEST_MAIL_LIMITS.linkAttempts, id, attempts);
  }

  async claimReviewInvitations(options: { limit: number; leaseSeconds: number }): Promise<ReviewInvitationClaim> {
    const { rows, abandoned } = await this.#claim(REVIEW_INVITATION_TOPIC, GUEST_MAIL_LIMITS.reviewInvitationAttempts, options);
    return {
      invitations: rows.map((row): ClaimedReviewInvitation => ({ id: String(row.id), deliveryRef: text(row.mail_delivery_ref, "mail_delivery_ref"), attempts: count(row.attempts, "attempts"), email: reviewInvitationFromRow(row) })).sort(byId),
      abandoned,
    };
  }

  async completeReviewInvitation(id: string): Promise<void> {
    await this.#complete(REVIEW_INVITATION_TOPIC, id);
  }

  async retryReviewInvitation(id: string, attempts: number): Promise<BookingConfirmationRetry> {
    return this.#retry(REVIEW_INVITATION_TOPIC, GUEST_MAIL_LIMITS.reviewInvitationAttempts, id, attempts);
  }

  async claimMeetingGuideDayBefore(options: { limit: number; leaseSeconds: number }): Promise<BookingMeetingGuideClaim> {
    const { rows, abandoned } = await this.#claim(MEETING_GUIDE_DAY_BEFORE_TOPIC, GUEST_MAIL_LIMITS.meetingGuideAttempts, options);
    return {
      guides: rows.map((row): ClaimedBookingMeetingGuide => ({ id: String(row.id), deliveryRef: text(row.mail_delivery_ref, "mail_delivery_ref"), attempts: count(row.attempts, "attempts"), email: meetingGuideEmailFromRow(row) })).sort(byId),
      abandoned,
    };
  }

  async completeMeetingGuideDayBefore(id: string): Promise<void> {
    await this.#complete(MEETING_GUIDE_DAY_BEFORE_TOPIC, id);
  }

  async retryMeetingGuideDayBefore(id: string, attempts: number): Promise<BookingConfirmationRetry> {
    return this.#retry(MEETING_GUIDE_DAY_BEFORE_TOPIC, GUEST_MAIL_LIMITS.meetingGuideAttempts, id, attempts);
  }

  /**
   * Up to `limit` due notices of a cancellation, a refund done or a declined request (#285 slice 7), as
   * claimBookingConfirmations. Each says what it says at the time it is sent: a refund that failed after all
   * sends nothing.
   */
  async claimBookingNotices(options: { limit: number; leaseSeconds: number }): Promise<BookingNoticeClaim> {
    const { rows, abandoned } = await this.#claim(NOTICE_TOPICS, GUEST_MAIL_LIMITS.noticeAttempts, options);
    const notices = rows
      .map((row): ClaimedBookingNotice => ({ id: String(row.id), deliveryRef: text(row.mail_delivery_ref, "mail_delivery_ref"), attempts: count(row.attempts, "attempts"), email: noticeFromRow(row) }))
      .sort(byId);
    return { notices, abandoned };
  }

  /** As completeBookingConfirmation, for a notice. */
  async completeBookingNotice(id: string): Promise<void> {
    await this.#complete(NOTICE_TOPICS, id);
  }

  /** As retryBookingConfirmation, for a notice (GUEST_MAIL_LIMITS.noticeAttempts). */
  async retryBookingNotice(id: string, attempts: number): Promise<BookingConfirmationRetry> {
    return this.#retry(NOTICE_TOPICS, GUEST_MAIL_LIMITS.noticeAttempts, id, attempts);
  }

  async claimManagedGuestMails(options: { limit: number; leaseSeconds: number }): Promise<ManagedGuestMailClaim> {
    const { rows, abandoned } = await this.#claim(MANAGED_GUEST_TOPICS, GUEST_MAIL_LIMITS.managedAttempts, options);
    return {
      mails: rows.map((row): ClaimedManagedGuestMail => ({
        id: String(row.id),
        deliveryRef: text(row.mail_delivery_ref, "mail_delivery_ref"),
        attempts: count(row.attempts, "attempts"),
        email: managedGuestMailFromRow(row),
      })).sort(byId),
      abandoned,
    };
  }

  async completeManagedGuestMail(id: string): Promise<void> {
    await this.#complete(MANAGED_GUEST_TOPICS, id);
  }

  async retryManagedGuestMail(id: string, attempts: number): Promise<BookingConfirmationRetry> {
    return this.#retry(MANAGED_GUEST_TOPICS, GUEST_MAIL_LIMITS.managedAttempts, id, attempts);
  }

  /** Rechecks business state after a Stripe read and immediately before SMTP. */
  async managedGuestMailStillSendable(
    id: string,
    input: { readonly kind: ManagedGuestMailEmail["kind"]; readonly checkoutStatus?: "open" | "complete" | "expired" },
  ): Promise<boolean> {
    assertRowId(id);
    const found = await this.#pool.query<DbRow>(
      `SELECT m.topic,b.status,b.hold_expires_at > clock_timestamp() AS hold_active,
              b.hold_expires_at <= clock_timestamp() AS hold_due,b.stripe_payment_ref,b.seller_snapshot,
              EXISTS (SELECT 1 FROM outbox_messages failed
                        WHERE failed.provider_id=m.provider_id AND failed.aggregate_id=m.aggregate_id AND failed.topic=$3) AS payment_failed,
              g.approval_status,g.checkout_session_ref
         FROM outbox_messages m
         JOIN bookings b ON ${BOOKING_OF("m")}
         JOIN booking_guests g ON g.provider_id=b.provider_id AND g.booking_id=b.id
        WHERE m.id=$1 AND m.topic=ANY($2::text[]) AND m.processed_at IS NULL`,
      [id, [...MANAGED_GUEST_TOPICS], MANAGED_GUEST_MAIL_TOPICS.paymentFailed],
    );
    const row = found.rows[0];
    if (!row) return false;
    const seller = record(row.seller_snapshot);
    if (!isNihoPlatformApprovalSale(seller)) return false;
    if (input.kind === "REQUEST_RECEIVED") {
      return row.topic === MANAGED_GUEST_MAIL_TOPICS.requestReceived && row.status === "HOLD" && row.stripe_payment_ref === null
        && row.hold_active === true && (row.approval_status === "PENDING" || row.approval_status === "APPROVED");
    }
    if (input.kind === "PAYMENT_READY") {
      return row.topic === MANAGED_GUEST_MAIL_TOPICS.paymentReady && input.checkoutStatus === "open" && row.status === "HOLD"
        && row.hold_active === true && row.stripe_payment_ref === null && row.approval_status === "APPROVED"
        && typeof row.checkout_session_ref === "string";
    }
    if (input.kind === "REQUEST_DECLINED") {
      return row.topic === MANAGED_GUEST_MAIL_TOPICS.requestDeclined && row.status === "EXPIRED" && row.approval_status === "DECLINED";
    }
    if (input.kind === "PAYMENT_FAILED") {
      return row.topic === MANAGED_GUEST_MAIL_TOPICS.paymentFailed && row.status === "EXPIRED"
        && row.approval_status === "APPROVED" && row.stripe_payment_ref === null;
    }
    const attached = typeof row.checkout_session_ref === "string";
    return row.topic === MANAGED_GUEST_MAIL_TOPICS.requestExpired && row.payment_failed !== true
      && (row.status === "HOLD" || row.status === "EXPIRED")
      && (row.hold_due === true || row.status === "EXPIRED") && row.stripe_payment_ref === null
      && (row.approval_status === "PENDING" || row.approval_status === "APPROVED")
      && (!attached || input.checkoutStatus === "expired");
  }

  async claimManagedOperationsMails(options: { limit: number; leaseSeconds: number; includeProvider?: boolean }): Promise<ManagedOperationsMailClaim> {
    const limit = boundedInteger(options?.limit, "limit", 1, GUEST_MAIL_LIMITS.claimLimitMax);
    const leaseSeconds = boundedInteger(options?.leaseSeconds, "leaseSeconds", GUEST_MAIL_LIMITS.leaseSecondsMin, GUEST_MAIL_LIMITS.leaseSecondsMax);
    const topics = options.includeProvider === false
      ? MANAGED_OPERATIONS_TOPICS.filter((topic) => topic.startsWith("managed.office."))
      : MANAGED_OPERATIONS_TOPICS;
    return withTransaction(this.#pool, async (client) => {
      const abandoned = await client.query(
        `UPDATE outbox_messages SET processed_at=clock_timestamp()
          WHERE topic=ANY($1::text[]) AND processed_at IS NULL AND attempts >= $2 AND available_at <= clock_timestamp()`,
        [topics, GUEST_MAIL_LIMITS.managedAttempts],
      );
      const claimed = await client.query<DbRow>(
        `WITH due AS (
           SELECT id FROM outbox_messages
            WHERE topic=ANY($1::text[]) AND processed_at IS NULL AND attempts < $2 AND available_at <= clock_timestamp()
            ORDER BY available_at,id LIMIT $3 FOR UPDATE SKIP LOCKED
         ), claimed AS (
           UPDATE outbox_messages o SET available_at=clock_timestamp()+make_interval(secs=>$4),attempts=o.attempts+1
             FROM due WHERE o.id=due.id
           RETURNING o.id,o.attempts,o.provider_id,o.aggregate_id,o.topic
         )
         SELECT c.id::text AS id,c.attempts,c.provider_id,c.topic,b.public_booking_id::text AS public_booking_id,
                b.product_id,b.status,b.occurrence_snapshot,b.seller_snapshot,
                b.hold_expires_at > clock_timestamp() AS hold_active,
                g.adult_count,g.child_count,g.approval_status,p.public_title
           FROM claimed c
           JOIN bookings b ON ${BOOKING_OF("c")}
           JOIN booking_guests g ON g.provider_id=b.provider_id AND g.booking_id=b.id
           JOIN experience_products p ON p.provider_id=b.provider_id AND p.id=b.product_id`,
        [topics, GUEST_MAIL_LIMITS.managedAttempts, limit, leaseSeconds],
      );
      return {
        mails: claimed.rows.map((row): ClaimedManagedOperationsMail => ({
          id: String(row.id), attempts: count(row.attempts, "attempts"), email: managedOperationsMailFromRow(row),
        })).sort(byId),
        abandoned: abandoned.rowCount ?? 0,
      };
    });
  }

  async completeManagedOperationsMail(id: string): Promise<void> {
    assertRowId(id);
    await this.#pool.query(
      "UPDATE outbox_messages SET processed_at=clock_timestamp() WHERE id=$1 AND topic=ANY($2::text[]) AND processed_at IS NULL",
      [id, [...MANAGED_OPERATIONS_TOPICS]],
    );
  }

  async retryManagedOperationsMail(id: string, attempts: number): Promise<BookingConfirmationRetry> {
    assertRowId(id);
    boundedInteger(attempts, "attempts", 1, GUEST_MAIL_LIMITS.managedAttempts);
    const updated = await this.#pool.query<DbRow>(
      `UPDATE outbox_messages
          SET available_at=CASE WHEN attempts < $3 THEN clock_timestamp()+make_interval(mins=>LEAST(power(2,attempts),60)::int) ELSE available_at END,
              processed_at=CASE WHEN attempts < $3 THEN NULL ELSE clock_timestamp() END
        WHERE id=$1 AND topic=ANY($2::text[]) AND attempts=$4 AND processed_at IS NULL
        RETURNING processed_at IS NOT NULL AS gave_up`,
      [id, [...MANAGED_OPERATIONS_TOPICS], GUEST_MAIL_LIMITS.managedAttempts, attempts],
    );
    const row = updated.rows[0];
    return !row ? "STALE" : row.gave_up === true ? "FAILED" : "RETRY";
  }

  /**
   * Persist a post-accept report from NIHO against the local opaque delivery reference: a guest booking mail of
   * this outbox, or a booking thread's message (`guest_question_messages`). NIHO forwards
   * no address, subject, body, or diagnostic. Only a correlated hard DSN suppresses later mail; an ARF
   * candidate remains unverified and has no automatic host or delivery effect.
   */
  async recordDeliveryFeedback(input: GuestMailDeliveryFeedback): Promise<GuestMailDeliveryFeedbackResult> {
    if (!EXTERNAL_MAIL_EVENT_ID.test(input.eventId)) throw new StoreValidationError("eventId must be a bounded external event id.");
    if (!MAIL_DELIVERY_REF.test(input.deliveryRef)) throw new StoreValidationError("deliveryRef must be an opaque guest mail reference.");
    if (!(input.reportedAt instanceof Date) || !Number.isFinite(input.reportedAt.getTime())) throw new StoreValidationError("reportedAt must be a valid date.");
    const isBounce = input.reportType === "BOUNCE" && input.verification === "CORRELATED_DSN" && input.classification !== "SPAM_COMPLAINT";
    const isComplaint = input.reportType === "COMPLAINT" && input.verification === "UNVERIFIED_ARF" && input.classification === "SPAM_COMPLAINT";
    if (!isBounce && !isComplaint) throw new StoreValidationError("report type, verification and classification must agree.");

    return withTransaction(this.#pool, async (client) => {
      const existing = await client.query<DbRow>(
        `SELECT external_event_id, mail_delivery_ref, report_type, verification, classification, reported_at
           FROM guest_mail_delivery_feedback
          WHERE external_event_id=$1 OR (mail_delivery_ref=$2 AND report_type=$3)
          ORDER BY (external_event_id=$1) DESC
          FOR UPDATE`,
        [input.eventId, input.deliveryRef, input.reportType],
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0]!;
        if (!sameFeedbackEvent(row, input)) {
          throw new StoreError("An external mail feedback event id was reused with different content.");
        }
        return "DUPLICATE";
      }

      const source = await client.query<DbRow>(
        `SELECT o.provider_id, b.id::text AS booking_id, b.public_booking_id::text AS public_booking_id,
                b.occurrence_snapshot, g.guest_email_key, p.public_title,
                (g.adult_count + g.child_count)::int AS seats
           FROM outbox_messages o
           JOIN bookings b ON ${BOOKING_OF("o")}
           JOIN booking_guests g ON g.provider_id=b.provider_id AND g.booking_id=b.id
           JOIN experience_products p ON p.provider_id=b.provider_id AND p.id=b.product_id
          WHERE o.mail_delivery_ref=$1 AND o.aggregate_type='booking' AND o.topic=ANY($2::text[])
          FOR UPDATE OF g`,
        [input.deliveryRef, [...GUEST_BOOKING_MAIL_TOPICS]],
      );
      // A booking thread's host reply or NIHO support contact carries the same kind of reference (#128). A
      // question before booking has none, so it never matches here.
      const message = source.rows[0] ? null : await client.query<DbRow>(
        `SELECT m.provider_id, b.id::text AS booking_id, b.public_booking_id::text AS public_booking_id,
                b.occurrence_snapshot, g.guest_email_key, p.public_title,
                (g.adult_count + g.child_count)::int AS seats
           FROM guest_question_messages m
           JOIN guest_question_threads t ON t.provider_id=m.provider_id AND t.id=m.thread_id
           JOIN bookings b ON b.provider_id=t.provider_id AND b.id=t.booking_id
           JOIN booking_guests g ON g.provider_id=b.provider_id AND g.booking_id=b.id
           JOIN experience_products p ON p.provider_id=b.provider_id AND p.id=b.product_id
          WHERE m.mail_delivery_ref=$1 AND m.author IN ('HOST','SUPPORT')
          FOR UPDATE OF g`,
        [input.deliveryRef],
      );
      const row = source.rows[0] ?? message?.rows[0];
      if (!row || typeof row.guest_email_key !== "string") return "UNMATCHED";

      const inserted = await client.query(
        `INSERT INTO guest_mail_delivery_feedback
           (external_event_id, mail_delivery_ref, provider_id, booking_id, report_type, verification, classification, reported_at)
         VALUES ($1,$2,$3,$4::bigint,$5,$6,$7,$8)
         ON CONFLICT DO NOTHING RETURNING external_event_id`,
        [input.eventId, input.deliveryRef, row.provider_id, row.booking_id, input.reportType, input.verification, input.classification, input.reportedAt],
      );
      if (inserted.rowCount !== 1) {
        const duplicate = await client.query<DbRow>(
          `SELECT external_event_id, mail_delivery_ref, report_type, verification, classification, reported_at
             FROM guest_mail_delivery_feedback
            WHERE external_event_id=$1 OR (mail_delivery_ref=$2 AND report_type=$3)
            ORDER BY (external_event_id=$1) DESC`,
          [input.eventId, input.deliveryRef, input.reportType],
        );
        const current = duplicate.rows[0];
        if (!current || !sameFeedbackEvent(current, input)) {
          throw new StoreError("A mail delivery reference was reused with different feedback.");
        }
        return "DUPLICATE";
      }

      if (isBounce && (input.classification === "NO_SUCH_ADDRESS" || input.classification === "NO_SUCH_DOMAIN")) {
        await client.query(
          `UPDATE booking_guests
              SET mail_suppressed_at=COALESCE(mail_suppressed_at,$3), mail_suppression_classification=COALESCE(mail_suppression_classification,$4)
            WHERE provider_id=$1 AND guest_email_key=$2 AND pii_erased_at IS NULL`,
          [row.provider_id, row.guest_email_key, input.reportedAt, input.classification],
        );
      }

      if (isBounce) {
        const occurrence = record(row.occurrence_snapshot);
        const payload = { v: 1, bookingId: String(row.public_booking_id), classification: input.classification,
          experienceTitle: hostNotificationTitle(String(row.public_title)), startsAt: typeof occurrence.startUtc === "string" ? occurrence.startUtc : null,
          seats: count(row.seats, "seats") };
        await client.query(
          `INSERT INTO outbox_messages (provider_id, aggregate_type, aggregate_id, topic, deduplication_key, payload)
           VALUES ($1,'booking',$2,$3,$4,jsonb_build_object('v',1,'bookingId',$2::text,'classification',$5::text,
             'experienceTitle',$6::text,'startsAt',$7::text,'seats',$8::int))
           ON CONFLICT (provider_id, deduplication_key) DO NOTHING`,
          [row.provider_id, row.public_booking_id, HOST_NOTIFICATION_TOPICS.guestEmailDeliveryFailed,
            `host-email-delivery-failed:${input.deliveryRef}`, input.classification, hostNotificationTitle(String(row.public_title)),
            typeof occurrence.startUtc === "string" ? occurrence.startUtc : null, count(row.seats, "seats")],
        );
        await enqueueHostBookingMails(client, {
          providerId: String(row.provider_id), topic: HOST_MAIL_TOPICS.guestEmailDeliveryFailed, aggregateType: "booking",
          aggregateId: String(row.public_booking_id), deduplicationKey: `guest-email-delivery-failed:${input.deliveryRef}`, payload,
        });
      }
      return "RECORDED";
    });
  }

  async #claim(topic: string | readonly string[], maxAttempts: number, options: { limit: number; leaseSeconds: number }): Promise<{ rows: DbRow[]; abandoned: number }> {
    const topics = typeof topic === "string" ? [topic] : [...topic];
    const reviewInvitation = topics.length === 1 && topics[0] === REVIEW_INVITATION_TOPIC;
    const limit = boundedInteger(options?.limit, "limit", 1, GUEST_MAIL_LIMITS.claimLimitMax);
    const leaseSeconds = boundedInteger(options?.leaseSeconds, "leaseSeconds", GUEST_MAIL_LIMITS.leaseSecondsMin, GUEST_MAIL_LIMITS.leaseSecondsMax);
    return withTransaction(this.#pool, async (client) => {
      // A hard bounce may arrive while a later notice is waiting behind its backoff. Close those rows
      // once their lease is due, without retrying the same address or changing business booking state.
      const suppressed = await client.query(
        `UPDATE outbox_messages m SET processed_at=clock_timestamp()
          WHERE m.topic=ANY($1::text[]) AND m.aggregate_type='booking' AND m.processed_at IS NULL
            AND m.available_at <= clock_timestamp()
            AND EXISTS (SELECT 1 FROM bookings b JOIN booking_guests g ON g.provider_id=b.provider_id AND g.booking_id=b.id
                         WHERE ${BOOKING_OF("m")} AND g.guest_email_key IS NOT NULL
                           AND EXISTS (SELECT 1 FROM booking_guests suppressed
                                        WHERE suppressed.provider_id=g.provider_id AND suppressed.guest_email_key=g.guest_email_key
                                          AND suppressed.mail_suppressed_at IS NOT NULL))`,
        [topics],
      );
      const abandoned = await client.query(
        `UPDATE outbox_messages m SET processed_at = clock_timestamp()
          WHERE ${GUEST_ROW("m")} AND m.attempts >= $2 AND m.available_at <= clock_timestamp()`,
        [topics, maxAttempts],
      );
      const claimed = await client.query<DbRow>(
        `WITH due AS (
           SELECT m.id FROM outbox_messages m
            WHERE ${GUEST_ROW("m")} AND m.attempts < $2 AND m.available_at <= clock_timestamp()
            ORDER BY m.available_at, m.id
            LIMIT $3
            FOR UPDATE OF m SKIP LOCKED
         ), claimed AS (
           UPDATE outbox_messages o
              SET available_at = clock_timestamp() + make_interval(secs => $4), attempts = o.attempts + 1,
                  mail_delivery_ref=COALESCE(o.mail_delivery_ref,'ex1_' || replace(gen_random_uuid()::text,'-',''))
             FROM due
            WHERE o.id = due.id
           RETURNING o.id, o.attempts, o.provider_id, o.aggregate_id, o.topic, o.payload, o.mail_delivery_ref
         )
         SELECT c.id::text AS id, c.attempts, c.topic, c.provider_id, c.mail_delivery_ref, c.payload AS outbox_payload, b.id::text AS booking_id,
                ${reviewInvitation ? "a.status" : "NULL::text"} AS attendance_status, b.public_booking_id::text AS public_booking_id, b.status,
                b.product_id,b.occurrence_snapshot, b.pricing_snapshot, b.seller_snapshot, b.cancelled_by, b.cancellation_reason,
                b.hold_expires_at,b.hold_expires_at > clock_timestamp() AS hold_active,
                b.hold_expires_at <= clock_timestamp() AS hold_due,b.stripe_payment_ref,
                (b.occurrence_snapshot->>'endUtc')::timestamptz + make_interval(days => $5) > clock_timestamp() AS link_open,
                (b.occurrence_snapshot->>'startUtc')::timestamptz > clock_timestamp() AS before_start,
                g.guest_email, g.guest_name, g.guest_language, g.approval_status, g.approval_decided_at, g.checkout_session_ref,
                g.adult_count, g.child_count, p.public_title, p.slug, ${productPageFlagsSql("b.provider_id", "b.product_id")},
                CASE WHEN g.guest_language='JA' THEN NULLIF(btrim(pub.content->'ja'->>'title'),'') END AS public_title_ja,
                pub.content->>'japaneseOnly' = 'true' AS japanese_only,
                provider.public_display_name AS provider_public_name,provider.public_display_name_en AS provider_public_name_en,
                guide_snapshot.guide AS meeting_guide,
                (SELECT COALESCE(sum(x.amount), 0)::text FROM booking_refunds x
                  WHERE x.provider_id = b.provider_id AND x.booking_id = b.id AND x.status <> 'FAILED') AS refunding_amount,
                r.status AS refund_status, r.amount AS refund_amount, r.currency AS refund_currency, q.decline_message,
                b.occurrence_id, ch.to_occurrence_id AS change_to_occurrence_id, ch.from_snapshot AS change_from_snapshot
           FROM claimed c
           JOIN bookings b ON ${BOOKING_OF("c")}
           JOIN booking_guests g ON g.provider_id = b.provider_id AND g.booking_id = b.id
           ${reviewInvitation ? "LEFT JOIN booking_attendance a ON a.provider_id = b.provider_id AND a.booking_id = b.id" : ""}
           JOIN experience_products p ON p.provider_id = b.provider_id AND p.id = b.product_id
           LEFT JOIN experience_provider_public_profiles provider ON provider.provider_id=b.provider_id
             AND b.seller_snapshot->>'chargeMode'='PLATFORM'
           LEFT JOIN experience_product_publication_states pub_state ON pub_state.provider_id=b.provider_id AND pub_state.product_id=b.product_id
           LEFT JOIN experience_product_publications pub ON pub.id=pub_state.current_publication_id
           LEFT JOIN booking_meeting_guide_snapshots guide_snapshot ON guide_snapshot.provider_id=b.provider_id AND guide_snapshot.booking_id=b.id
           LEFT JOIN booking_refunds r ON r.provider_id = b.provider_id AND r.booking_id = b.id
                 AND r.id = (CASE WHEN c.payload->>'refundId' ~ ${UUID_TEXT} THEN (c.payload->>'refundId')::uuid END)
           LEFT JOIN booking_cancellation_requests q ON q.provider_id = b.provider_id AND q.booking_id = b.id
                 AND q.id = (CASE WHEN c.payload->>'requestId' ~ ${UUID_TEXT} THEN (c.payload->>'requestId')::uuid END)
           LEFT JOIN booking_changes ch ON ch.provider_id = b.provider_id AND ch.booking_id = b.id
                 AND ch.id = (CASE WHEN c.payload->>'changeId' ~ ${UUID_TEXT} THEN (c.payload->>'changeId')::uuid END)`,
        [topics, maxAttempts, limit, leaseSeconds, BOOKING_ACCESS_LIMITS.daysAfterExperience],
      );
      return { rows: claimed.rows, abandoned: (abandoned.rowCount ?? 0) + (suppressed.rowCount ?? 0) };
    });
  }

  async #complete(topic: string | readonly string[], id: string): Promise<void> {
    assertRowId(id);
    await this.#pool.query(
      `UPDATE outbox_messages m SET processed_at = clock_timestamp() WHERE m.id = $2 AND ${GUEST_ROW("m")}`,
      [typeof topic === "string" ? [topic] : [...topic], id],
    );
  }

  async #retry(topic: string | readonly string[], maxAttempts: number, id: string, attempts: number): Promise<BookingConfirmationRetry> {
    assertRowId(id);
    boundedInteger(attempts, "attempts", 1, maxAttempts);
    const updated = await this.#pool.query<DbRow>(
      `UPDATE outbox_messages m
          SET available_at = CASE WHEN m.attempts < $3 THEN clock_timestamp() + make_interval(mins => LEAST(power(2, m.attempts), 60)::int) ELSE m.available_at END,
              processed_at = CASE WHEN m.attempts < $3 THEN NULL ELSE clock_timestamp() END
        WHERE m.id = $2 AND m.attempts = $4 AND ${GUEST_ROW("m")}
        RETURNING m.processed_at IS NOT NULL AS gave_up`,
      [typeof topic === "string" ? [topic] : [...topic], id, maxAttempts, attempts],
    );
    const row = updated.rows[0];
    if (!row) return "STALE";
    return row.gave_up === true ? "FAILED" : "RETRY";
  }
}
