import { createHash } from "node:crypto";
import {
  addLocalDays,
  addMinutes,
  assertLocalDate,
  expandOccurrences,
  findOverlappingOpenOccurrenceIds,
  weekdayOf,
  type AvailabilityReason,
  type Occurrence,
  type OccurrenceOverride,
  type OccurrenceSalesState,
  type ScheduleRule,
  type Weekday,
} from "@niho-experience/experience-domain";
import type { Pool, PoolClient } from "pg";
import {
  BookingUnavailableError,
  GuestCheckoutError,
  StoreConflictError,
  StoreError,
  StoreNotFoundError,
  StoreValidationError,
  type GuestCheckoutOccurrenceReason,
} from "./errors.ts";
import {
  assertSessionWindow,
  countShown,
  cursorAfter,
  decodeBookingCursor,
  hostGuestBookingFromRow,
  hostGuestSessionFromRow,
  listBoundary,
  listLimit,
  publicBookingIdOf,
  requireBookingsOwner,
  requireBookingsReader,
  selectOne,
  selectSegment,
  selectSessionBookings,
  selectSessions,
  sessionKeyOf,
  sessionWindowEnd,
  type HostGuestBooking,
  type HostGuestBookingListOptions,
  type HostGuestBookingPage,
  type HostGuestSession,
  type HostGuestSessionKey,
  type HostGuestSessionListOptions,
} from "./host-guest-bookings.ts";
import { guestChangeSnapshotFor } from "./guest-change-terms.ts";
import { selectPlatformSales, type HostPlatformSalesKind, type HostPlatformSalesWindow } from "./host-sales-platform.ts";
import { HOST_SALES_LIMITS, salesWindowOf, selectPayoutAccounts, selectSales, type HostSalesWindow, type HostSalesWindowOptions } from "./host-sales.ts";
import { evaluateStoredInventories, lockProviderInventory } from "./inventory.ts";
import { enqueueCalendarRecalculation } from "./inventory-outbox.ts";
import { enqueueAssignmentRequestNotification, enqueueNewBookingNotification } from "./host-notification-outbox.ts";
import { assertManagedBookingPublicationOpen } from "./managed-booking-approvals.ts";
import {
  enqueueManagedBookingConfirmed,
  enqueueManagedBookingStarted,
  enqueueManagedPaymentReady,
  enqueueManagedPaymentFailed,
  expediteManagedRequestExpiry,
} from "./managed-booking-mail.ts";
import {
  BOOKING_COLUMNS,
  OVERRIDE_COLUMNS,
  RULE_COLUMNS,
  SALES_STATE_COLUMNS,
  expireLapsedHolds,
  lockBookingIdempotencyKey,
  materializeAndLockOccurrence,
  placeBookingHold,
  requireMembership,
} from "./repository.ts";
import { bookingFromRow, isoValue, overrideFromRow, productFromRow, salesStateFromRow, scheduleRuleFromRow, type DbRow } from "./rows.ts";
import { countingAgentConsent, nativeDisclosureName } from "./agent-consent.ts";
import { agentPlanSql, countedAgentConsentSql, isNihoPlatformApprovalSale, nihoSupportPlanSql, salesKindOf } from "./sales-kind.ts";
import { providerOpenSql } from "./public-publication-scope.ts";
import { withTransaction } from "./transaction.ts";
import type { BookingRecord, BookingStatus, ExperienceSalesPlan, GuestCancellationPolicy, HostActor, ProductRecord, ProductSeller, StoredScheduleRule } from "./types.ts";
import { assertCanonicalInstant, assertMoney, assertNonEmptyText, assertStoreIdentifier, chargeablePlatformFee } from "./validation.ts";

/**
 * The bounds of the public booking flow. Input bounds follow NIHO's public checkout contract
 * (PublicExperienceCheckoutRequest, PublicExperienceBookingQuestion, docs/api-contract.md) and
 * GUEST_PHONE_LIMITS in packages/api-client/src/journey.ts; migration 0023 keeps the same ones.
 * The hold and request limits are this store's (NIHO's contract does not state its numbers).
 */
export const GUEST_BOOKING_LIMITS = {
  /**
   * 35 minutes: a Stripe Checkout Session lasts 30 minutes at least and experience-payments ends it 60 s
   * before the hold, so the rest (4 minutes) is the time between the hold and the Session's creation.
   */
  defaultHoldSeconds: 2_100,
  /** An office-approved NIHO platform request gives the office one day; never accepted from the browser. */
  approvalHoldSeconds: 24 * 60 * 60,
  /** Availability and checkout cover the Tokyo date of today through 89 days later. */
  windowDays: 90,
  maxPartySize: 500,
  /** Stripe's smallest JPY charge; a product below it is not sold. */
  minimumChargeYen: 50,
  bookingQuestions: 5,
  questionOptionsMin: 2,
  questionOptionsMax: 8,
  shortTextAnswerMaxLength: 200,
  longTextAnswerMaxLength: 1000,
  guestNameMaxLength: 100,
  guestEmailMaxLength: 254,
  noteMaxLength: 500,
  phoneMaxLength: 24,
  phoneMinDigits: 7,
  phoneMaxDigits: 15,
  activeHoldsPerGuestPerProduct: 2,
  activeHoldsPerProduct: 30,
  bookingsPerGuestPerHour: 5,
  /** Shared checkout IP policy aligned with NIHO's public Checkout policy (#374, 5 attempts per 10 minutes). */
  checkoutIpAttemptsPerWindow: 5,
  checkoutIpWindowSeconds: 600,
  /** How many of the provider's lapsed holds a new checkout marks EXPIRED on its way (#285 slice 4). */
  lapsedHoldsExpiredPerCheckout: 100,
} as const;

/** NIHO's fee on a guest booking, in basis points (owner decision 2026-10-31, #285; payment fees included). */
export const PLATFORM_FEE_BASIS_POINTS = { supportOff: 1000, supportOn: 1500 } as const;

/** What NIHO charges a provider on bookings made here (migration 0025). */
export interface ProviderSaleSettings {
  readonly providerId: string;
  /** NIHO support (docs/admin-support.md 支援条件). */
  readonly supportEnabled: boolean;
  readonly platformFeeBasisPoints: 1000 | 1500;
  /** Null for rows written before the host accepted the Experience support agreement. */
  readonly supportConsentVersion: string | null;
  /** Null until the host explicitly accepts the Experience support agreement. */
  readonly supportAgreementRevision: number | null;
  readonly supportConsentedBy: string | null;
  readonly supportConsentedAtUtc: string | null;
  readonly version: number;
  readonly updatedAtUtc: string;
}

export type BookingQuestionInputType = "SHORT_TEXT" | "LONG_TEXT" | "SINGLE_SELECT" | "MULTI_SELECT";

/** NIHO's PublicExperienceBookingQuestion. */
export interface BookingQuestion {
  readonly id: string;
  readonly prompt: string;
  readonly description: string | null;
  readonly inputType: BookingQuestionInputType;
  readonly required: boolean;
  /** Empty for text questions; 2-8 for select questions. */
  readonly options: readonly { readonly id: string; readonly label: string }[];
}

/** NIHO's PublicExperienceChildPricing. */
export interface ChildPricing {
  readonly priceYen: number;
  readonly minAge: number;
  readonly maxAge: number;
  /** A party of children only is refused. */
  readonly adultRequired: boolean;
}

/** The adult price of one public offer (`schedule_rules.id`). */
export interface OfferPriceInput {
  readonly offerId: string;
  readonly adultPriceYen: number;
}

export interface ProductSaleTermsInput {
  /**
   * Complete replacement for every active offer. An empty array clears overrides and restores product.unit_amount.
   * Omission (or null) preserves the current set; a product without overrides uses product.unit_amount.
   */
  readonly offerPrices?: readonly OfferPriceInput[] | null;
  /** null: the product takes no children. */
  readonly childPricing: ChildPricing | null;
  readonly minimumParticipants: number;
  /** A party below this count still pays at least this many adult prices. Defaults to the neutral value 1. */
  readonly minimumChargeableParticipants?: number;
  readonly maxPartySize: number;
  readonly cancellationPolicy: ProductSaleCancellationPolicy;
  /** Set both values with cancellationPolicy=CUSTOM to define a non-legacy cancellation rule. */
  readonly cancellationWindowMinutesBeforeStart?: number | null;
  readonly cancellationRefundBasisPoints?: number;
  /** Operations-only attendance threshold. It is never included in guest-facing DTOs. */
  readonly minimumAttendance?: number | null;
  readonly bookingQuestions: readonly BookingQuestion[];
  /** 参加の条件 (#110): the version a guest must consent to, or null. */
  readonly conditionsVersion: string | null;
}

/** `CUSTOM` is a host write/read code; persistence keeps a legacy-compatible `NONE` marker plus the explicit pair. */
export type ProductSaleCancellationPolicy = GuestCancellationPolicy | "CUSTOM";

export interface NormalizedProductSaleTermsInput extends Omit<ProductSaleTermsInput,
  "offerPrices" | "minimumChargeableParticipants" | "cancellationWindowMinutesBeforeStart" | "cancellationRefundBasisPoints" | "minimumAttendance" | "cancellationPolicy"> {
  readonly offerPrices?: readonly OfferPriceInput[];
  readonly cancellationPolicy: GuestCancellationPolicy;
  readonly minimumChargeableParticipants: number;
  readonly cancellationWindowMinutesBeforeStart: number | null;
  readonly cancellationRefundBasisPoints: number;
  readonly minimumAttendance: number | null;
}

export interface ProductSaleTerms extends Omit<NormalizedProductSaleTermsInput, "offerPrices"> {
  readonly providerId: string;
  readonly productId: string;
  readonly bookingQuestionsFingerprint: string;
  readonly version: number;
  readonly updatedAtUtc: string;
  /** null means this product still intentionally uses product.unit_amount. */
  readonly offerPrices: readonly OfferPriceInput[] | null;
}

/** NIHO's PublicExperienceOffer: one active schedule rule of the product. */
export interface PublicBookingOffer {
  readonly id: string;
  readonly name: string;
  readonly shortDescription: string | null;
  readonly pricing: {
    readonly currency: "JPY";
    readonly taxIncluded: true;
    readonly adultPriceYen: number;
    readonly child: ChildPricing | null;
  };
  readonly capacity: number;
  readonly maxPartySize: number;
  readonly minimumParticipants: number;
  readonly minimumChargeableParticipants: number;
  readonly durationMinutes: number;
  /** Asia/Tokyo HH:mm. */
  readonly startTime: string;
  /** 0 = Sunday … 6 = Saturday. */
  readonly weekdays: readonly number[];
  readonly cancellationPolicy: { readonly code: GuestCancellationPolicy | "CUSTOM"; readonly freeCancellationHoursBefore: 24 | 48 | null };
  readonly cancellationTerms: {
    readonly cancellationWindowMinutesBeforeStart: number | null;
    readonly refundBasisPoints: number;
  };
  readonly acceptanceMode: "INSTANT" | "APPROVAL";
  readonly bookingQuestions: readonly BookingQuestion[];
  readonly bookingQuestionsFingerprint: string;
}

/** What the booking form needs. providerId and productId are for the server only, never a public response. */
export interface PublicBookingTerms {
  readonly providerId: string;
  readonly productId: string;
  readonly title: string;
  readonly currency: "JPY";
  readonly sellerDisplayName: string;
  readonly sellerDisclosureUrl?: string;
  /** Public route for booking questions under the active immutable sales revision. */
  readonly bookingContact?: "NIHO_SUPPORT" | "PROVIDER";
  /** 代理受領 (#725): the legal name of the party that takes the payment for the seller (the host). Absent for every other sale. */
  readonly paymentCollectedBy?: string;
  readonly offers: readonly PublicBookingOffer[];
  readonly conditionsVersion: string | null;
  /** Required on checkout for products with explicit sales-plan versions; absent for legacy products. */
  readonly salesPlanRevision?: number;
  /** Internal route gate; public projections deliberately omit it. */
  readonly salesPlan?: ExperienceSalesPlan;
  /** Internal flag for a Direct sale without a sales-plan revision at the original 10% fee. */
  readonly legacyDirect10?: true;
}

/**
 * #712: Keep the booking consent of the existing Community Dinner while its original, pre-versioned
 * Direct sale is still in use. The deployment hash identifies the provider and product together without exposing their IDs.
 */
export function legacyDirectConsentVersion(
  terms: Pick<PublicBookingTerms, "providerId" | "productId" | "legacyDirect10">,
  legacyDirectProductHash: string | undefined,
): string | undefined {
  if (!legacyDirectProductHash || terms.legacyDirect10 !== true) return undefined;
  const hash = createHash("sha256").update(JSON.stringify([terms.providerId, terms.productId])).digest("hex");
  return hash === legacyDirectProductHash ? "2026-10-01" : undefined;
}

export type PublicOccurrenceReason = "CUTOFF" | "FULL" | "UNAVAILABLE";

/** NIHO's PublicExperienceOccurrence. */
export interface PublicOccurrence {
  readonly offerId: string;
  /** Asia/Tokyo YYYY-MM-DD. */
  readonly date: string;
  readonly startAt: string;
  readonly endAt: string;
  /** UTC: the start minus the rule's booking cutoff, the moment after which the same occurrence answers CUTOFF (#146). */
  readonly bookingClosesAt: string;
  readonly bookable: boolean;
  readonly seatsLeft: number;
  readonly reason: PublicOccurrenceReason | null;
}

/** NIHO's PublicExperienceAvailabilityResponse. */
export interface PublicAvailability {
  readonly generatedAt: string;
  readonly timeZone: "Asia/Tokyo";
  readonly windowDays: number;
  readonly occurrences: readonly PublicOccurrence[];
}

/** NIHO's PublicExperienceCheckoutAnswer: text for text questions, optionIds for select questions. */
export interface GuestBookingAnswer {
  readonly questionId: string;
  readonly text?: string;
  readonly optionIds?: readonly string[];
}

export interface GuestBookingUtm {
  readonly utmSource?: string;
  readonly utmMedium?: string;
  readonly utmCampaign?: string;
  readonly utmContent?: string;
}

/** NIHO's checkout request plus what the web layer adds (the current consent version, the guest's language). */
export interface StartGuestBookingInput {
  readonly slug: string;
  readonly offerId: string;
  /** Asia/Tokyo YYYY-MM-DD of the occurrence, as availability lists it. */
  readonly occurrenceDate: string;
  readonly adultCount: number;
  readonly childCount: number;
  readonly expectedTotalYen: number;
  readonly bookingQuestionsFingerprint: string;
  readonly salesPlanRevision?: number;
  /** An explicit false from the public runtime closes new platform bookings while settlement remains available. */
  readonly managedSalesEnabled?: boolean;
  /** 代理受領 (#725): only an explicit true opens a booking the host sells while NIHO takes the payment. Absent or false closes it. */
  readonly agentSalesEnabled?: boolean;
  /**
   * NIHOサポート 15% (#507): only an explicit true opens a booking sold on the new plan. Absent or false closes it. While it is true,
   * new bookings on the plans it replaces (the 20% sale, 代理受領, a Direct 15% sale) are closed; an independent 10% sale is not.
   */
  readonly nihoSupportSalesEnabled?: boolean;
  readonly answers?: readonly GuestBookingAnswer[];
  /** consent.agreedVersion of the request. */
  readonly termsConsentVersion: string;
  /** The terms version the site shows now (web configuration). */
  readonly currentConsentVersion: string;
  /** Server-configured provider/product hash of the existing Dinner; never taken from a checkout body or slug. */
  readonly legacyDirectProductHash?: string;
  /** conditionsConsent.version of the request. */
  readonly conditionsConsentVersion?: string | null;
  readonly guestName: string;
  readonly guestEmail: string;
  readonly guestPhone?: string | null;
  readonly guestLanguage: "EN" | "JA";
  readonly note?: string | null;
  /** Leave out when the browser sends DNT: 1. */
  readonly utm?: GuestBookingUtm;
  readonly clientRequestKey: string;
  /** HMAC-SHA256 of the trusted edge's client IP; raw IP is never passed into the store or persisted. */
  readonly checkoutIpDigest?: string;
  /** Defaults to the repository's (35 minutes); 60-3600. */
  readonly holdSeconds?: number;
  /** Where the booking is made: the experience site itself (default) or the widget framed on the host's site. */
  readonly salesChannel?: GuestBookingSalesChannel;
  /** EMBED only: the framing site's origin (https://host[:port], lower case). Never a path or query. */
  readonly embedOrigin?: string | null;
}

export type GuestBookingSalesChannel = "SITE" | "EMBED";

/** A new hold, or the earlier booking of the same request. */
export interface GuestBookingStart {
  readonly publicBookingId: string;
  readonly status: BookingStatus;
  readonly holdExpiresAt: string;
  readonly totalAmount: number;
  readonly currency: string;
  readonly stripeConnectAccountRef: string;
  readonly sellerDisplayName: string;
  readonly productTitle: string;
  /** null once the guest data was erased. */
  readonly guestEmail: string | null;
  /** The Checkout Session already attached to this booking (a repeated request), or null. */
  readonly checkoutSessionRef: string | null;
  /**
   * The framing site's origin of this request: what a new EMBED booking stores, and for a repeated request the same value
   * (the request's own, which the matching fingerprint shows is the one stored). null for SITE or an unknown origin.
   */
  readonly embedOrigin: string | null;
  /** For experience-payments' createDirectCheckout. */
  readonly booking: BookingRecord;
}

/** A guest's Stripe Checkout Session that ended unpaid: experience-payments' VerifiedDirectCheckoutEndedEvent. */
export interface ReleaseGuestHoldInput {
  readonly publicBookingId: string;
  /** The Session the event is about. */
  readonly checkoutSessionRef: string;
  /** The Stripe Connect account on the verified webhook envelope. */
  readonly connectedAccountId: string;
  readonly stripeEventId: string;
  readonly stripeEventType: "checkout.session.expired" | "checkout.session.async_payment_failed";
  readonly eventOccurredAtUtc: string;
}

export interface GuestHoldRelease {
  /** The booking's status after the event. */
  readonly status: BookingStatus;
  /** This event gave the seats back (HOLD became EXPIRED). */
  readonly released: boolean;
  /** The event was recorded before; nothing changed. */
  readonly duplicateEvent: boolean;
}

type Queryable = Pool | PoolClient;
type InputType = BookingQuestionInputType;

const INPUT_TYPES: ReadonlySet<string> = new Set(["SHORT_TEXT", "LONG_TEXT", "SINGLE_SELECT", "MULTI_SELECT"]);
const CANCELLATION_POLICIES: ReadonlySet<string> = new Set(["FREE_UNTIL_24H", "FREE_UNTIL_48H", "NONE", "CUSTOM"]);
const UTM_KEYS = ["utmSource", "utmMedium", "utmCampaign", "utmContent"] as const;
const PUBLIC_ID = /^[A-Za-z0-9_-]{1,40}$/;
const OFFER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const REQUEST_KEY = /^[A-Za-z0-9._:-]{8,120}$/;
const UTM_VALUE = /^[a-z0-9_-]{1,64}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[0-9 ().-]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_REF = /^[A-Za-z0-9_-]{1,256}$/;
/** The same shape as booking_guests_embed_origin_check (migration 0089). */
const EMBED_ORIGIN = /^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?$/;
/** A Stripe Checkout Session ID as the return page receives it. */
const CHECKOUT_SESSION_ID = /^cs_[A-Za-z0-9_]{1,250}$/;
const ENDED_SESSION_EVENTS: ReadonlySet<string> = new Set(["checkout.session.expired", "checkout.session.async_payment_failed"]);
/** Control characters other than tab and line breaks. */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const ANY_CONTROL = /[\u0000-\u001F\u007F]/;
const WEEKDAY_NUMBER: Readonly<Record<Weekday, number>> = {
  SUNDAY: 0, MONDAY: 1, TUESDAY: 2, WEDNESDAY: 3, THURSDAY: 4, FRIDAY: 5, SATURDAY: 6,
};
/** bookings.idempotency_key holds 256 characters: "guest-checkout:" + product id + ":" + a 120-character key. */
export const MAX_SELLABLE_PRODUCT_ID_LENGTH = 120;
const MAX_LISTED_OCCURRENCES = 2_000;
/** sellableSlugs answers for one page of cards. */
const MAX_SELLABLE_SLUGS_ASKED = 200;

export const EXPERIENCE_SUPPORT_CONSENT_VERSION = "2026-10-23" as const;
export const SALE_SETTINGS_COLUMNS = "provider_id, support_enabled, platform_fee_basis_points, support_consent_version, support_agreement_revision, support_consented_by, support_consented_at, version, updated_at";
export const TERMS_COLUMNS = `
  provider_id, product_id, child_price_amount, child_min_age, child_max_age, child_adult_required,
  minimum_participants, minimum_chargeable_participants, max_party_size,
  cancellation_policy, cancellation_window_minutes_before_start, cancellation_refund_basis_points,
  minimum_attendance, booking_questions,
  booking_questions_fingerprint, conditions_version, offer_prices_configured, version, updated_at`;

/* ---------- sale terms ---------- */

// The exported validation and schedule helpers are shared with the operator's bootstrap utility;
// index.ts does not export them.

function plainText(value: unknown, path: string, max: number): string {
  if (typeof value !== "string" || ANY_CONTROL.test(value)) throw new StoreValidationError(`${path} must be one line of text.`);
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > max) throw new StoreValidationError(`${path} must contain 1-${max} characters.`);
  return trimmed;
}

function integerIn(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new StoreValidationError(`${path} must be an integer from ${min} to ${max}.`);
  }
  return value;
}

function validQuestions(value: unknown): BookingQuestion[] {
  if (!Array.isArray(value) || value.length > GUEST_BOOKING_LIMITS.bookingQuestions) {
    throw new StoreValidationError(`bookingQuestions must be an array of at most ${GUEST_BOOKING_LIMITS.bookingQuestions}.`);
  }
  const ids = new Set<string>();
  return value.map((raw: unknown, index): BookingQuestion => {
    const path = `bookingQuestions.${index}`;
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new StoreValidationError(`${path} must be an object.`);
    const question = raw as Record<string, unknown>;
    if (typeof question.id !== "string" || !PUBLIC_ID.test(question.id) || ids.has(question.id)) {
      throw new StoreValidationError(`${path}.id must be a unique 1-40 character id of letters, digits, _ or -.`);
    }
    ids.add(question.id);
    if (typeof question.inputType !== "string" || !INPUT_TYPES.has(question.inputType)) throw new StoreValidationError(`${path}.inputType is invalid.`);
    if (typeof question.required !== "boolean") throw new StoreValidationError(`${path}.required must be a boolean.`);
    const inputType = question.inputType as InputType;
    const select = inputType === "SINGLE_SELECT" || inputType === "MULTI_SELECT";
    const options = question.options;
    if (!Array.isArray(options)
      || (select ? options.length < GUEST_BOOKING_LIMITS.questionOptionsMin || options.length > GUEST_BOOKING_LIMITS.questionOptionsMax : options.length !== 0)) {
      throw new StoreValidationError(`${path}.options must be empty for text and 2-8 for select questions.`);
    }
    const optionIds = new Set<string>();
    return {
      id: question.id,
      prompt: plainText(question.prompt, `${path}.prompt`, 120),
      description: question.description === null || question.description === undefined ? null : plainText(question.description, `${path}.description`, 300),
      inputType,
      required: question.required,
      options: options.map((option: unknown, optionIndex) => {
        const optionPath = `${path}.options.${optionIndex}`;
        if (option === null || typeof option !== "object" || Array.isArray(option)) throw new StoreValidationError(`${optionPath} must be an object.`);
        const { id, label } = option as Record<string, unknown>;
        if (typeof id !== "string" || !PUBLIC_ID.test(id) || optionIds.has(id)) throw new StoreValidationError(`${optionPath}.id must be a unique id.`);
        optionIds.add(id);
        return { id, label: plainText(label, `${optionPath}.label`, 80) };
      }),
    };
  });
}

/** NIHO's computation (packages/api-client/test/contract.test.ts): SHA-256 of the canonical questions JSON. */
export function questionsFingerprint(questions: readonly BookingQuestion[]): string {
  const canonical = questions.map((question) => ({
    id: question.id,
    prompt: question.prompt,
    description: question.description,
    inputType: question.inputType,
    required: question.required,
    options: question.options.map((option) => ({ id: option.id, label: option.label })),
  }));
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

export function validSaleTerms(input: ProductSaleTermsInput): NormalizedProductSaleTermsInput {
  if (input === null || typeof input !== "object") throw new StoreValidationError("terms must be an object.");
  if (Object.hasOwn(input, "privateBooking")) throw new StoreValidationError("privateBooking is no longer supported.");
  let offerPrices: readonly OfferPriceInput[] | undefined;
  if (input.offerPrices !== undefined && input.offerPrices !== null) {
    if (!Array.isArray(input.offerPrices) || input.offerPrices.length > 100) {
      throw new StoreValidationError("offerPrices must contain at most 100 active offers; an empty array clears overrides.");
    }
    const ids = new Set<string>();
    offerPrices = input.offerPrices.map((raw, index) => {
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
        throw new StoreValidationError(`offerPrices.${index} must be an object.`);
      }
      if (typeof raw.offerId !== "string" || !OFFER_ID.test(raw.offerId) || ids.has(raw.offerId)) {
        throw new StoreValidationError(`offerPrices.${index}.offerId must be a unique public offer id.`);
      }
      ids.add(raw.offerId);
      assertMoney(raw.adultPriceYen, `offerPrices.${index}.adultPriceYen`);
      if (raw.adultPriceYen !== 0 && raw.adultPriceYen < GUEST_BOOKING_LIMITS.minimumChargeYen) {
        throw new StoreValidationError(`offerPrices.${index}.adultPriceYen must be 0 or at least ${GUEST_BOOKING_LIMITS.minimumChargeYen}.`);
      }
      return { offerId: raw.offerId, adultPriceYen: raw.adultPriceYen };
    });
  }
  let childPricing: ChildPricing | null = null;
  if (input.childPricing !== null) {
    const child = input.childPricing;
    if (child === undefined || typeof child !== "object") throw new StoreValidationError("childPricing must be an object or null.");
    assertMoney(child.priceYen, "childPricing.priceYen");
    if (child.priceYen !== 0 && child.priceYen < GUEST_BOOKING_LIMITS.minimumChargeYen) {
      throw new StoreValidationError(`childPricing.priceYen must be 0 or at least ${GUEST_BOOKING_LIMITS.minimumChargeYen}.`);
    }
    const minAge = integerIn(child.minAge, "childPricing.minAge", 0, 17);
    const maxAge = integerIn(child.maxAge, "childPricing.maxAge", minAge, 17);
    if (typeof child.adultRequired !== "boolean") throw new StoreValidationError("childPricing.adultRequired must be a boolean.");
    childPricing = { priceYen: child.priceYen, minAge, maxAge, adultRequired: child.adultRequired };
  }
  const minimumParticipants = integerIn(input.minimumParticipants, "minimumParticipants", 1, GUEST_BOOKING_LIMITS.maxPartySize);
  const maxPartySize = integerIn(input.maxPartySize, "maxPartySize", minimumParticipants, GUEST_BOOKING_LIMITS.maxPartySize);
  const minimumChargeableParticipants = integerIn(
    input.minimumChargeableParticipants === undefined ? 1 : input.minimumChargeableParticipants,
    "minimumChargeableParticipants", 1, maxPartySize,
  );
  const minimumAttendance = input.minimumAttendance === undefined || input.minimumAttendance === null
    ? null
    : integerIn(input.minimumAttendance, "minimumAttendance", 1, 2_147_483_647);
  if (typeof input.cancellationPolicy !== "string" || !CANCELLATION_POLICIES.has(input.cancellationPolicy)) {
    throw new StoreValidationError("cancellationPolicy is invalid.");
  }
  const hasCancellationMinutes = Object.hasOwn(input, "cancellationWindowMinutesBeforeStart");
  const hasCancellationRate = Object.hasOwn(input, "cancellationRefundBasisPoints");
  if (hasCancellationMinutes !== hasCancellationRate) {
    throw new StoreValidationError("cancellationWindowMinutesBeforeStart and cancellationRefundBasisPoints must be set together.");
  }
  if (input.cancellationPolicy === "CUSTOM" && (!hasCancellationMinutes || !hasCancellationRate)) {
    throw new StoreValidationError("CUSTOM cancellationPolicy requires an explicit cancellation window and refund rate.");
  }
  const legacyCancellation = input.cancellationPolicy === "FREE_UNTIL_24H"
    ? { minutes: 1_440, basisPoints: 10_000 }
    : input.cancellationPolicy === "FREE_UNTIL_48H"
      ? { minutes: 2_880, basisPoints: 10_000 }
      : { minutes: null, basisPoints: 0 };
  const cancellationWindowMinutesBeforeStart = hasCancellationMinutes
    ? input.cancellationWindowMinutesBeforeStart === null
      ? null
      : integerIn(input.cancellationWindowMinutesBeforeStart, "cancellationWindowMinutesBeforeStart", 0, 2_147_483_647)
    : legacyCancellation.minutes;
  const cancellationRefundBasisPoints = hasCancellationRate
    ? integerIn(input.cancellationRefundBasisPoints, "cancellationRefundBasisPoints", 0, 10_000)
    : legacyCancellation.basisPoints;
  if (cancellationWindowMinutesBeforeStart === null && cancellationRefundBasisPoints !== 0) {
    throw new StoreValidationError("A cancellation refund rate requires a free-cancellation period.");
  }
  if (input.conditionsVersion !== null && (typeof input.conditionsVersion !== "string" || !SHA256_HEX.test(input.conditionsVersion))) {
    throw new StoreValidationError("conditionsVersion must be null or a lowercase SHA-256 hex digest.");
  }
  return {
    ...(offerPrices === undefined ? {} : { offerPrices }),
    childPricing,
    minimumParticipants,
    minimumChargeableParticipants,
    maxPartySize,
    cancellationPolicy: input.cancellationPolicy === "CUSTOM" ? "NONE" : input.cancellationPolicy,
    cancellationWindowMinutesBeforeStart,
    cancellationRefundBasisPoints,
    minimumAttendance,
    bookingQuestions: validQuestions(input.bookingQuestions),
    conditionsVersion: input.conditionsVersion,
  };
}

export function termsFromRow(row: DbRow): ProductSaleTerms {
  const rawOfferPrices = row.offer_prices;
  const configured = row.offer_prices_configured === true;
  if (configured !== (rawOfferPrices !== undefined && rawOfferPrices !== null)) {
    throw new StoreValidationError("Database returned an inconsistent offer price configuration.");
  }
  // Keep a configured-but-empty price set distinguishable from the legacy
  // fallback. If rows were deleted or corrupted, readers will fail closed
  // when matching prices to active schedule rules.
  const offerPrices = configured ? validOfferPriceRows(rawOfferPrices, true) : null;
  return {
    providerId: String(row.provider_id),
    productId: String(row.product_id),
    childPricing: row.child_price_amount === null ? null : {
      priceYen: Number(row.child_price_amount),
      minAge: Number(row.child_min_age),
      maxAge: Number(row.child_max_age),
      adultRequired: row.child_adult_required === true,
    },
    minimumParticipants: Number(row.minimum_participants),
    minimumChargeableParticipants: Number(row.minimum_chargeable_participants),
    maxPartySize: Number(row.max_party_size),
    cancellationPolicy: String(row.cancellation_policy) as GuestCancellationPolicy,
    cancellationWindowMinutesBeforeStart: row.cancellation_window_minutes_before_start === null
      ? null : Number(row.cancellation_window_minutes_before_start),
    cancellationRefundBasisPoints: Number(row.cancellation_refund_basis_points),
    minimumAttendance: row.minimum_attendance === null ? null : Number(row.minimum_attendance),
    bookingQuestions: validQuestions(row.booking_questions),
    bookingQuestionsFingerprint: String(row.booking_questions_fingerprint),
    conditionsVersion: row.conditions_version === null ? null : String(row.conditions_version),
    version: Number(row.version),
    updatedAtUtc: isoValue(row, "updated_at"),
    offerPrices,
  };
}

function validOfferPriceRows(value: unknown, allowEmpty = false): OfferPriceInput[] {
  if (!Array.isArray(value) || value.length < (allowEmpty ? 0 : 1) || value.length > 100) {
    throw new StoreValidationError("Database returned an invalid offer price set.");
  }
  const ids = new Set<string>();
  return value.map((raw, index) => {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new StoreValidationError("Database returned an invalid offer price.");
    const row = raw as Record<string, unknown>;
    const offerId = String(row.offerId);
    const adultPriceYen = typeof row.adultPriceYen === "number" ? row.adultPriceYen : Number(row.adultPriceYen);
    if (!OFFER_ID.test(offerId) || ids.has(offerId) || !Number.isSafeInteger(adultPriceYen)
        || (adultPriceYen !== 0 && adultPriceYen < GUEST_BOOKING_LIMITS.minimumChargeYen) || adultPriceYen > 9_999_999_999) {
      throw new StoreValidationError(`Database returned an invalid offer price at ${index}.`);
    }
    ids.add(offerId);
    return { offerId, adultPriceYen };
  });
}

/** Reads the terms and their optional explicit offer-price set under the same transaction. */
export async function readSaleTerms(
  client: Queryable,
  providerId: string,
  productId: string,
  lock = false,
): Promise<ProductSaleTerms | null> {
  const terms = await client.query<DbRow>(
    `SELECT ${TERMS_COLUMNS} FROM experience_product_sale_terms
      WHERE provider_id=$1 AND product_id=$2${lock ? " FOR SHARE" : ""}`,
    [providerId, productId],
  );
  if (!terms.rows[0]) return null;
  const prices = await client.query<DbRow>(
    `SELECT rule_id AS "offerId",adult_price_amount AS "adultPriceYen"
       FROM experience_offer_prices WHERE provider_id=$1 AND product_id=$2
       ORDER BY rule_id COLLATE "C"${lock ? " FOR SHARE" : ""}`,
    [providerId, productId],
  );
  const configured = terms.rows[0]!.offer_prices_configured === true;
  const offerPrices = prices.rows.length > 0 ? prices.rows : configured ? [] : null;
  return termsFromRow({ ...terms.rows[0], offer_prices: offerPrices });
}

async function activeOfferIdsForWrite(client: PoolClient, providerId: string, productId: string): Promise<string[]> {
  const rows = await client.query<DbRow>(
    `SELECT r.id FROM schedule_rules r
      WHERE r.provider_id=$1 AND r.product_id=$2 AND (
        r.ends_on IS NULL OR r.ends_on >= (clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
        OR EXISTS (SELECT 1 FROM schedule_occurrence_overrides o
                    WHERE o.provider_id=r.provider_id AND o.rule_id=r.id AND o.kind='RESCHEDULE'
                      AND o.local_date >= (clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date)
      ) ORDER BY r.id COLLATE "C" FOR SHARE OF r`,
    [providerId, productId],
  );
  const ids = rows.rows.map((row) => String(row.id));
  if (ids.some((id) => !OFFER_ID.test(id))) throw new StoreConflictError("An active schedule rule cannot be represented as a public offer.");
  return ids;
}

/** Replaces or carries the complete explicit price set under the parent sale-terms CAS. */
export async function writeOfferPrices(
  client: PoolClient,
  providerId: string,
  productId: string,
  prices: readonly OfferPriceInput[] | undefined,
  saleTermsVersion: number,
): Promise<void> {
  if (prices?.length === 0) {
    await client.query("DELETE FROM experience_offer_prices WHERE provider_id=$1 AND product_id=$2", [providerId, productId]);
    const reset = await client.query(
      `UPDATE experience_product_sale_terms SET offer_prices_configured=false
        WHERE provider_id=$1 AND product_id=$2 AND version=$3`,
      [providerId, productId, saleTermsVersion],
    );
    if (reset.rowCount !== 1) throw new StoreConflictError("Sale terms changed while clearing offer prices.");
    return;
  }
  const activeIds = await activeOfferIdsForWrite(client, providerId, productId);
  const existing = await client.query<DbRow>(
    `SELECT rule_id AS "offerId",adult_price_amount AS "adultPriceYen"
       FROM experience_offer_prices WHERE provider_id=$1 AND product_id=$2
      ORDER BY rule_id COLLATE "C" FOR UPDATE`,
    [providerId, productId],
  );
  const existingPrices = existing.rows.length === 0 ? [] : validOfferPriceRows(existing.rows);
  const effective = prices ?? (existingPrices.length === 0 ? undefined : existingPrices);
  if (effective === undefined) return;
  const givenIds = effective.map((price) => price.offerId);
  const givenIdSet = new Set(givenIds);
  const existingIdSet = new Set(existingPrices.map((price) => price.offerId));
  if (givenIdSet.size !== givenIds.length
      || activeIds.some((id) => !givenIdSet.has(id))
      || givenIds.some((id) => !activeIds.includes(id) && !existingIdSet.has(id))) {
    throw new StoreConflictError("offerPrices must name every active offer exactly once; read the schedules again.");
  }
  await client.query("DELETE FROM experience_offer_prices WHERE provider_id=$1 AND product_id=$2", [providerId, productId]);
  for (const price of effective) {
    await client.query(
      `INSERT INTO experience_offer_prices
         (provider_id,product_id,rule_id,adult_price_amount,sale_terms_version)
       VALUES ($1,$2,$3,$4,$5)`,
      [providerId, productId, price.offerId, price.adultPriceYen, saleTermsVersion],
    );
  }
  const configured = await client.query(
    `UPDATE experience_product_sale_terms SET offer_prices_configured=true
      WHERE provider_id=$1 AND product_id=$2 AND version=$3`,
    [providerId, productId, saleTermsVersion],
  );
  if (configured.rowCount !== 1) throw new StoreConflictError("Sale terms changed while saving offer prices.");
}

function termsFromPublicationSnapshot(value: unknown, providerId: string, productId: string): ProductSaleTerms | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const snapshot = value as Record<string, unknown>;
  if (typeof snapshot.bookingQuestionsFingerprint !== "string") return null;
  try {
    const currentSnapshot = { ...snapshot };
    delete currentSnapshot.privateBooking;
    const normalized = validSaleTerms(currentSnapshot as unknown as ProductSaleTermsInput);
    const fingerprint = questionsFingerprint(normalized.bookingQuestions);
    if (fingerprint !== snapshot.bookingQuestionsFingerprint) return null;
    return {
      ...normalized,
      providerId,
      productId,
      bookingQuestionsFingerprint: fingerprint,
      version: 1,
      updatedAtUtc: "1970-01-01T00:00:00.000Z",
      offerPrices: snapshot.offerPrices === undefined || snapshot.offerPrices === null ? null : validOfferPriceRows(snapshot.offerPrices),
    };
  } catch {
    return null;
  }
}

export function saleSettingsFromRow(row: DbRow): ProviderSaleSettings {
  return {
    providerId: String(row.provider_id),
    supportEnabled: row.support_enabled === true,
    platformFeeBasisPoints: Number(row.platform_fee_basis_points) === PLATFORM_FEE_BASIS_POINTS.supportOn
      ? PLATFORM_FEE_BASIS_POINTS.supportOn
      : PLATFORM_FEE_BASIS_POINTS.supportOff,
    supportConsentVersion: typeof row.support_consent_version === "string" ? row.support_consent_version : null,
    supportAgreementRevision: row.support_agreement_revision === null || row.support_agreement_revision === undefined
      ? null
      : Number(row.support_agreement_revision),
    supportConsentedBy: typeof row.support_consented_by === "string" ? row.support_consented_by : null,
    supportConsentedAtUtc: row.support_consented_at === null || row.support_consented_at === undefined
      ? null
      : isoValue(row, "support_consented_at"),
    version: Number(row.version),
    updatedAtUtc: isoValue(row, "updated_at"),
  };
}

/* ---------- what is for sale ---------- */

/** A product that is sold: it always has a seller (a sellerless draft is never sellable, #704). */
type SoldProduct = ProductRecord & {
  readonly seller: ProductSeller;
  /** Public-only identity copied into new booking snapshots. */
  readonly providerDisplayName?: string;
  readonly providerDisplayNameEn?: string;
};

interface Sellable {
  readonly product: SoldProduct;
  readonly terms: ProductSaleTerms;
  readonly settings: {
    readonly supportEnabled: boolean;
    readonly platformFeeBasisPoints: 1000 | 1500 | 2000;
    readonly supportConsentVersion: string;
    readonly supportAgreementRevision: number;
    readonly salesPlan?: ExperienceSalesPlan;
  };
}

function isLegacyDirect10({ product, settings }: Sellable): boolean {
  return product.salesPlanRevision === undefined && settings.platformFeeBasisPoints === 1000;
}

// loadSellable joins publication/readiness tables that share several product column names.
// Keep the aliases consumed by productFromRow while qualifying the joined columns.
const SELLABLE_PRODUCT_COLUMNS = `
  p.provider_id AS provider_id, p.id AS id, p.slug AS slug, p.status AS status,
  p.public_title AS public_title, p.content AS content, p.currency AS currency,
  p.unit_amount AS unit_amount, p.cancellation_terms_ref AS cancellation_terms_ref,
  p.seller_niho_account_ref AS seller_niho_account_ref,
  p.stripe_connect_account_ref AS stripe_connect_account_ref,
  p.seller_display_name AS seller_display_name, p.version AS version,
  p.created_at AS created_at, p.updated_at AS updated_at`;

/**
 * The product travelers may book under this slug: exactly one PUBLISHED product across providers has it
 * (as guide links and guest questions), it has sale terms, its provider has sale settings (no fee is
 * ever assumed), it is sold in JPY at a chargeable price whose fee Stripe accepts, and its ID fits the
 * guest idempotency key. Anything else is not for sale (fail closed).
 */
export async function loadSellable(client: Queryable, slug: string, lock: boolean): Promise<Sellable | null> {
  if (typeof slug !== "string" || slug.length < 1 || slug.length > 160) return null;
  const products = await client.query<DbRow>(
    `SELECT ${SELLABLE_PRODUCT_COLUMNS}, pub.id AS active_publication_id,
            pub.slug AS publication_slug,pub.public_title AS publication_title,pub.content AS publication_content,
            pub.currency AS publication_currency,pub.unit_amount AS publication_unit_amount,
            pub.cancellation_terms_ref AS publication_cancellation_terms_ref,
            pub.seller_niho_account_ref AS publication_seller_niho_account_ref,
            pub.stripe_connect_account_ref AS publication_stripe_connect_account_ref,
            pub.seller_display_name AS publication_seller_display_name,
            pub.sale_terms_snapshot,
            plan.revision AS sales_plan_revision,plan.plan AS sales_plan,plan.charge_mode,
            plan.seller_display_name AS plan_seller_display_name,plan.seller_disclosure_url,
            plan.seller_niho_account_ref AS plan_seller_niho_account_ref,
            plan.stripe_account_ref AS plan_stripe_account_ref,plan.fee_basis_points AS plan_fee_basis_points,
            plan.agreement_version AS plan_agreement_version,plan.payment_due_days,plan.payment_due_policy,
            plan.acceptance_mode,plan.seller_party,plan.payout_delay_days,plan.receiving_agent_name,
            provider_profile.public_display_name AS provider_public_name,
            provider_profile.public_display_name_en AS provider_public_name_en,
            plan_state.phase AS sales_plan_phase
       FROM experience_products p
       LEFT JOIN experience_product_publication_states s ON s.provider_id=p.provider_id AND s.product_id=p.id
       LEFT JOIN experience_product_publications pub ON pub.id=s.booking_publication_id
       LEFT JOIN experience_product_sales_plan_states plan_state
         ON plan_state.provider_id=p.provider_id AND plan_state.product_id=p.id
       LEFT JOIN experience_product_sales_plan_versions plan
         ON plan.provider_id=plan_state.provider_id AND plan.product_id=plan_state.product_id
        AND plan.revision=plan_state.current_revision
       LEFT JOIN experience_provider_public_profiles provider_profile ON provider_profile.provider_id=p.provider_id
      WHERE p.status='PUBLISHED' AND p.seller_niho_account_ref IS NOT NULL
          AND pub.slug=$1 AND s.self_stopped_at IS NULL AND s.operations_suspended_at IS NULL
          AND s.owner_resume_required=false AND (plan_state.phase IS NULL OR plan_state.phase='ACTIVE')
          AND ${providerOpenSql("p.provider_id")}
      ORDER BY p.provider_id,p.id LIMIT 2${lock ? " FOR SHARE OF p" : ""}`,
    [slug],
  );
  if (products.rows.length !== 1) return null;
  const row = products.rows[0]!;
  const current = productFromRow(row);
  // Fail closed: a product with no seller is never sold (#704). The query already excludes it.
  if (current.seller === null) return null;
  const currentProduct: SoldProduct = {
    ...current,
    seller: current.seller,
    ...(typeof row.provider_public_name === "string" && row.provider_public_name.trim() !== ""
      ? { providerDisplayName: row.provider_public_name } : {}),
    ...(typeof row.provider_public_name_en === "string" && row.provider_public_name_en.trim() !== ""
      ? { providerDisplayNameEn: row.provider_public_name_en } : {}),
  };
  const isPublication = row.active_publication_id !== null && row.active_publication_id !== undefined;
  let product: SoldProduct = isPublication ? {
    ...currentProduct,
    slug: String(row.publication_slug),
    publicTitle: String(row.publication_title),
    content: row.publication_content as ProductRecord["content"],
    currency: String(row.publication_currency),
    unitAmount: Number(row.publication_unit_amount),
    cancellationTermsRef: String(row.publication_cancellation_terms_ref),
    seller: {
      sellerNihoAccountRef: String(row.publication_seller_niho_account_ref),
      stripeConnectAccountRef: String(row.publication_stripe_connect_account_ref),
      sellerDisplayName: String(row.publication_seller_display_name),
    },
  } : currentProduct;
  if (row.sales_plan_revision !== null && row.sales_plan_revision !== undefined) {
    product = {
      ...product,
      chargeMode: String(row.charge_mode) as "PLATFORM" | "CONNECT_DIRECT",
      salesPlan: String(row.sales_plan) as ExperienceSalesPlan,
      salesPlanRevision: Number(row.sales_plan_revision),
      seller: {
        sellerDisplayName: String(row.plan_seller_display_name),
        stripeConnectAccountRef: String(row.plan_stripe_account_ref),
        sellerNihoAccountRef: String(row.plan_seller_niho_account_ref),
      },
      sellerDisclosureUrl: String(row.seller_disclosure_url),
      salesAgreementVersion: String(row.plan_agreement_version),
      paymentDueDays: row.payment_due_days === null ? null : Number(row.payment_due_days),
      ...(row.payment_due_policy === "NEXT_MONTH_END" ? { paymentDuePolicy: row.payment_due_policy } : {}),
      acceptanceMode: row.acceptance_mode === "APPROVAL" ? "APPROVAL" : "INSTANT",
      feeBasisPoints: Number(row.plan_fee_basis_points) as 1000 | 1500 | 2000,
      sellerParty: row.seller_party === "PROVIDER" ? "PROVIDER" : "NIHO",
      ...(row.payout_delay_days === null || row.payout_delay_days === undefined ? {} : { payoutDelayDays: Number(row.payout_delay_days) }),
      ...(row.receiving_agent_name === null || row.receiving_agent_name === undefined ? {} : { receivingAgentName: String(row.receiving_agent_name) }),
    };
    // A PLATFORM plan that is neither NIHO's own sale nor agent sales is never sold (sales-kind.ts).
    const kind = product.chargeMode === "PLATFORM" ? salesKindOf(product) : "DIRECT";
    if (kind === null) return null;
    if (kind === "AGENT_15") {
      // 代理受領 (#725): sold only while the OWNER's consent counts for this revision's seller and the host's public seller
      // disclosure is the name this revision names. Either one lapsing closes new bookings.
      if (product.payoutDelayDays === undefined || product.receivingAgentName === undefined) return null;
      if (await countingAgentConsent(client, product.providerId, product.seller.sellerNihoAccountRef, lock) === null) return null;
      if (await nativeDisclosureName(client, product.providerId, lock) !== product.seller.sellerDisplayName) return null;
    }
  }
  if (!sellableProduct(product)) return null;
  const terms = isPublication
    ? termsFromPublicationSnapshot(row.sale_terms_snapshot, product.providerId, product.id)
    : await readSaleTerms(client, product.providerId, product.id, lock);
  if (terms === null) return null;
  if (!salePriceSetMatchesProduct(product.unitAmount, terms)) return null;
  if (product.salesPlanRevision !== undefined) {
    const basisPoints = product.feeBasisPoints!;
    const settings: Sellable["settings"] = {
      supportEnabled: product.salesPlan === "SUPPORTED_15" || product.salesPlan === "NIHO_SUPPORT_15",
      platformFeeBasisPoints: basisPoints,
      supportConsentVersion: product.salesAgreementVersion!,
      supportAgreementRevision: product.salesPlanRevision,
      ...(product.salesPlan ? { salesPlan: product.salesPlan } : {}),
    } as const;
    const sellable = { product, terms, settings };
    const adultPrices = terms.offerPrices?.map((price) => price.adultPriceYen) ?? [product.unitAmount];
    return adultPrices.every((price) => chargeableFee(price, terms.childPricing, basisPoints)) ? sellable : null;
  }
  const settings = await client.query<DbRow>(
    `SELECT ${SALE_SETTINGS_COLUMNS} FROM provider_sale_settings WHERE provider_id=$1${lock ? " FOR SHARE" : ""}`,
    [product.providerId],
  );
  if (settings.rows[0] === undefined) return null;
  const saleSettings = saleSettingsFromRow(settings.rows[0]);
  // Old rows are deliberately not completed from current policy. The OWNER must explicitly accept the
  // current support agreement before new bookings can be taken.
  if (saleSettings.supportConsentVersion !== EXPERIENCE_SUPPORT_CONSENT_VERSION || saleSettings.supportAgreementRevision === null) return null;
  const sellable = { product, terms, settings: {
    supportEnabled: saleSettings.supportEnabled, platformFeeBasisPoints: saleSettings.platformFeeBasisPoints,
    supportConsentVersion: saleSettings.supportConsentVersion, supportAgreementRevision: saleSettings.supportAgreementRevision,
  } };
  const adultPrices = terms.offerPrices?.map((price) => price.adultPriceYen) ?? [product.unitAmount];
  return salePriceSetMatchesProduct(product.unitAmount, terms)
    && adultPrices.every((price) => chargeableFee(price, sellable.terms.childPricing, sellable.settings.platformFeeBasisPoints))
    ? sellable : null;
}

/** A JPY price Stripe can charge, and an ID that fits the guest idempotency key (loadSellable, sellableSlugs). */
/**
 * Whether a platform-charge sale is closed by its flag (#725): NIHO's own sale by `managedSalesEnabled` (closed only by an explicit
 * false, as before), the host's agent sale by `agentSalesEnabled` (closed unless it is true). The two flags are independent.
 */
export function platformSaleClosed(
  seller: Parameters<typeof salesKindOf>[0] & object,
  input: Pick<StartGuestBookingInput, "managedSalesEnabled" | "agentSalesEnabled" | "nihoSupportSalesEnabled">,
  /** The rate the sale is made at (a Direct sale has no plan revision to say it). */
  feeBasisPoints?: number | null,
): boolean {
  const kind = seller.chargeMode === "PLATFORM" ? salesKindOf(seller) : "DIRECT";
  // NIHOサポート 15% (#507): its own gate, and while the gate is on the plans it replaces take no new booking: the 20% sale, 代理受領 and any
  // Direct 15%. An independent 10% sale (Direct at 10%) and an old Direct 10% are not touched.
  if (kind === "NIHO_SUPPORT_15") return input.nihoSupportSalesEnabled !== true;
  if (input.nihoSupportSalesEnabled === true && (kind === "MANAGED_20" || kind === "AGENT_15"
    || (kind === "DIRECT" && (feeBasisPoints ?? seller.feeBasisPoints) === 1500))) return true;
  if (seller.chargeMode !== "PLATFORM") return false;
  return kind === "AGENT_15" ? input.agentSalesEnabled !== true : input.managedSalesEnabled === false;
}

export function sellableProduct(product: Pick<ProductRecord, "id" | "currency" | "unitAmount">): boolean {
  return product.currency === "JPY" && (product.unitAmount === 0 || product.unitAmount >= GUEST_BOOKING_LIMITS.minimumChargeYen)
    && product.id.length <= MAX_SELLABLE_PRODUCT_ID_LENGTH;
}

/** Free products are all-zero: a paid adult product cannot mix in a zero-priced offer (or vice versa). */
export function salePriceSetMatchesProduct(unitAmount: number, terms: {
  readonly offerPrices?: readonly OfferPriceInput[] | null;
  readonly childPricing: ChildPricing | null;
}): boolean {
  const adultPrices = terms.offerPrices?.map((price) => price.adultPriceYen) ?? [unitAmount];
  if (unitAmount === 0) return adultPrices.every((price) => price === 0) && (terms.childPricing === null || terms.childPricing.priceYen === 0);
  return unitAmount >= GUEST_BOOKING_LIMITS.minimumChargeYen
    && adultPrices.every((price) => price >= GUEST_BOOKING_LIMITS.minimumChargeYen)
    && (terms.childPricing === null || terms.childPricing.adultRequired || terms.childPricing.priceYen >= GUEST_BOOKING_LIMITS.minimumChargeYen);
}

/**
 * NIHO's fee on the smallest total a party may pay (one adult, or one child where children may come alone)
 * is one that Stripe accepts.
 */
export function chargeableFee(unitAmount: number, child: ChildPricing | null, basisPoints: number): boolean {
  if (unitAmount === 0) return child === null || child.priceYen === 0;
  const smallest = child !== null && !child.adultRequired ? Math.min(unitAmount, child.priceYen) : unitAmount;
  return chargeablePlatformFee(smallest, basisPoints);
}

/** Children pay their configured amount; if the resulting total is below the configured floor, missing units use the adult price. */
export function guestTotalYen(
  adultPriceYen: number,
  childPricing: ChildPricing | null,
  adultCount: number,
  childCount: number,
  minimumChargeableParticipants: number,
): number {
  const ordinaryTotal = adultPriceYen * adultCount + (childPricing?.priceYen ?? 0) * childCount;
  const minimumTotal = adultPriceYen * minimumChargeableParticipants;
  const total = Math.max(ordinaryTotal, minimumTotal);
  if (!Number.isSafeInteger(total)) throw new StoreValidationError("booking total exceeds the safe integer range.");
  return total;
}

export async function databaseNow(client: Queryable): Promise<string> {
  const result = await client.query<DbRow>("SELECT clock_timestamp() AS now");
  return isoValue(result.rows[0]!, "now");
}

export function tokyoDate(utc: string): string {
  return new Date(Date.parse(utc) + 9 * 60 * 60 * 1_000).toISOString().slice(0, 10);
}

/** A public offer is a schedule rule that has not ended and whose ID is a valid public offer ID. */
export async function activeRules(client: Queryable, providerId: string, productId: string, today: string): Promise<StoredScheduleRule[]> {
  const result = await client.query<DbRow>(
    `SELECT ${RULE_COLUMNS} FROM schedule_rules
      WHERE provider_id=$1 AND product_id=$2 AND (
        ends_on IS NULL OR ends_on >= $3::date
        -- An ended rule still sells an occurrence the host moved to today or later.
        OR EXISTS (SELECT 1 FROM schedule_occurrence_overrides o
                    WHERE o.provider_id=schedule_rules.provider_id AND o.rule_id=schedule_rules.id
                      AND o.kind='RESCHEDULE' AND o.local_date >= $3::date))
      ORDER BY local_start_time, id COLLATE "C"`,
    [providerId, productId, today],
  );
  return result.rows.map(scheduleRuleFromRow).filter((stored) => OFFER_ID.test(stored.rule.id));
}

function weekdaysOf(rule: ScheduleRule): number[] {
  switch (rule.recurrence.kind) {
    case "DAILY":
      return [0, 1, 2, 3, 4, 5, 6];
    case "WEEKLY":
      return [WEEKDAY_NUMBER[weekdayOf(rule.startsOn)]];
    case "WEEKENDS":
      return [0, 6];
    case "SELECTED_WEEKDAYS":
      return [...new Set(rule.recurrence.weekdays.map((weekday) => WEEKDAY_NUMBER[weekday]))].sort((a, b) => a - b);
  }
}

/** The public offer name is at most 80 characters (PublicExperienceOffer.name). */
function offerName(title: string): string {
  const characters = [...title];
  return characters.length <= 80 ? title : `${characters.slice(0, 79).join("")}…`;
}

export function cancellationPolicyCode(terms: ProductSaleTerms): ProductSaleCancellationPolicy {
  if (terms.cancellationWindowMinutesBeforeStart === null && terms.cancellationRefundBasisPoints === 0) return "NONE";
  if (terms.cancellationWindowMinutesBeforeStart === 1_440 && terms.cancellationRefundBasisPoints === 10_000) return "FREE_UNTIL_24H";
  if (terms.cancellationWindowMinutesBeforeStart === 2_880 && terms.cancellationRefundBasisPoints === 10_000) return "FREE_UNTIL_48H";
  return "CUSTOM";
}

function offerFor(sellable: Sellable, stored: StoredScheduleRule): PublicBookingOffer {
  const { product, terms } = sellable;
  const rule = stored.rule;
  const adultPriceYen = adultPriceFor(terms, product, rule.id);
  if (adultPriceYen === null) throw new StoreConflictError("An active offer has no price in the current sale terms.");
  return {
    id: rule.id,
    name: offerName(product.publicTitle),
    shortDescription: null,
    pricing: { currency: "JPY", taxIncluded: true, adultPriceYen, child: terms.childPricing },
    capacity: rule.capacity,
    maxPartySize: terms.maxPartySize,
    minimumParticipants: terms.minimumParticipants,
    minimumChargeableParticipants: terms.minimumChargeableParticipants,
    durationMinutes: rule.durationMinutes,
    startTime: rule.localStartTime,
    weekdays: weekdaysOf(rule),
    cancellationPolicy: {
      code: cancellationPolicyCode(terms),
      freeCancellationHoursBefore: cancellationPolicyCode(terms) === "FREE_UNTIL_24H" ? 24
        : cancellationPolicyCode(terms) === "FREE_UNTIL_48H" ? 48 : null,
    },
    cancellationTerms: {
      cancellationWindowMinutesBeforeStart: terms.cancellationWindowMinutesBeforeStart,
      refundBasisPoints: terms.cancellationRefundBasisPoints,
    },
    acceptanceMode: product.acceptanceMode === "APPROVAL" ? "APPROVAL" : "INSTANT",
    bookingQuestions: terms.bookingQuestions,
    bookingQuestionsFingerprint: terms.bookingQuestionsFingerprint,
  };
}

export async function offerPricesMatchActiveRules(
  client: Queryable,
  terms: ProductSaleTerms,
  providerId: string,
  productId: string,
  today: string,
): Promise<boolean> {
  if (terms.offerPrices === null) return true;
  const result = await client.query<DbRow>(
    `SELECT r.id FROM schedule_rules r WHERE r.provider_id=$1 AND r.product_id=$2 AND (
       r.ends_on IS NULL OR r.ends_on >= $3::date
       OR EXISTS (SELECT 1 FROM schedule_occurrence_overrides o
         WHERE o.provider_id=r.provider_id AND o.rule_id=r.id AND o.kind='RESCHEDULE' AND o.local_date >= $3::date)
     ) ORDER BY r.id COLLATE "C"`,
    [providerId, productId, today],
  );
  const ruleIds = result.rows.map((row) => String(row.id));
  if (ruleIds.length === 0 || ruleIds.some((id) => !OFFER_ID.test(id))) return false;
  const pricedIds = new Set(terms.offerPrices.map((price) => price.offerId));
  // A rule can expire after its price was saved or published. Keep its immutable
  // price snapshot, but require a price only for each rule that is active today.
  return ruleIds.every((id) => pricedIds.has(id));
}

function adultPriceFor(terms: ProductSaleTerms, product: ProductRecord, offerId: string): number | null {
  if (terms.offerPrices === null) return product.unitAmount;
  return terms.offerPrices.find((price) => price.offerId === offerId)?.adultPriceYen ?? null;
}

/** The same expansion as the host calendar: every stored override (moves, legacy CLOSE) and sales state. */
export async function expandRules(
  client: Queryable,
  providerId: string,
  rules: readonly StoredScheduleRule[],
  fromDate: string,
  toDate: string,
): Promise<{ readonly ruleId: string; readonly occurrence: Occurrence }[]> {
  if (rules.length === 0) return [];
  const ruleIds = rules.map((stored) => stored.rule.id);
  const overrides = await client.query<DbRow>(
    `SELECT rule_id, ${OVERRIDE_COLUMNS} FROM schedule_occurrence_overrides WHERE provider_id=$1 AND rule_id=ANY($2::text[])`,
    [providerId, ruleIds],
  );
  const salesStates = await client.query<DbRow>(
    `SELECT rule_id, ${SALES_STATE_COLUMNS} FROM schedule_occurrence_sales_states WHERE provider_id=$1 AND rule_id=ANY($2::text[])`,
    [providerId, ruleIds],
  );
  const overridesByRule = new Map<string, OccurrenceOverride[]>();
  for (const row of overrides.rows) {
    const ruleId = String(row.rule_id);
    overridesByRule.set(ruleId, [...(overridesByRule.get(ruleId) ?? []), overrideFromRow(row).override]);
  }
  const salesStatesByRule = new Map<string, OccurrenceSalesState[]>();
  for (const row of salesStates.rows) {
    const ruleId = String(row.rule_id);
    salesStatesByRule.set(ruleId, [...(salesStatesByRule.get(ruleId) ?? []), salesStateFromRow(row).state]);
  }
  return rules.flatMap((stored) => expandOccurrences({
    rule: stored.rule,
    overrides: overridesByRule.get(stored.rule.id) ?? [],
    salesStates: salesStatesByRule.get(stored.rule.id) ?? [],
    fromDate,
    toDate,
  }).map((occurrence) => ({ ruleId: stored.rule.id, occurrence })));
}

/** The three public reasons. Seats first: a full occurrence reads FULL whatever else holds it. */
function publicReason(reason: AvailabilityReason): PublicOccurrenceReason | null {
  switch (reason) {
    case "AVAILABLE":
      return null;
    case "BOOKING_CUTOFF_REACHED":
      return "CUTOFF";
    case "INSUFFICIENT_CAPACITY":
    case "GROUP_RESERVED":
      return "FULL";
    default:
      return "UNAVAILABLE";
  }
}

/**
 * Why a hold was refused, as NIHO's checkout says it. The host's own stop or a conflict on this
 * occurrence is OCCURRENCE_INVALID (choose another); a stale sync, an inactive resource or an
 * unresolved external reservation stops the whole experience for now: UNAVAILABLE.
 */
function checkoutErrorFor(error: BookingUnavailableError): GuestCheckoutError {
  switch (error.reason as AvailabilityReason) {
    case "BOOKING_CUTOFF_REACHED":
      return new GuestCheckoutError("OCCURRENCE_INVALID", { occurrenceReason: "CUTOFF" });
    case "INSUFFICIENT_CAPACITY":
      return new GuestCheckoutError("FULL", { seatsLeft: error.availableSeats });
    case "GROUP_RESERVED":
      return new GuestCheckoutError("FULL", { seatsLeft: 0 });
    case "MANUALLY_CLOSED":
    case "RESOURCE_BUSY":
    case "RESOURCE_GOOGLE_BUSY":
    case "GOOGLE_BUSY":
      return new GuestCheckoutError("OCCURRENCE_INVALID", { occurrenceReason: "UNAVAILABLE" });
    default:
      return new GuestCheckoutError("UNAVAILABLE");
  }
}

/* ---------- the guest's request ---------- */

interface ValidAnswer {
  readonly questionId: string;
  readonly text?: string;
  readonly optionIds?: readonly string[];
}

interface ValidRequest {
  readonly slug: string;
  readonly offerId: string;
  readonly occurrenceDate: string;
  readonly adultCount: number;
  readonly childCount: number;
  readonly expectedTotalYen: number;
  readonly bookingQuestionsFingerprint: string;
  readonly salesPlanRevision: number | null;
  readonly answers: readonly ValidAnswer[];
  readonly termsConsentVersion: string;
  readonly currentConsentVersion: string;
  readonly conditionsConsentVersion: string | null;
  readonly guestName: string;
  readonly guestEmail: string;
  readonly guestPhone: string | null;
  readonly guestLanguage: "EN" | "JA";
  readonly note: string | null;
  readonly utm: Readonly<Record<string, string>>;
  readonly clientRequestKey: string;
  readonly checkoutIpDigest: string | null;
  readonly holdSeconds: number;
  readonly salesChannel: GuestBookingSalesChannel;
  readonly embedOrigin: string | null;
  /** SHA-256 of everything the guest sent, for REQUEST_MISMATCH. */
  readonly fingerprint: string;
}

function invalid(field: string): GuestCheckoutError {
  return new GuestCheckoutError("INPUT_INVALID", { field });
}

function count(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > GUEST_BOOKING_LIMITS.maxPartySize) throw invalid(field);
  return value;
}

/** As normalizeGuestPhone/isValidGuestPhone in packages/api-client/src/journey.ts (NIHO's rule). */
function guestPhone(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw invalid("guestPhone");
  const text = value.trim().replace(/\s+/g, " ");
  const digits = text.replace(/[^0-9]/g, "").length;
  if (text.length === 0 || text.length > GUEST_BOOKING_LIMITS.phoneMaxLength || !PHONE.test(text)
    || digits < GUEST_BOOKING_LIMITS.phoneMinDigits || digits > GUEST_BOOKING_LIMITS.phoneMaxDigits) throw invalid("guestPhone");
  return text;
}

function answerShapes(value: unknown): ValidAnswer[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > GUEST_BOOKING_LIMITS.bookingQuestions) {
    throw new GuestCheckoutError("ANSWERS_INVALID", { field: "answers" });
  }
  return value.map((raw: unknown): ValidAnswer => {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new GuestCheckoutError("ANSWERS_INVALID", { field: "questionId" });
    const answer = raw as Record<string, unknown>;
    if (typeof answer.questionId !== "string" || !PUBLIC_ID.test(answer.questionId)) {
      throw new GuestCheckoutError("ANSWERS_INVALID", { field: "questionId" });
    }
    const questionId = answer.questionId;
    const hasText = answer.text !== undefined;
    const hasOptions = answer.optionIds !== undefined;
    if (hasText && hasOptions) throw new GuestCheckoutError("ANSWERS_INVALID", { questionId, field: "answer" });
    if (hasText) {
      if (typeof answer.text !== "string" || CONTROL.test(answer.text) || answer.text.length > GUEST_BOOKING_LIMITS.longTextAnswerMaxLength) {
        throw new GuestCheckoutError("ANSWERS_INVALID", { questionId, field: "text" });
      }
      return { questionId, text: answer.text.trim() };
    }
    if (hasOptions) {
      const optionIds = answer.optionIds;
      if (!Array.isArray(optionIds) || optionIds.length > GUEST_BOOKING_LIMITS.questionOptionsMax
        || !optionIds.every((id: unknown) => typeof id === "string" && PUBLIC_ID.test(id))) {
        throw new GuestCheckoutError("ANSWERS_INVALID", { questionId, field: "optionIds" });
      }
      return { questionId, optionIds: [...(optionIds as string[])] };
    }
    return { questionId };
  });
}

/**
 * Checks everything that needs no database, in the order NIHO's checkout does. A guest's field answers
 * INPUT_INVALID with that field's name in the public request; the web layer's own values
 * (currentConsentVersion, holdSeconds) answer StoreValidationError.
 */
function validRequest(input: StartGuestBookingInput, defaultHoldSeconds: number): ValidRequest {
  if (input === null || typeof input !== "object") throw new StoreValidationError("request must be an object.");
  if (typeof input.currentConsentVersion !== "string" || input.currentConsentVersion.length < 1 || input.currentConsentVersion.length > 100) {
    throw new StoreValidationError("currentConsentVersion must contain 1-100 characters.");
  }
  const holdSeconds = input.holdSeconds ?? defaultHoldSeconds;
  if (!Number.isInteger(holdSeconds) || holdSeconds < 60 || holdSeconds > 3_600) throw new StoreValidationError("holdSeconds must be between 60 and 3600.");

  if (input.conditionsConsentVersion !== undefined && input.conditionsConsentVersion !== null
    && (typeof input.conditionsConsentVersion !== "string" || input.conditionsConsentVersion.length < 1 || input.conditionsConsentVersion.length > 100)) {
    throw invalid("conditionsConsent");
  }
  const phone = guestPhone(input.guestPhone);
  if (typeof input.clientRequestKey !== "string" || !REQUEST_KEY.test(input.clientRequestKey)) throw invalid("clientRequestKey");
  if (input.checkoutIpDigest !== undefined && (typeof input.checkoutIpDigest !== "string" || !/^[0-9a-f]{64}$/.test(input.checkoutIpDigest))) {
    throw new StoreValidationError("checkoutIpDigest must be a lowercase SHA-256 digest.");
  }
  // A name is one line: runs of spaces and line breaks become one space.
  const name = typeof input.guestName === "string" ? input.guestName.replace(/\s+/g, " ").trim() : "";
  if (name.length < 1 || name.length > GUEST_BOOKING_LIMITS.guestNameMaxLength || ANY_CONTROL.test(name)) throw invalid("guestName");
  const email = typeof input.guestEmail === "string" ? input.guestEmail.trim() : "";
  if (email.length < 3 || email.length > GUEST_BOOKING_LIMITS.guestEmailMaxLength || !EMAIL.test(email) || ANY_CONTROL.test(email)) throw invalid("guestEmail");
  let note: string | null = null;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== "string" || input.note.length > GUEST_BOOKING_LIMITS.noteMaxLength || CONTROL.test(input.note)) throw invalid("note");
    note = input.note.trim() === "" ? null : input.note.trim();
  }
  const utm: Record<string, string> = {};
  if (input.utm !== undefined && (input.utm === null || typeof input.utm !== "object")) throw invalid("utmSource");
  for (const key of UTM_KEYS) {
    const value = input.utm?.[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || !UTM_VALUE.test(value)) throw invalid(key);
    utm[key] = value;
  }
  const adultCount = count(input.adultCount, "adultCount");
  const childCount = count(input.childCount, "childCount");
  if (typeof input.offerId !== "string" || !OFFER_ID.test(input.offerId)) throw invalid("offerId");
  if (typeof input.occurrenceDate !== "string" || !LOCAL_DATE.test(input.occurrenceDate)) throw invalid("occurrenceDate");
  try {
    assertLocalDate(input.occurrenceDate, "occurrenceDate");
  } catch {
    throw invalid("occurrenceDate");
  }
  if (typeof input.expectedTotalYen !== "number" || !Number.isSafeInteger(input.expectedTotalYen) || input.expectedTotalYen < 0) {
    throw invalid("expectedTotalYen");
  }
  if (typeof input.bookingQuestionsFingerprint !== "string" || input.bookingQuestionsFingerprint.length < 1 || input.bookingQuestionsFingerprint.length > 128) {
    throw invalid("bookingQuestionsFingerprint");
  }
  if (input.salesPlanRevision !== undefined && (!Number.isSafeInteger(input.salesPlanRevision) || input.salesPlanRevision < 1)) {
    throw invalid("salesPlanRevision");
  }
  if (typeof input.termsConsentVersion !== "string" || input.termsConsentVersion.length < 1 || input.termsConsentVersion.length > 100) {
    throw invalid("consent.agreedVersion");
  }
  if (input.guestLanguage !== "EN" && input.guestLanguage !== "JA") throw invalid("guestLanguage");
  const answers = answerShapes(input.answers);
  const salesChannel = input.salesChannel ?? "SITE";
  if (salesChannel !== "SITE" && salesChannel !== "EMBED") throw invalid("salesChannel");
  let embedOrigin: string | null = null;
  if (input.embedOrigin !== undefined && input.embedOrigin !== null) {
    if (salesChannel !== "EMBED" || typeof input.embedOrigin !== "string"
      || input.embedOrigin.length < 9 || input.embedOrigin.length > 255 || !EMBED_ORIGIN.test(input.embedOrigin)) {
      throw invalid("embedOrigin");
    }
    embedOrigin = input.embedOrigin;
  }

  const request = {
    offerId: input.offerId,
    occurrenceDate: input.occurrenceDate,
    adultCount,
    childCount,
    expectedTotalYen: input.expectedTotalYen,
    bookingQuestionsFingerprint: input.bookingQuestionsFingerprint,
    salesPlanRevision: input.salesPlanRevision ?? null,
    answers,
    termsConsentVersion: input.termsConsentVersion,
    conditionsConsentVersion: input.conditionsConsentVersion ?? null,
    guestName: name,
    guestEmail: email,
    guestPhone: phone,
    guestLanguage: input.guestLanguage,
    note,
    utm,
  };
  const fingerprint = createHash("sha256").update(JSON.stringify([
    request.offerId, request.occurrenceDate, request.adultCount, request.childCount, request.expectedTotalYen,
    request.bookingQuestionsFingerprint, ...(request.salesPlanRevision === null ? [] : [request.salesPlanRevision]),
    request.answers, request.termsConsentVersion, request.conditionsConsentVersion,
    request.guestName, request.guestEmail, request.guestPhone, request.guestLanguage, request.note,
    UTM_KEYS.map((key) => utm[key] ?? null),
    // SITE adds nothing, so its fingerprint is what it was before the sales channel existed.
    ...(salesChannel === "EMBED" ? ["EMBED", embedOrigin] : []),
  ]), "utf8").digest("hex");
  return {
    ...request, slug: input.slug, currentConsentVersion: input.currentConsentVersion, clientRequestKey: input.clientRequestKey,
    checkoutIpDigest: input.checkoutIpDigest ?? null, holdSeconds, salesChannel, embedOrigin, fingerprint,
  };
}

/** Answers against the offer's questions. Returns what is kept: answered questions only. */
function checkedAnswers(questions: readonly BookingQuestion[], answers: readonly ValidAnswer[]): ValidAnswer[] {
  const byId = new Map(questions.map((question) => [question.id, question]));
  const seen = new Set<string>();
  const kept: ValidAnswer[] = [];
  for (const answer of answers) {
    const question = byId.get(answer.questionId);
    if (question === undefined || seen.has(answer.questionId)) throw new GuestCheckoutError("ANSWERS_INVALID", { questionId: answer.questionId, field: "questionId" });
    seen.add(answer.questionId);
    if (question.inputType === "SHORT_TEXT" || question.inputType === "LONG_TEXT") {
      if (answer.optionIds !== undefined) throw new GuestCheckoutError("ANSWERS_INVALID", { questionId: question.id, field: "optionIds" });
      const max = question.inputType === "SHORT_TEXT" ? GUEST_BOOKING_LIMITS.shortTextAnswerMaxLength : GUEST_BOOKING_LIMITS.longTextAnswerMaxLength;
      if (answer.text !== undefined && answer.text.length > max) throw new GuestCheckoutError("ANSWERS_INVALID", { questionId: question.id, field: "text" });
      if (answer.text !== undefined && answer.text.length > 0) kept.push({ questionId: question.id, text: answer.text });
      continue;
    }
    if (answer.text !== undefined) throw new GuestCheckoutError("ANSWERS_INVALID", { questionId: question.id, field: "text" });
    if (answer.optionIds === undefined) continue;
    const optionIds = answer.optionIds;
    const known = new Set(question.options.map((option) => option.id));
    const exactly = question.inputType === "SINGLE_SELECT" ? 1 : optionIds.length;
    if (optionIds.length !== exactly || new Set(optionIds).size !== optionIds.length || !optionIds.every((id) => known.has(id))) {
      throw new GuestCheckoutError("ANSWERS_INVALID", { questionId: question.id, field: "optionIds" });
    }
    if (optionIds.length > 0) kept.push({ questionId: question.id, optionIds: [...optionIds] });
  }
  // As NIHO: a required question left unanswered means the form the guest saw is not the current one.
  for (const question of questions) {
    if (question.required && !kept.some((answer) => answer.questionId === question.id)) {
      throw new GuestCheckoutError("QUESTIONS_CHANGED", { questionId: question.id });
    }
  }
  return kept;
}

function startResult(
  booking: BookingRecord, productTitle: string, guestEmail: string | null, checkoutSessionRef: string | null, embedOrigin: string | null,
): GuestBookingStart {
  return {
    publicBookingId: booking.publicBookingId,
    status: booking.status,
    holdExpiresAt: booking.holdExpiresAtUtc,
    totalAmount: booking.pricingSnapshot.totalAmount,
    currency: booking.pricingSnapshot.currency,
    stripeConnectAccountRef: booking.sellerSnapshot.stripeConnectAccountRef,
    sellerDisplayName: booking.sellerSnapshot.displayName,
    productTitle,
    guestEmail,
    checkoutSessionRef,
    embedOrigin,
    booking,
  };
}

interface CheckoutIpWindowLock {
  readonly digest: string;
  readonly startUtc: Date;
  readonly retryAfterSeconds: number;
}

/** Locks one shared ten-minute IP bucket. Identity is an HMAC digest supplied by the trusted HTTP edge. */
async function lockCheckoutIpWindow(client: PoolClient, digest: string, nowUtc: string): Promise<CheckoutIpWindowLock | null> {
  const now = new Date(nowUtc);
  const windowMs = GUEST_BOOKING_LIMITS.checkoutIpWindowSeconds * 1_000;
  const startUtc = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  // Retain only enough old buckets to cover retries around a window boundary. Cleanup is bounded and safe
  // across replicas; rate enforcement itself is serialized on the current bucket row below.
  await client.query(
    `WITH expired AS (
       SELECT ip_digest, window_started_at FROM booking_checkout_ip_buckets
        WHERE window_started_at < $1::timestamptz - interval '20 minutes'
        ORDER BY window_started_at LIMIT 200 FOR UPDATE SKIP LOCKED
     )
     DELETE FROM booking_checkout_ip_buckets b USING expired e
      WHERE b.ip_digest=e.ip_digest AND b.window_started_at=e.window_started_at`,
    [nowUtc],
  );
  await client.query(
    `INSERT INTO booking_checkout_ip_buckets (ip_digest,window_started_at,attempt_count)
     VALUES ($1,$2,0) ON CONFLICT (ip_digest,window_started_at) DO NOTHING`,
    [digest, startUtc.toISOString()],
  );
  const locked = await client.query<{ attempt_count: number | string }>(
    `SELECT attempt_count FROM booking_checkout_ip_buckets
      WHERE ip_digest=$1 AND window_started_at=$2::timestamptz FOR UPDATE`,
    [digest, startUtc.toISOString()],
  );
  if (!locked.rows[0]) throw new StoreConflictError("The checkout IP limit bucket could not be locked.");
  const attemptCount = Number(locked.rows[0].attempt_count);
  if (!Number.isSafeInteger(attemptCount) || attemptCount < 0 || attemptCount > GUEST_BOOKING_LIMITS.checkoutIpAttemptsPerWindow) {
    throw new StoreConflictError("The checkout IP limit bucket is invalid.");
  }
  if (attemptCount >= GUEST_BOOKING_LIMITS.checkoutIpAttemptsPerWindow) {
    return {
      digest,
      startUtc,
      retryAfterSeconds: Math.max(1, Math.ceil((startUtc.getTime() + windowMs - now.getTime()) / 1_000)),
    };
  }
  return { digest, startUtc, retryAfterSeconds: 0 };
}

async function countCheckoutIpAttempt(client: PoolClient, lock: CheckoutIpWindowLock): Promise<void> {
  const changed = await client.query(
    `UPDATE booking_checkout_ip_buckets SET attempt_count=attempt_count+1
      WHERE ip_digest=$1 AND window_started_at=$2::timestamptz
        AND attempt_count < $3`,
    [lock.digest, lock.startUtc.toISOString(), GUEST_BOOKING_LIMITS.checkoutIpAttemptsPerWindow],
  );
  if (changed.rowCount !== 1) throw new StoreConflictError("The checkout IP limit bucket changed unexpectedly.");
}

/**
 * 旅行者の予約 (#285; migrations 0023 and 0025). The traveler's booking flow on this site, backed by the same
 * occurrence expansion, stored-inventory evaluation and hold transaction as the host calendar and
 * ExperienceStore.createBookingHold. The public methods take a slug or a booking ID and no identity;
 * the web layer establishes nothing else. Results map 1:1 onto NIHO's public contract (offers,
 * availability, checkout errors). Names, addresses, phones, notes and answers stay in booking_guests:
 * never in outbox payloads, logs or error messages. The host's methods take a HostActor; what 予約 reads
 * (host-guest-bookings.ts) carries the guest's name, phone, note and answers to their OWNER, never the address.
 */
export class GuestBookingRepository {
  readonly #pool: Pool;
  readonly #defaultHoldSeconds: number;
  /** 担当を募る (#535): a NIHO-managed approval request tells the people who can take its occurrence. Off unless the flag is on. */
  readonly #assignmentNotifications: boolean;

  constructor(pool: Pool, options: { readonly defaultHoldSeconds?: number; readonly assignmentNotifications?: boolean } = {}) {
    this.#pool = pool;
    this.#assignmentNotifications = options.assignmentNotifications === true;
    this.#defaultHoldSeconds = options.defaultHoldSeconds ?? GUEST_BOOKING_LIMITS.defaultHoldSeconds;
    if (!Number.isInteger(this.#defaultHoldSeconds) || this.#defaultHoldSeconds < 60 || this.#defaultHoldSeconds > 3_600) {
      throw new StoreValidationError("defaultHoldSeconds must be between 60 and 3600.");
    }
  }

  /* ---------- the host (OWNER/EDITOR) ---------- */

  /**
   * Writes a product's sale terms: without them a product is not sold here. Without expectedVersion the
   * terms must not exist yet; with it they must be at that version. The editor (#89) wires this later.
   */
  async setSaleTerms(actor: HostActor, productId: string, rawTerms: ProductSaleTermsInput, expectedVersion?: number): Promise<ProductSaleTerms> {
    assertStoreIdentifier(productId, "productId");
    const terms = validSaleTerms(rawTerms);
    if (expectedVersion !== undefined && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
      throw new StoreValidationError("expectedVersion must be a positive integer.");
    }
    const fingerprint = questionsFingerprint(terms.bookingQuestions);
    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, actor.providerId);
      await requireMembership(client, actor, ["OWNER", "EDITOR"]);
      const product = await client.query<DbRow>("SELECT unit_amount FROM experience_products WHERE provider_id=$1 AND id=$2 FOR SHARE", [actor.providerId, productId]);
      if (product.rows[0] === undefined) throw new StoreNotFoundError("product");
      if (!salePriceSetMatchesProduct(Number(product.rows[0].unit_amount), terms)) {
        throw new StoreValidationError("A free product must price every offer and child at ¥0; paid offers must meet Stripe's minimum charge.");
      }
      const child = terms.childPricing;
      const values = [
        actor.providerId, productId, child?.priceYen ?? null, child?.minAge ?? null, child?.maxAge ?? null, child?.adultRequired ?? null,
        terms.minimumParticipants, terms.minimumChargeableParticipants, terms.maxPartySize,
        terms.cancellationPolicy, terms.cancellationWindowMinutesBeforeStart, terms.cancellationRefundBasisPoints,
        terms.minimumAttendance, JSON.stringify(terms.bookingQuestions), fingerprint, terms.conditionsVersion,
      ];
      const result = expectedVersion === undefined
        ? await client.query<DbRow>(
            `INSERT INTO experience_product_sale_terms (
               provider_id, product_id, child_price_amount, child_min_age, child_max_age, child_adult_required,
               minimum_participants, minimum_chargeable_participants, max_party_size,
               cancellation_policy, cancellation_window_minutes_before_start, cancellation_refund_basis_points,
               minimum_attendance, booking_questions, booking_questions_fingerprint, conditions_version
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16)
             ON CONFLICT DO NOTHING
             RETURNING ${TERMS_COLUMNS}`,
            values,
          )
        : await client.query<DbRow>(
            `UPDATE experience_product_sale_terms
                SET child_price_amount=$3, child_min_age=$4, child_max_age=$5, child_adult_required=$6,
                    minimum_participants=$7, minimum_chargeable_participants=$8, max_party_size=$9,
                    cancellation_policy=$10, cancellation_window_minutes_before_start=$11, cancellation_refund_basis_points=$12,
                    minimum_attendance=$13, booking_questions=$14::jsonb,
                    booking_questions_fingerprint=$15, conditions_version=$16,
                    version=version+1, updated_at=clock_timestamp()
              WHERE provider_id=$1 AND product_id=$2 AND version=$17
              RETURNING ${TERMS_COLUMNS}`,
            [...values, expectedVersion],
          );
      const row = result.rows[0];
      if (row === undefined) {
        throw new StoreConflictError(expectedVersion === undefined
          ? "Sale terms already exist for this product."
          : "Sale terms version mismatch or sale terms not found in this provider.");
      }
      await writeOfferPrices(client, actor.providerId, productId, terms.offerPrices, Number(row.version));
      const written = await readSaleTerms(client, actor.providerId, productId);
      if (written === null) throw new StoreConflictError("Sale terms disappeared while saving.");
      return written;
    });
  }

  /* ---------- the host console (OWNER): 予約 (#285 slice 8) ---------- */

  /**
   * The provider's guest bookings a host sees (CONFIRMED, PAYMENT_REVIEW, CANCELLED; never a hold) for its
   * OWNER: those starting at `from` (now by default) or later, the nearest first, then the earlier ones, the
   * latest first. `cursor` is the previous page's nextCursor and keeps that page's `from`. No email address.
   */
  async listGuestBookingsForHost(actor: HostActor, options: HostGuestBookingListOptions = {}): Promise<HostGuestBookingPage> {
    const limit = listLimit(options.limit);
    const cursor = decodeBookingCursor(options.cursor);
    return withTransaction(this.#pool, async (client) => {
      await requireBookingsReader(client, actor);
      const from = cursor?.from ?? await listBoundary(client, options.from);
      const rows: DbRow[] = [];
      if (cursor === null || cursor.segment === "UPCOMING") {
        const upcoming = await selectSegment(client, actor.providerId, "UPCOMING", from, cursor?.after ?? null, limit + 1);
        if (upcoming.length > limit) {
          const page = upcoming.slice(0, limit);
          return { bookings: page.map(hostGuestBookingFromRow), nextCursor: cursorAfter(from, "UPCOMING", page.at(-1)!) };
        }
        rows.push(...upcoming);
      }
      // The rest of the page from the past; with no room left, one row says whether a past page follows.
      const room = limit - rows.length;
      const past = await selectSegment(client, actor.providerId, "PAST", from, cursor?.segment === "PAST" ? cursor.after : null, room + 1);
      const page = past.slice(0, room);
      rows.push(...page);
      return { bookings: rows.map(hostGuestBookingFromRow), nextCursor: past.length > room ? cursorAfter(from, "PAST", page.at(-1) ?? null) : null };
    });
  }

  /** Read a provider's booking, with a current OWNER check for callers that control a translate room. */
  async getGuestBookingForHost(actor: HostActor, publicBookingId: string, options: { ownerOnly?: boolean } = {}): Promise<HostGuestBooking> {
    const id = publicBookingIdOf(publicBookingId);
    return withTransaction(this.#pool, async (client) => {
      const requireAccess = options.ownerOnly ? requireBookingsOwner : requireBookingsReader;
      await requireAccess(client, actor);
      return hostGuestBookingFromRow(await selectOne(client, actor.providerId, id));
    });
  }

  /** How many guest bookings listGuestBookingsForHost would list in all (予約's notice beside NIHO's bookings). */
  async countGuestBookingsForHost(actor: HostActor): Promise<number> {
    return withTransaction(this.#pool, async (client) => {
      await requireBookingsReader(client, actor);
      return countShown(client, actor.providerId);
    });
  }

  /* ---------- the host console (OWNER): ホーム and この回 (#285 slice 8b) ---------- */

  /**
   * ホーム's 今日・明日・これからの開催 for the provider's OWNER: the sessions with guests from this site starting
   * at `from` (now by default) or later and before `to`, the nearest first, with how many may come. Confirmed
   * bookings and payments under review count; cancellations and holds never do. A session is what the bookings'
   * occurrence snapshots name (HostGuestSession), as 予約 groups them. No guest's name or contact.
   */
  async listGuestSessionsForHost(actor: HostActor, options: HostGuestSessionListOptions = {}): Promise<HostGuestSession[]> {
    const limit = listLimit(options.limit);
    const to = sessionWindowEnd(options.to);
    return withTransaction(this.#pool, async (client) => {
      await requireBookingsReader(client, actor);
      const from = await listBoundary(client, options.from);
      assertSessionWindow(from, to);
      return (await selectSessions(client, actor.providerId, from, to, limit)).map(hostGuestSessionFromRow);
    });
  }

  /**
   * この回 for the provider's OWNER: the bookings made here for one session (CONFIRMED, PAYMENT_REVIEW, CANCELLED;
   * never a hold), in the order they were made, with the phone the guest gave: この回 is the one screen that shows
   * it. None for a session without bookings here, or another provider's. No email address.
   */
  async listGuestBookingsForSession(actor: HostActor, session: HostGuestSessionKey): Promise<HostGuestBooking[]> {
    const key = sessionKeyOf(session);
    return withTransaction(this.#pool, async (client) => {
      await requireBookingsReader(client, actor);
      return (await selectSessionBookings(client, actor.providerId, key)).map(hostGuestBookingFromRow);
    });
  }

  /* ---------- the host console (OWNER): 売上 (#91) ---------- */

  /**
   * 売上 for the provider's OWNER: the payment ledger's entries for the provider's guest bookings in [from, to) (at
   * most 184 days), the latest first, each with NIHO's fee it moved and what it moved for the provider, and when the
   * provider's first entry was (where 売上's months begin). Read only; never an email address or a Stripe ID. What
   * Stripe paid out to the bank is not here.
   */
  async listGuestSalesForHost(actor: HostActor, window: HostSalesWindowOptions): Promise<HostSalesWindow> {
    const range = salesWindowOf(window);
    return withTransaction(this.#pool, async (client) => {
      await requireBookingsOwner(client, actor);
      return selectSales(client, actor.providerId, range);
    });
  }

  /** The OWNER's six-month console read, with the enabled platform-sold categories in the same snapshot. */
  async listSalesForHost(actor: HostActor, window: HostSalesWindowOptions, sources: readonly HostPlatformSalesKind[]): Promise<HostSalesWindow & { platform: HostPlatformSalesWindow }> {
    const range = salesWindowOf(window);
    return withTransaction(this.#pool, async (client) => {
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
      await requireBookingsOwner(client, actor);
      const sales = await selectSales(client, actor.providerId, range);
      const platform = await selectPlatformSales(client, actor.providerId, range, sources);
      if (sales.entries.length + platform.entries.length > HOST_SALES_LIMITS.entries) {
        throw new StoreError("The sales window has more entries than one read takes.");
      }
      return { ...sales, platform };
    });
  }

  /**
   * この口座への入金 for the provider's OWNER (#91): the Stripe connected accounts its sales here go to (its products
   * sold on this site, and its guest bookings' seller snapshots), at most 5, sorted. Read only. For the server only:
   * the caller reads each account's payouts from Stripe with the platform key and never shows or logs the IDs.
   */
  async listPayoutAccountsForHost(actor: HostActor): Promise<string[]> {
    return withTransaction(this.#pool, async (client) => {
      await requireBookingsOwner(client, actor);
      return selectPayoutAccounts(client, actor.providerId);
    });
  }

  /* ---------- NIHO staff (server-side import / Admin) ---------- */

  /**
   * Writes what NIHO charges a provider on bookings made here: 10 % with support off, 15 % with it on
   * (migration 0025). Without these settings none of the provider's products is sold here. Only NIHO's
   * server-side import or Admin may call this, never a host route: it takes no actor because the
   * provider's own members must not set NIHO's fee. Nothing in apps/web reaches it yet (the migration,
   * #285 slice 9, writes it). Without expectedVersion the settings must not exist yet; with it
   * they must be at that version. Later bookings take the new fee; bookings already made keep theirs.
   */
  async setProviderSaleSettings(
    providerId: string,
    input: { readonly supportEnabled: boolean },
    expectedVersion?: number,
  ): Promise<ProviderSaleSettings> {
    assertStoreIdentifier(providerId, "providerId");
    if (input === null || typeof input !== "object" || typeof input.supportEnabled !== "boolean") {
      throw new StoreValidationError("supportEnabled must be a boolean.");
    }
    if (expectedVersion !== undefined && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
      throw new StoreValidationError("expectedVersion must be a positive integer.");
    }
    const basisPoints = input.supportEnabled ? PLATFORM_FEE_BASIS_POINTS.supportOn : PLATFORM_FEE_BASIS_POINTS.supportOff;
    return withTransaction(this.#pool, async (client) => {
      const provider = await client.query("SELECT 1 FROM experience_providers WHERE id=$1", [providerId]);
      if (provider.rows[0] === undefined) throw new StoreNotFoundError("provider");
      const result = expectedVersion === undefined
        ? await client.query<DbRow>(
            `INSERT INTO provider_sale_settings
               (provider_id, support_enabled, platform_fee_basis_points, support_consent_version, support_agreement_revision, support_consented_by, support_consented_at)
             VALUES ($1,$2,$3,NULL,NULL,NULL,NULL)
             ON CONFLICT DO NOTHING
             RETURNING ${SALE_SETTINGS_COLUMNS}`,
            [providerId, input.supportEnabled, basisPoints],
          )
        : await client.query<DbRow>(
            `UPDATE provider_sale_settings
                SET support_enabled=$2, platform_fee_basis_points=$3, support_consent_version=NULL,
                    support_agreement_revision=NULL, support_consented_by=NULL, support_consented_at=NULL,
                    version=version+1, updated_at=clock_timestamp()
              WHERE provider_id=$1 AND version=$4
              RETURNING ${SALE_SETTINGS_COLUMNS}`,
            [providerId, input.supportEnabled, basisPoints, expectedVersion],
          );
      const row = result.rows[0];
      if (row === undefined) {
        throw new StoreConflictError(expectedVersion === undefined
          ? "Sale settings already exist for this provider."
          : "Sale settings version mismatch or sale settings not found for this provider.");
      }
      return saleSettingsFromRow(row);
    });
  }

  /** Current OWNER's support consent and fee choice for future Experience bookings. */
  async setProviderSupportSettings(
    actor: HostActor,
    input: { readonly supportEnabled: boolean; readonly consentVersion: string; readonly expectedVersion: number },
  ): Promise<ProviderSaleSettings> {
    assertStoreIdentifier(actor?.providerId, "actor.providerId");
    assertStoreIdentifier(actor?.actorId, "actor.actorId");
    if (typeof input?.supportEnabled !== "boolean" || input.consentVersion !== EXPERIENCE_SUPPORT_CONSENT_VERSION) {
      throw new StoreValidationError("The support setting and current consent version are required.");
    }
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {
      throw new StoreValidationError("expectedVersion must be a non-negative integer.");
    }
    const basisPoints = input.supportEnabled ? PLATFORM_FEE_BASIS_POINTS.supportOn : PLATFORM_FEE_BASIS_POINTS.supportOff;
    return withTransaction(this.#pool, async (client) => {
      await requireBookingsOwner(client, actor);
      const current = await client.query<DbRow>(
        `SELECT ${SALE_SETTINGS_COLUMNS} FROM provider_sale_settings WHERE provider_id=$1 FOR UPDATE`,
        [actor.providerId],
      );
      const row = current.rows[0];
      if (row === undefined) {
        if (input.expectedVersion !== 0) throw new StoreConflictError("Sale settings version mismatch.");
        const inserted = await client.query<DbRow>(
          `INSERT INTO provider_sale_settings
             (provider_id, support_enabled, platform_fee_basis_points, support_consent_version, support_agreement_revision, support_consented_by, support_consented_at)
           VALUES ($1,$2,$3,$4,1,$5,clock_timestamp()) RETURNING ${SALE_SETTINGS_COLUMNS}`,
          [actor.providerId, input.supportEnabled, basisPoints, input.consentVersion, actor.actorId],
        );
        return saleSettingsFromRow(inserted.rows[0]!);
      }
      if (Number(row.version) !== input.expectedVersion) throw new StoreConflictError("Sale settings version mismatch.");
      const updated = await client.query<DbRow>(
        `UPDATE provider_sale_settings
            SET support_enabled=$2, platform_fee_basis_points=$3, support_consent_version=$4,
                support_agreement_revision=COALESCE(support_agreement_revision,0)+1,
                support_consented_by=$6, support_consented_at=clock_timestamp(),
                version=version+1, updated_at=clock_timestamp()
          WHERE provider_id=$1 AND version=$5 RETURNING ${SALE_SETTINGS_COLUMNS}`,
        [actor.providerId, input.supportEnabled, basisPoints, input.consentVersion, input.expectedVersion, actor.actorId],
      );
      if (!updated.rows[0]) throw new StoreConflictError("Sale settings version mismatch.");
      return saleSettingsFromRow(updated.rows[0]);
    });
  }

  async getProviderSupportSettings(actor: HostActor): Promise<ProviderSaleSettings | null> {
    assertStoreIdentifier(actor?.providerId, "actor.providerId");
    assertStoreIdentifier(actor?.actorId, "actor.actorId");
    return withTransaction(this.#pool, async (client) => {
      await requireBookingsOwner(client, actor);
      const result = await client.query<DbRow>(
        `SELECT ${SALE_SETTINGS_COLUMNS} FROM provider_sale_settings WHERE provider_id=$1`,
        [actor.providerId],
      );
      return result.rows[0] ? saleSettingsFromRow(result.rows[0]) : null;
    });
  }

  /* ---------- the traveler (public) ---------- */

  /** The offers of the experience with this slug, or null when it is not for sale here. */
  async publicBookingTerms(slug: string): Promise<PublicBookingTerms | null> {
    const sellable = await loadSellable(this.#pool, slug, false);
    if (sellable === null) return null;
    const today = tokyoDate(await databaseNow(this.#pool));
    const rules = await activeRules(this.#pool, sellable.product.providerId, sellable.product.id, today);
    if (!await offerPricesMatchActiveRules(this.#pool, sellable.terms, sellable.product.providerId, sellable.product.id, today)) return null;
    const salesKind = salesKindOf(sellable.product);
    const bookingContact = salesKind === "NIHO_SUPPORT_15" ? "NIHO_SUPPORT" as const
      : salesKind === "DIRECT" && sellable.product.salesPlan === "INDEPENDENT_10"
        && sellable.product.sellerParty === "PROVIDER" && sellable.product.feeBasisPoints === 1000
        ? "PROVIDER" as const : undefined;
    return {
      providerId: sellable.product.providerId,
      productId: sellable.product.id,
      title: sellable.product.publicTitle,
      currency: "JPY",
      sellerDisplayName: sellable.product.seller.sellerDisplayName,
      // 外部URLは廃止。保存済み版に旧URLが残っていても、NIHOが販売者のとき（完全代行 20%）以外では出さない。
      // 代理受領は販売者がホスト自身で、販売者情報はホストの /experiences/{slug}/seller（既定の経路）に出る (#725)。
      ...(sellable.product.chargeMode === "PLATFORM" && sellable.product.sellerParty !== "PROVIDER" && sellable.product.sellerDisclosureUrl
        ? { sellerDisclosureUrl: sellable.product.sellerDisclosureUrl } : {}),
      ...(bookingContact ? { bookingContact } : {}),
      ...(sellable.product.chargeMode === "PLATFORM" && sellable.product.sellerParty === "PROVIDER" && sellable.product.receivingAgentName
        ? { paymentCollectedBy: sellable.product.receivingAgentName } : {}),
      offers: rules.map((stored) => offerFor(sellable, stored)),
      conditionsVersion: sellable.terms.conditionsVersion,
      ...(sellable.product.salesPlanRevision === undefined ? {} : { salesPlanRevision: sellable.product.salesPlanRevision }),
      ...(sellable.product.salesPlan === undefined ? {} : { salesPlan: sellable.product.salesPlan }),
      ...(isLegacyDirect10(sellable) ? { legacyDirect10: true as const } : {}),
    };
  }

  /**
   * Which of these slugs are for sale here, by the rules of publicBookingTerms (exactly one PUBLISHED product
   * with the slug, its sale terms, its provider's sale settings, a chargeable JPY price and fee), read in one
   * query: a page of cards asks once for all of them. The order of `slugs` is kept; repeats are dropped.
   */
  async sellableSlugs(slugs: readonly string[]): Promise<string[]> {
    if (!Array.isArray(slugs) || slugs.length > MAX_SELLABLE_SLUGS_ASKED) {
      throw new StoreValidationError(`slugs must be an array of at most ${MAX_SELLABLE_SLUGS_ASKED}.`);
    }
    const asked = [...new Set(slugs.filter((slug) => typeof slug === "string" && slug.length >= 1 && slug.length <= 160))];
    if (asked.length === 0) return [];
    const result = await this.#pool.query<DbRow>(
      `SELECT pub.slug AS slug,p.id,p.provider_id,
              pub.currency AS publication_currency,pub.unit_amount AS publication_unit_amount,
              pub.sale_terms_snapshot,
              s.platform_fee_basis_points, s.support_consent_version, s.support_agreement_revision,
              plan.revision AS sales_plan_revision,plan.fee_basis_points AS sales_plan_fee_basis_points,
              plan.agreement_version AS sales_plan_agreement_version,plan_state.phase AS sales_plan_phase,
              ${agentPlanSql("plan")} AS plan_is_agent,
              (plan.charge_mode='PLATFORM' AND NOT (plan.plan='MANAGED_20' OR ${agentPlanSql("plan")} OR ${nihoSupportPlanSql("plan")})) AS plan_is_unknown_platform,
              ${countedAgentConsentSql("p.provider_id", "plan")} AS agent_consent_ok,
              EXISTS (SELECT 1 FROM provider_seller_disclosures d
                       WHERE d.provider_id=p.provider_id AND d.method='NATIVE' AND d.withdrawn_at IS NULL
                         AND d.seller_display_name=plan.seller_display_name) AS agent_disclosure_ok,
              (SELECT array_agg(r.id ORDER BY r.id COLLATE "C") FROM schedule_rules r
                 WHERE r.provider_id=p.provider_id AND r.product_id=p.id AND (
                   r.ends_on IS NULL OR r.ends_on >= (clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
                   OR EXISTS (SELECT 1 FROM schedule_occurrence_overrides o
                     WHERE o.provider_id=r.provider_id AND o.rule_id=r.id AND o.kind='RESCHEDULE'
                       AND o.local_date >= (clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date)
                 )) AS active_offer_ids
         FROM experience_products p
         LEFT JOIN experience_product_publication_states state ON state.provider_id=p.provider_id AND state.product_id=p.id
         LEFT JOIN experience_product_publications pub ON pub.id=state.booking_publication_id
         LEFT JOIN provider_sale_settings s ON s.provider_id=p.provider_id
         LEFT JOIN experience_product_sales_plan_states plan_state
           ON plan_state.provider_id=p.provider_id AND plan_state.product_id=p.id
         LEFT JOIN experience_product_sales_plan_versions plan
           ON plan.provider_id=plan_state.provider_id AND plan.product_id=plan_state.product_id
          AND plan.revision=plan_state.current_revision
        WHERE p.status='PUBLISHED' AND pub.slug=ANY($1::text[]) AND state.self_stopped_at IS NULL AND ${providerOpenSql("p.provider_id")}
            AND state.operations_suspended_at IS NULL AND state.owner_resume_required=false
        `,
      [asked],
    );
    const rowsBySlug = new Map<string, DbRow[]>();
    for (const row of result.rows) rowsBySlug.set(String(row.slug), [...(rowsBySlug.get(String(row.slug)) ?? []), row]);
    return asked.filter((slug) => {
      const rows = rowsBySlug.get(slug);
      // A second active sale source with the slug stops the sale, as in loadSellable.
      if (rows?.length !== 1) return false;
      const row = rows[0]!;
      const explicitPlan = row.sales_plan_revision !== null && row.sales_plan_revision !== undefined;
      // 代理受領 (#725) is listed only while its consent and public seller disclosure count, as in loadSellable.
      if (row.plan_is_unknown_platform === true) return false;
      if (row.plan_is_agent === true && (row.agent_consent_ok !== true || row.agent_disclosure_ok !== true)) return false;
      if (explicitPlan ? row.sales_plan_phase !== "ACTIVE"
        : (row.platform_fee_basis_points === null || row.support_consent_version !== EXPERIENCE_SUPPORT_CONSENT_VERSION
          || row.support_agreement_revision === null)) return false;
      const id = String(row.id);
      const currency = String(row.publication_currency);
      const unitAmount = Number(row.publication_unit_amount);
      if (!sellableProduct({ id, currency, unitAmount })) return false;
      const terms = termsFromPublicationSnapshot(row.sale_terms_snapshot, String(row.provider_id), id);
      if (terms === null) return false;
      const activeOfferIds = Array.isArray(row.active_offer_ids) ? row.active_offer_ids.map(String) : [];
      if (terms.offerPrices !== null) {
        const pricedIds = new Set(terms.offerPrices.map((price) => price.offerId));
        if (activeOfferIds.length === 0 || activeOfferIds.some((offerId) => !pricedIds.has(offerId))) return false;
      }
      if (!salePriceSetMatchesProduct(unitAmount, terms)) return false;
      const adultPrices = terms.offerPrices?.map((price) => price.adultPriceYen) ?? [unitAmount];
      const basisPoints = explicitPlan ? Number(row.sales_plan_fee_basis_points) : Number(row.platform_fee_basis_points);
      return adultPrices.every((price) => chargeableFee(price, terms!.childPricing, basisPoints));
    });
  }

  /**
   * Seats per occurrence, counted now with the evaluation a hold uses, for a party of the minimum size.
   * The window is the Tokyo date of today through 89 days later; `fromDate`/`windowDays` only narrow it.
   * An offer with two occurrences on one date (a move onto a day it already runs) shows both as
   * UNAVAILABLE: checkout names an occurrence by offer and date only. Null when not for sale.
   * `product` (the host's analytics, #947): null as well when the slug's experience for sale is not that host's experience
   * (a slug can be another host's page), so a caller never reads another host's sessions as its own.
   */
  async listPublicAvailability(
    slug: string,
    options: { readonly fromDate?: string; readonly windowDays?: number; readonly now?: string; readonly offerId?: string; readonly product?: { readonly providerId: string; readonly productId: string } } = {},
  ): Promise<PublicAvailability | null> {
    const windowDays = options.windowDays ?? GUEST_BOOKING_LIMITS.windowDays;
    if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > GUEST_BOOKING_LIMITS.windowDays) {
      throw new StoreValidationError(`windowDays must be from 1 to ${GUEST_BOOKING_LIMITS.windowDays}.`);
    }
    if (options.now !== undefined) assertCanonicalInstant(options.now, "now");
    if (options.fromDate !== undefined) {
      try {
        assertLocalDate(options.fromDate, "fromDate");
      } catch (error) {
        throw new StoreValidationError("fromDate must be a YYYY-MM-DD date.", { cause: error });
      }
    }
    if (options.offerId !== undefined && !OFFER_ID.test(options.offerId)) throw new StoreValidationError("offerId is invalid.");
    const sellable = await loadSellable(this.#pool, slug, false);
    if (sellable === null) return null;
    const { providerId, id: productId } = sellable.product;
    if (options.product && (options.product.providerId !== providerId || options.product.productId !== productId)) return null;
    const nowUtc = options.now ?? await databaseNow(this.#pool);
    const today = tokyoDate(nowUtc);
    const requestedFrom = options.fromDate ?? today;
    const fromDate = requestedFrom < today ? today : requestedFrom;
    const lastPublicDate = addLocalDays(today, GUEST_BOOKING_LIMITS.windowDays - 1);
    const requestedTo = addLocalDays(requestedFrom, windowDays - 1);
    const toDate = requestedTo < lastPublicDate ? requestedTo : lastPublicDate;
    const empty: PublicAvailability = { generatedAt: nowUtc, timeZone: "Asia/Tokyo", windowDays, occurrences: [] };
    if (fromDate > toDate) return empty;

    const rules = await activeRules(this.#pool, providerId, productId, today);
    if (!await offerPricesMatchActiveRules(this.#pool, sellable.terms, providerId, productId, today)) return null;
    const [previousDate, expanded] = await Promise.all([
      expandRules(this.#pool, providerId, rules, addLocalDays(fromDate, -1), addLocalDays(fromDate, -1)),
      expandRules(this.#pool, providerId, rules, fromDate, toDate),
    ]);
    const allExpanded = [...previousDate, ...expanded];
    const selected = expanded.filter(({ ruleId }) => options.offerId === undefined || ruleId === options.offerId);
    if (selected.length > MAX_LISTED_OCCURRENCES || allExpanded.length > MAX_LISTED_OCCURRENCES * 2) {
      throw new StoreConflictError("Too many occurrences in the public availability window.");
    }
    const overlapping = findOverlappingOpenOccurrenceIds(allExpanded.map(({ occurrence }) => occurrence));
    const visible = selected.filter(({ occurrence }) => occurrence.localDate >= fromDate);
    const perDate = new Map<string, number>();
    for (const { ruleId, occurrence } of visible) {
      const key = `${ruleId}|${occurrence.localDate}`;
      perDate.set(key, (perDate.get(key) ?? 0) + 1);
    }
    const unique = visible.filter(({ ruleId, occurrence }) => perDate.get(`${ruleId}|${occurrence.localDate}`) === 1);
    const evaluated = await evaluateStoredInventories(this.#pool, providerId, unique.map(({ occurrence }) => ({
      productId, occurrence, requestedSeats: sellable.terms.minimumParticipants,
    })), nowUtc);
    const occurrences = visible.map(({ ruleId, occurrence }): PublicOccurrence => {
      const availability = evaluated.get(occurrence.id)?.availability;
      const isOverlapping = overlapping.has(occurrence.id);
      const reason = isOverlapping || availability === undefined ? "UNAVAILABLE" : publicReason(availability.reason);
      return {
        offerId: ruleId,
        date: occurrence.localDate,
        startAt: occurrence.startUtc,
        endAt: occurrence.endUtc,
        bookingClosesAt: addMinutes(occurrence.startUtc, -occurrence.bookingCutoffMinutes),
        bookable: reason === null,
        seatsLeft: isOverlapping ? 0 : availability?.availableSeats ?? 0,
        reason,
      };
    });
    occurrences.sort((a, b) => a.startAt.localeCompare(b.startAt) || a.offerId.localeCompare(b.offerId));
    return { ...empty, occurrences };
  }

  /**
   * Starts a booking: checks the request as NIHO's checkout does, then holds the seats and records the
   * guest in one transaction. The pricing snapshot fixes NIHO's fee from the provider's sale settings of
   * this moment (`platformFee`). The same clientRequestKey with the same content returns the earlier
   * booking (whatever its status, with the fee it was taken at); with other content REQUEST_MISMATCH.
   * Throws GuestCheckoutError with NIHO's code, StoreNotFoundError when the experience is not for sale
   * here, StoreValidationError for the web layer's own values.
   */
  async startGuestBooking(input: StartGuestBookingInput): Promise<GuestBookingStart> {
    const request = validRequest(input, this.#defaultHoldSeconds);
    const located = await loadSellable(this.#pool, request.slug, false);
    if (located === null) throw new StoreNotFoundError("experience for sale");
    const providerId = located.product.providerId;
    const productId = located.product.id;
    const idempotencyKey = `guest-checkout:${productId}:${request.clientRequestKey}`;

    const outcome = await withTransaction(this.#pool, async (client): Promise<
      | { readonly kind: "started"; readonly booking: GuestBookingStart }
      | { readonly kind: "rate-limited"; readonly retryAfterSeconds: number }
    > => {
      await lockProviderInventory(client, providerId);
      await lockBookingIdempotencyKey(client, providerId, idempotencyKey);
      const sellable = await loadSellable(client, request.slug, true);
      if (sellable === null || sellable.product.providerId !== providerId || sellable.product.id !== productId) {
        throw new StoreNotFoundError("experience for sale");
      }
      const { product, terms, settings } = sellable;
      const approvalRequest = product.acceptanceMode === "APPROVAL";

      const previous = await client.query<DbRow>(
        `SELECT id, ${BOOKING_COLUMNS} FROM bookings WHERE provider_id=$1 AND idempotency_key=$2`,
        [providerId, idempotencyKey],
      );
      if (previous.rows[0] !== undefined) {
        const guest = await client.query<DbRow>(
          "SELECT request_fingerprint, guest_email, checkout_session_ref FROM booking_guests WHERE provider_id=$1 AND booking_id=$2",
          [providerId, previous.rows[0].id],
        );
        const guestRow = guest.rows[0];
        if (guestRow === undefined || guestRow.request_fingerprint !== request.fingerprint) throw new GuestCheckoutError("REQUEST_MISMATCH");
        const booking = bookingFromRow(previous.rows[0]);
        if (booking.status === "HOLD" && booking.sellerSnapshot.salesPlanRevision !== product.salesPlanRevision) {
          throw new GuestCheckoutError("CONSENT_OUTDATED", { field: "salesPlanRevision" });
        }
        if (booking.status === "HOLD" && platformSaleClosed(booking.sellerSnapshot, input, booking.pricingSnapshot.platformFee?.basisPoints)) {
          throw new StoreNotFoundError("experience for sale");
        }
        return { kind: "started", booking: startResult(
          booking,
          product.publicTitle,
          guestRow.guest_email === null ? null : String(guestRow.guest_email),
          guestRow.checkout_session_ref === null ? null : String(guestRow.checkout_session_ref),
          // The fingerprint covers the sales channel and its origin, so a matching request names the origin that was kept:
          // this read stays what it was before the sales channel existed.
          request.embedOrigin,
        ) };
      }

      if (platformSaleClosed({ chargeMode: product.chargeMode, salesPlan: product.salesPlan, sellerParty: product.sellerParty,
        feeBasisPoints: product.feeBasisPoints }, input, settings.platformFeeBasisPoints)) throw new StoreNotFoundError("experience for sale");
      const nowUtc = await databaseNow(client);
      const ipWindow = request.checkoutIpDigest === null ? null : await lockCheckoutIpWindow(client, request.checkoutIpDigest, nowUtc);
      if (ipWindow && ipWindow.retryAfterSeconds > 0) {
        // Returning instead of throwing commits the bucket read and preserves an indistinguishable 429.
        return { kind: "rate-limited", retryAfterSeconds: ipWindow.retryAfterSeconds };
      }
      const today = tokyoDate(nowUtc);
      const rules = await activeRules(client, providerId, productId, today);
      if (!await offerPricesMatchActiveRules(client, terms, providerId, productId, today)) throw new StoreNotFoundError("experience for sale");
      const rule = rules.find((stored) => stored.rule.id === request.offerId);
      if (rule === undefined) throw invalid("offerId");
      const adultPriceYen = adultPriceFor(terms, product, rule.rule.id);
      if (adultPriceYen === null) throw new StoreNotFoundError("experience for sale");
      const consentVersion = legacyDirectConsentVersion({
        providerId, productId,
        ...(isLegacyDirect10(sellable) ? { legacyDirect10: true as const } : {}),
      }, input.legacyDirectProductHash) ?? request.currentConsentVersion;
      if (request.termsConsentVersion !== consentVersion) {
        throw new GuestCheckoutError("CONSENT_OUTDATED", { field: "consent.agreedVersion" });
      }
      if (product.salesPlanRevision !== undefined && request.salesPlanRevision !== product.salesPlanRevision) {
        throw new GuestCheckoutError("CONSENT_OUTDATED", { field: "salesPlanRevision" });
      }
      if (request.conditionsConsentVersion !== null && request.conditionsConsentVersion !== terms.conditionsVersion) {
        throw new GuestCheckoutError("CONSENT_OUTDATED", { field: "conditionsConsent.version" });
      }
      if (request.conditionsConsentVersion === null && terms.conditionsVersion !== null) throw invalid("conditionsConsent");

      const headCount = request.adultCount + request.childCount;
      if (headCount < terms.minimumParticipants || headCount > terms.maxPartySize) throw invalid("adultCount");
      if (request.childCount > 0 && terms.childPricing === null) throw invalid("childCount");
      if (request.adultCount < 1 && terms.childPricing?.adultRequired !== false) throw invalid("adultCount");
      const totalYen = guestTotalYen(
        adultPriceYen, terms.childPricing, request.adultCount, request.childCount, terms.minimumChargeableParticipants,
      );
      if (request.expectedTotalYen !== totalYen) throw new GuestCheckoutError("PRICE_CHANGED", { currentTotalYen: totalYen });
      // Approval is paid and sold by NIHO on one of the two supported platform plans. A malformed or stale plan cannot fall through
      // to either the free-confirmation path or public Stripe creation.
      if (approvalRequest && (totalYen === 0 || !isNihoPlatformApprovalSale({
        chargeMode: product.chargeMode, salesPlan: product.salesPlan, sellerParty: product.sellerParty,
        feeBasisPoints: product.feeBasisPoints, acceptanceMode: product.acceptanceMode,
      }))) {
        throw new StoreNotFoundError("experience for sale");
      }
      // A free product skips Stripe; paid bookings still need an application fee Stripe accepts.
      if (totalYen !== 0 && !chargeablePlatformFee(totalYen, settings.platformFeeBasisPoints)) throw new StoreNotFoundError("experience for sale");
      if (request.bookingQuestionsFingerprint !== terms.bookingQuestionsFingerprint) throw new GuestCheckoutError("QUESTIONS_CHANGED");
      const answers = checkedAnswers(terms.bookingQuestions, request.answers);

      // Lapsed holds of the provider become EXPIRED here, under the provider inventory lock this transaction
      // already holds, so a stale HOLD does not linger without a scheduled job (#285 slice 4). It is
      // bookkeeping: stored inventory (evaluateStoredInventories counts a HOLD only while hold_expires_at is
      // after now) and the hold limits below (hold_expires_at > clock_timestamp()) already leave such a hold
      // out, so no answer changes. Bounded, so the limits keep their time condition for the rest.
      await expireLapsedHolds(client, providerId, GUEST_BOOKING_LIMITS.lapsedHoldsExpiredPerCheckout);

      const started = await client.query<DbRow>(
        `SELECT count(*)::int AS started,
                GREATEST(1, ceil(extract(epoch FROM min(created_at) + interval '60 minutes' - clock_timestamp())))::int AS retry_after
           FROM booking_guests
          WHERE provider_id=$1 AND guest_email_key=lower($2) AND created_at > clock_timestamp() - interval '60 minutes'`,
        [providerId, request.guestEmail],
      );
      if (Number(started.rows[0]!.started) >= GUEST_BOOKING_LIMITS.bookingsPerGuestPerHour) {
        throw new GuestCheckoutError("RATE_LIMITED", { retryAfterSeconds: Number(started.rows[0]!.retry_after) });
      }
      const holds = await client.query<DbRow>(
        `SELECT count(*)::int AS by_product, count(*) FILTER (WHERE g.guest_email_key = lower($3))::int AS by_guest
           FROM bookings b
           LEFT JOIN booking_guests g ON g.provider_id=b.provider_id AND g.booking_id=b.id
          WHERE b.provider_id=$1 AND b.product_id=$2 AND b.status='HOLD' AND b.hold_expires_at > clock_timestamp()`,
        [providerId, productId, request.guestEmail],
      );
      if (Number(holds.rows[0]!.by_guest) >= GUEST_BOOKING_LIMITS.activeHoldsPerGuestPerProduct
        || Number(holds.rows[0]!.by_product) >= GUEST_BOOKING_LIMITS.activeHoldsPerProduct) {
        throw new GuestCheckoutError("HOLD_LIMIT");
      }

      const notScheduled = (occurrenceReason: GuestCheckoutOccurrenceReason) => new GuestCheckoutError("OCCURRENCE_INVALID", { occurrenceReason });
      if (request.occurrenceDate < today || request.occurrenceDate > addLocalDays(today, GUEST_BOOKING_LIMITS.windowDays - 1)) {
        throw notScheduled("NOT_SCHEDULED");
      }
      const candidates = await expandRules(client, providerId, [rule], request.occurrenceDate, request.occurrenceDate);
      if (candidates.length === 0) throw notScheduled("NOT_SCHEDULED");
      if (candidates.length > 1) throw notScheduled("UNAVAILABLE");
      const occurrence = candidates[0]!.occurrence;
      const previousDate = await expandRules(
        client, providerId, rules, addLocalDays(request.occurrenceDate, -1), addLocalDays(request.occurrenceDate, -1),
      );
      const sameDate = await expandRules(client, providerId, rules, request.occurrenceDate, request.occurrenceDate);
      if (findOverlappingOpenOccurrenceIds([...previousDate, ...sameDate].map((item) => item.occurrence)).has(occurrence.id)) {
        throw notScheduled("UNAVAILABLE");
      }
      const occurrenceForBooking = await materializeAndLockOccurrence(client, providerId, productId, occurrence.id);
      // 予約の日時変更 (#720): whether the guest may move this booking is fixed now, with the rest of its terms.
      const guestChange = await guestChangeSnapshotFor(client, {
        providerId, productId,
        cancellationPolicy: terms.cancellationPolicy,
        cancellationWindowMinutesBeforeStart: terms.cancellationWindowMinutesBeforeStart,
      });

      let placed: Awaited<ReturnType<typeof placeBookingHold>>;
      try {
        placed = await placeBookingHold(client, { ...product, unitAmount: adultPriceYen }, occurrenceForBooking, {
          seats: headCount,
          idempotencyKey,
          holdSeconds: approvalRequest ? GUEST_BOOKING_LIMITS.approvalHoldSeconds : request.holdSeconds,
          guest: {
            breakdown: { adultCount: request.adultCount, childCount: request.childCount, childUnitAmount: terms.childPricing?.priceYen ?? null },
            cancellationPolicy: terms.cancellationPolicy,
            bookingTerms: {
              minimumParticipants: terms.minimumParticipants,
              minimumChargeableParticipants: terms.minimumChargeableParticipants,
              minimumAttendance: terms.minimumAttendance,
              maxPartySize: terms.maxPartySize,
              cancellationPolicy: terms.cancellationPolicy,
              cancellationWindowMinutesBeforeStart: terms.cancellationWindowMinutesBeforeStart,
              cancellationRefundBasisPoints: terms.cancellationRefundBasisPoints,
              bookingQuestions: terms.bookingQuestions,
              bookingQuestionsFingerprint: terms.bookingQuestionsFingerprint,
              conditionsVersion: terms.conditionsVersion,
            },
            platformFee: {
              supportEnabled: settings.supportEnabled,
              basisPoints: settings.platformFeeBasisPoints,
              supportConsentVersion: settings.supportConsentVersion!,
              supportAgreementRevision: settings.supportAgreementRevision!,
              ...(settings.salesPlan ? { salesPlan: settings.salesPlan } : {}),
            },
            ...(guestChange ? { guestChange } : {}),
          },
        });
      } catch (error) {
        if (error instanceof BookingUnavailableError) throw checkoutErrorFor(error);
        throw error;
      }
      if (request.salesChannel === "EMBED") {
        // The booking widget framed on the host's site: the same row plus where it was made.
        await client.query(
          `INSERT INTO booking_guests (
             provider_id, booking_id, guest_name, guest_email, guest_email_key, guest_phone, guest_language, note,
             answers, adult_count, child_count, terms_consent_version, conditions_consent_version,
             client_request_key, request_fingerprint, utm, approval_status, sales_channel, embed_origin
           ) VALUES ($1,$2,$3,$4,lower($4),$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,'EMBED',$17)`,
          [
            providerId, placed.bookingRowId, request.guestName, request.guestEmail, request.guestPhone, request.guestLanguage, request.note,
            JSON.stringify(answers), request.adultCount, request.childCount, request.termsConsentVersion, request.conditionsConsentVersion,
            request.clientRequestKey, request.fingerprint, JSON.stringify(request.utm), approvalRequest ? "PENDING" : null, request.embedOrigin,
          ],
        );
      } else await client.query(
        `INSERT INTO booking_guests (
           provider_id, booking_id, guest_name, guest_email, guest_email_key, guest_phone, guest_language, note,
           answers, adult_count, child_count, terms_consent_version, conditions_consent_version,
           client_request_key, request_fingerprint, utm, approval_status
         ) VALUES ($1,$2,$3,$4,lower($4),$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15::jsonb,$16)`,
        [
          providerId, placed.bookingRowId, request.guestName, request.guestEmail, request.guestPhone, request.guestLanguage, request.note,
          JSON.stringify(answers), request.adultCount, request.childCount, request.termsConsentVersion, request.conditionsConsentVersion,
          request.clientRequestKey, request.fingerprint, JSON.stringify(request.utm), approvalRequest ? "PENDING" : null,
        ],
      );
      const managed20 = salesKindOf(placed.booking.sellerSnapshot) === "MANAGED_20";
      const managedBooking = managed20 || isNihoPlatformApprovalSale(placed.booking.sellerSnapshot);
      if (managedBooking) {
        await enqueueManagedBookingStarted(client, {
          providerId,
          publicBookingId: placed.booking.publicBookingId,
          approval: approvalRequest,
          holdExpiresAtUtc: placed.booking.holdExpiresAtUtc,
        });
        if (managed20 && approvalRequest && this.#assignmentNotifications) {
          await enqueueAssignmentRequestNotification(client, { providerId, publicBookingId: placed.booking.publicBookingId });
        }
      }
      if (totalYen === 0) {
        const confirmed = await client.query<DbRow>(
          `UPDATE bookings SET status='CONFIRMED', confirmed_at=clock_timestamp(), updated_at=clock_timestamp()
            WHERE provider_id=$1 AND id=$2 AND status='HOLD'
            RETURNING ${BOOKING_COLUMNS}`,
          [providerId, placed.bookingRowId],
        );
        const booking = bookingFromRow(confirmed.rows[0]!);
        await client.query(
          `INSERT INTO outbox_messages (provider_id,aggregate_type,aggregate_id,topic,deduplication_key,payload)
           VALUES ($1,'booking',$2,'booking.confirmed',$3,$4::jsonb)
           ON CONFLICT (provider_id,deduplication_key) DO NOTHING`,
          [providerId, booking.publicBookingId, `guest-booking-confirmed:${booking.publicBookingId}`, JSON.stringify({ publicBookingId: booking.publicBookingId, providerId, outcome: "CONFIRMED" })],
        );
        await enqueueNewBookingNotification(client, {
          providerId, bookingId: booking.publicBookingId, experienceTitle: product.publicTitle,
          startsAt: booking.occurrenceSnapshot.startUtc, seats: headCount,
        });
        if (managedBooking) {
          await enqueueManagedBookingConfirmed(client, { providerId, publicBookingId: booking.publicBookingId });
        }
        await enqueueCalendarRecalculation(client, {
          providerId, aggregateType: "schedule_occurrence", aggregateId: booking.occurrenceId, cause: "booking_confirmed",
        });
        if (ipWindow) await countCheckoutIpAttempt(client, ipWindow);
        return { kind: "started", booking: startResult(booking, product.publicTitle, request.guestEmail, null, request.embedOrigin) };
      }
      if (ipWindow) await countCheckoutIpAttempt(client, ipWindow);
      return { kind: "started", booking: startResult(placed.booking, product.publicTitle, request.guestEmail, null, request.embedOrigin) };
    });
    if (outcome.kind === "rate-limited") {
      throw new GuestCheckoutError("RATE_LIMITED", {
        retryAfterSeconds: outcome.retryAfterSeconds,
        rateLimitReason: "checkout-ip-10m",
      });
    }
    return outcome.booking;
  }

  /**
   * The payment return page's "Back to {host}" link: the origin kept with the EMBED booking whose Checkout
   * Session this is, only right after the request (`maxAgeSeconds`, two hours by default) and only while the
   * booking is paid, under payment review or still an active hold. Otherwise null (a SITE booking, an unknown
   * Session, no origin kept, erased data, an expired or cancelled booking, an old request), so a Session ID
   * alone cannot keep a link on the return page. Read only; anything that is not a Checkout Session ID is null
   * without touching the database.
   */
  async findEmbedReturnOrigin(checkoutSessionRef: string, options: { readonly maxAgeSeconds?: number } = {}): Promise<string | null> {
    const maxAgeSeconds = options.maxAgeSeconds ?? 7_200;
    if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds < 1) throw new StoreValidationError("maxAgeSeconds must be a positive integer.");
    if (typeof checkoutSessionRef !== "string" || !CHECKOUT_SESSION_ID.test(checkoutSessionRef)) return null;
    const result = await this.#pool.query<DbRow>(
      `SELECT g.embed_origin
         FROM booking_guests g
         JOIN bookings b ON b.provider_id = g.provider_id AND b.id = g.booking_id
        WHERE g.checkout_session_ref = $1 AND g.sales_channel = 'EMBED' AND g.embed_origin IS NOT NULL
          AND g.created_at > clock_timestamp() - make_interval(secs => $2)
          AND (b.status IN ('CONFIRMED','PAYMENT_REVIEW') OR (b.status = 'HOLD' AND b.hold_expires_at > clock_timestamp()))
        LIMIT 1`,
      [checkoutSessionRef, maxAgeSeconds],
    );
    const origin = result.rows[0]?.embed_origin;
    return typeof origin === "string" ? origin : null;
  }

  /**
   * Records the Stripe Checkout Session of a held guest booking, once. The same session again changes
   * nothing; another session, or a booking that is no longer an active hold, is a StoreConflictError.
   */
  async attachCheckoutSession(publicBookingId: string, sessionRef: string, requireOpenPublication = false): Promise<void> {
    if (typeof publicBookingId !== "string" || !UUID.test(publicBookingId)) throw new StoreValidationError("publicBookingId must be a UUID.");
    if (typeof sessionRef !== "string" || !SESSION_REF.test(sessionRef)) throw new StoreValidationError("sessionRef is invalid.");
    const located = await this.#pool.query<DbRow>("SELECT provider_id FROM bookings WHERE public_booking_id=$1::uuid", [publicBookingId]);
    if (!located.rows[0]) throw new StoreNotFoundError("guest booking");
    const providerId = String(located.rows[0].provider_id);
    await withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, providerId);
      const found = await client.query<DbRow>(
        `SELECT g.provider_id, g.booking_id, g.checkout_session_ref,g.approval_status,b.status,b.product_id,b.seller_snapshot,
                b.hold_expires_at > clock_timestamp() AS hold_active
           FROM booking_guests g
           JOIN bookings b ON b.provider_id=g.provider_id AND b.id=g.booking_id
          WHERE b.public_booking_id=$1::uuid
          FOR UPDATE OF g`,
        [publicBookingId],
      );
      const row = found.rows[0];
      if (row === undefined) throw new StoreNotFoundError("guest booking");
      const seller = row.seller_snapshot as Record<string, unknown>;
      const managedApproval = isNihoPlatformApprovalSale(seller);
      if (requireOpenPublication) await assertManagedBookingPublicationOpen(client, providerId, String(row.product_id));
      if (row.checkout_session_ref === sessionRef) {
        if (managedApproval && row.status === "HOLD" && row.hold_active === true && row.approval_status === "APPROVED") {
          await enqueueManagedPaymentReady(client, { providerId, publicBookingId });
        }
        return;
      }
      if (row.checkout_session_ref !== null) throw new StoreConflictError("Another Checkout Session is already attached to this booking.");
      if (row.status !== "HOLD" || row.hold_active !== true) throw new StoreConflictError("Only an active hold can take a Checkout Session.");
      if ((seller.acceptanceMode === "APPROVAL" && row.approval_status !== "APPROVED")
        || (seller.acceptanceMode !== "APPROVAL" && row.approval_status !== null)) {
        throw new StoreConflictError("The booking is not authorized to take a Checkout Session.");
      }
      if (seller.acceptanceMode === "APPROVAL") await assertManagedBookingPublicationOpen(client, providerId, String(row.product_id));
      if (Number.isSafeInteger(seller.salesPlanRevision)) {
        const plan = await client.query<DbRow>(
          `SELECT current_revision,phase FROM experience_product_sales_plan_states
            WHERE provider_id=$1 AND product_id=$2 FOR SHARE`, [providerId, row.product_id],
        );
        if (plan.rows[0]?.phase !== "ACTIVE" || Number(plan.rows[0]?.current_revision) !== seller.salesPlanRevision) {
          throw new StoreConflictError("The booking sales-plan revision is no longer accepting Checkout Sessions.");
        }
      }
      await client.query(
        "UPDATE booking_guests SET checkout_session_ref=$3 WHERE provider_id=$1 AND booking_id=$2",
        [row.provider_id, row.booking_id, sessionRef],
      );
      if (managedApproval) await enqueueManagedPaymentReady(client, { providerId, publicBookingId });
    });
  }

  /** Plan cutover explicitly expires an unpaid hold after Stripe confirms that its old Session is expired. */
  async expireGuestHoldForSalesPlanSwitch(actor: HostActor, publicBookingId: string, sessionRef: string): Promise<boolean> {
    if (!UUID.test(publicBookingId) || !SESSION_REF.test(sessionRef)) throw new StoreValidationError("The Checkout hold reference is invalid.");
    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, actor.providerId);
      await requireMembership(client, actor, ["OWNER"]);
      const found = await client.query<DbRow>(
        `SELECT b.id,b.occurrence_id,b.status,g.checkout_session_ref
           FROM bookings b JOIN booking_guests g ON g.provider_id=b.provider_id AND g.booking_id=b.id
          WHERE b.provider_id=$1 AND b.public_booking_id=$2::uuid FOR UPDATE OF b,g`,
        [actor.providerId, publicBookingId],
      );
      const row = found.rows[0];
      if (!row) throw new StoreNotFoundError("guest booking");
      if (row.status !== "HOLD" || row.checkout_session_ref !== sessionRef) return false;
      await client.query("UPDATE bookings SET status='EXPIRED',updated_at=clock_timestamp() WHERE provider_id=$1 AND id=$2", [actor.providerId, row.id]);
      await enqueueCalendarRecalculation(client, { providerId: actor.providerId, aggregateType: "schedule_occurrence",
        aggregateId: String(row.occurrence_id), cause: "booking_hold_released" });
      return true;
    });
  }

  /**
   * Gives back the seats of a guest's hold whose Stripe Checkout Session ended unpaid (#285 slice 4): under
   * the provider inventory lock, a booking still HOLD whose recorded Session (booking_guests) is this one
   * becomes EXPIRED and its occurrence is recalculated. Anything else changes nothing: the same event again,
   * a booking already expired, confirmed, under payment review or cancelled, a Session other than the one
   * recorded (or none). Each event is recorded once in stripe_webhook_events, as confirmBookingPayment
   * records payments, with the outcome EXPIRED or IGNORED (migration 0026). A payment that still arrives for
   * the released hold goes to PAYMENT_REVIEW there, never taking the seats again. StoreNotFoundError when
   * the booking does not exist; StoreConflictError when the event's account is not the booking's seller or
   * its ID was recorded for another booking.
   */
  async releaseGuestHold(input: ReleaseGuestHoldInput): Promise<GuestHoldRelease> {
    if (typeof input.publicBookingId !== "string" || !UUID.test(input.publicBookingId)) throw new StoreValidationError("publicBookingId must be a UUID.");
    if (typeof input.checkoutSessionRef !== "string" || !SESSION_REF.test(input.checkoutSessionRef)) throw new StoreValidationError("checkoutSessionRef is invalid.");
    assertNonEmptyText(input.connectedAccountId, "connectedAccountId", 256);
    assertNonEmptyText(input.stripeEventId, "stripeEventId", 256);
    if (!ENDED_SESSION_EVENTS.has(input.stripeEventType)) throw new StoreValidationError("stripeEventType must end a Checkout Session unpaid.");
    assertCanonicalInstant(input.eventOccurredAtUtc, "eventOccurredAtUtc");
    const located = await this.#pool.query<DbRow>("SELECT provider_id FROM bookings WHERE public_booking_id=$1::uuid", [input.publicBookingId]);
    if (located.rows[0] === undefined) throw new StoreNotFoundError("booking");
    const providerId = String(located.rows[0].provider_id);

    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, providerId);
      // The lock confirmBookingPayment takes for the same event ID.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1))", [input.stripeEventId]);
      const found = await client.query<DbRow>(
        `SELECT id, ${BOOKING_COLUMNS} FROM bookings
          WHERE provider_id=$1 AND public_booking_id=$2::uuid FOR UPDATE`,
        [providerId, input.publicBookingId],
      );
      const row = found.rows[0];
      if (row === undefined) throw new StoreNotFoundError("booking");
      const booking = bookingFromRow(row);
      if (booking.sellerSnapshot.stripeConnectAccountRef !== input.connectedAccountId) {
        throw new StoreConflictError("Stripe event account does not match the booking seller snapshot.");
      }
      const recorded = await client.query<DbRow>(
        `SELECT event_id FROM stripe_webhook_events
          WHERE event_id=$1 AND provider_id=$2 AND booking_id=$3`,
        [input.stripeEventId, providerId, row.id],
      );
      if (recorded.rows[0] !== undefined) return { status: booking.status, released: false, duplicateEvent: true };

      const guest = await client.query<DbRow>(
        "SELECT checkout_session_ref FROM booking_guests WHERE provider_id=$1 AND booking_id=$2",
        [providerId, row.id],
      );
      const release = booking.status === "HOLD" && guest.rows[0]?.checkout_session_ref === input.checkoutSessionRef;
      const inserted = await client.query<DbRow>(
        `INSERT INTO stripe_webhook_events
           (event_id, provider_id, event_type, booking_id, occurred_at, outcome)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT DO NOTHING RETURNING event_id`,
        [input.stripeEventId, providerId, input.stripeEventType, row.id, input.eventOccurredAtUtc, release ? "EXPIRED" : "IGNORED"],
      );
      // Under the event lock, an ID that is taken but not for this booking belongs to another one.
      if (inserted.rows[0] === undefined) throw new StoreConflictError("Stripe event ID is already used outside this booking scope.");
      const managedApproval = isNihoPlatformApprovalSale(booking.sellerSnapshot);
      const mailRef = { providerId, publicBookingId: booking.publicBookingId };
      // An asynchronous payment can fail after the hold already lapsed. Its signed event still
      // belongs to this attached Session, and is the first definitive failure for the guest.
      if (managedApproval && input.stripeEventType === "checkout.session.async_payment_failed"
        && (release || booking.status === "EXPIRED") && !booking.stripePaymentRef
        && guest.rows[0]?.checkout_session_ref === input.checkoutSessionRef) {
        await enqueueManagedPaymentFailed(client, mailRef);
      }
      if (!release) return { status: booking.status, released: false, duplicateEvent: false };

      await client.query(
        "UPDATE bookings SET status='EXPIRED', updated_at=clock_timestamp() WHERE provider_id=$1 AND id=$2",
        [providerId, row.id],
      );
      await enqueueCalendarRecalculation(client, {
        providerId, aggregateType: "schedule_occurrence", aggregateId: booking.occurrenceId, cause: "booking_hold_released",
      });
      if (managedApproval && input.stripeEventType === "checkout.session.expired") {
        await expediteManagedRequestExpiry(client, mailRef);
      }
      return { status: "EXPIRED", released: true, duplicateEvent: false };
    });
  }

  /**
   * Blanks the guest's name, address, phone, note, answers and UTM of bookings whose occurrence ended
   * (a cancelled one: was cancelled) before `endedBefore` (never after now), at most `limit` per call;
   * returns how many were erased. A payment still under review keeps its guest. The owner decided
   * (2026-10-31, #285) one year, as NIHO's data inventory does; the job that calls this with
   * now − 1 year comes with the mail worker (#285 slice 5). A booking whose refund is not settled (Stripe
   * has not answered, or it failed and support has not closed it) or whose "Ask to cancel" is still open
   * keeps its guest too (#285 slice 7); with the guest go the host's cancellation note and support's words
   * to the guest, and the booking's messages with the host (its thread, #285 slice 6b). Disputes join the
   * exclusion when they exist.
   */
  async eraseGuestData(options: { readonly endedBefore: string; readonly limit?: number }): Promise<number> {
    assertCanonicalInstant(options.endedBefore, "endedBefore");
    const limit = options.limit ?? 1_000;
    if (!Number.isInteger(limit) || limit < 1 || limit > 5_000) throw new StoreValidationError("limit must be from 1 to 5000.");
    const result = await this.#pool.query<DbRow>(
      `WITH due AS (
         SELECT g.provider_id, g.booking_id
           FROM booking_guests g
           JOIN bookings b ON b.provider_id=g.provider_id AND b.id=g.booking_id
          WHERE g.pii_erased_at IS NULL
            AND b.status <> 'PAYMENT_REVIEW'
            AND NOT EXISTS (
              SELECT 1 FROM booking_refunds r
               WHERE r.provider_id = b.provider_id AND r.booking_id = b.id
                 AND (r.status IN ('REQUESTED', 'PENDING') OR (r.status = 'FAILED' AND r.closed_at IS NULL)))
            AND NOT EXISTS (
              SELECT 1 FROM booking_cancellation_requests q
               WHERE q.provider_id = b.provider_id AND q.booking_id = b.id AND q.status = 'OPEN')
            AND CASE WHEN b.status = 'CANCELLED' THEN COALESCE(b.cancelled_at, (b.occurrence_snapshot->>'endUtc')::timestamptz)
                     ELSE (b.occurrence_snapshot->>'endUtc')::timestamptz END
                < LEAST($1::timestamptz, clock_timestamp())
          ORDER BY g.provider_id, g.booking_id
          LIMIT $2
          FOR UPDATE OF g SKIP LOCKED
       )
       , erased AS (
         UPDATE booking_guests g
            SET guest_name=NULL, guest_email=NULL, guest_email_key=NULL, guest_phone=NULL, note=NULL,
                mail_suppressed_at=NULL, mail_suppression_classification=NULL,
                answers=NULL, utm=NULL, embed_origin=NULL, pii_erased_at=clock_timestamp()
           FROM due
          WHERE g.provider_id=due.provider_id AND g.booking_id=due.booking_id
          RETURNING g.provider_id, g.booking_id
       ), notes AS (
         UPDATE bookings b SET cancellation_note=NULL
           FROM erased e
          WHERE b.provider_id=e.provider_id AND b.id=e.booking_id AND b.cancellation_note IS NOT NULL
       ), messages AS (
         UPDATE booking_cancellation_requests q SET decline_message=NULL
           FROM erased e
          WHERE q.provider_id=e.provider_id AND q.booking_id=e.booking_id AND q.decline_message IS NOT NULL
       ), support_case_memos AS (
         -- Admin-only free text may contain guest details too; clear it at the booking's existing PII deadline.
         UPDATE experience_support_cases c SET internal_memo=NULL,revision=revision+1,updated_at=clock_timestamp()
           FROM erased e
          WHERE c.provider_id=e.provider_id AND c.booking_id=e.booking_id AND c.internal_memo IS NOT NULL
       ), feedback AS (
         DELETE FROM guest_mail_delivery_feedback f
          USING erased e
          WHERE f.provider_id=e.provider_id AND f.booking_id=e.booking_id
          RETURNING 1
       ), threads AS (
         -- The booking's messages with the host (#285 slice 6b): the thread and every message go (ON DELETE CASCADE).
         DELETE FROM guest_question_threads t
          USING erased e
          WHERE t.provider_id=e.provider_id AND t.booking_id=e.booking_id
       )
       SELECT count(*)::int AS erased FROM erased`,
      [options.endedBefore, limit],
    );
    return Number(result.rows[0]?.erased ?? 0);
  }
}
