import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import Stripe from "stripe";
import { salesKindOf } from "@niho-experience/experience-store/sales-kind";
import type { AgentPayoutCommand, BookingRecord, RefundSubmission, SettlementTransferCommand, StripeRefundAnswer, StripeRefundStatus, StripeSettlementEvidence, SupportPayoutCommand } from "@niho-experience/experience-store";

const STRIPE_MINIMUM_EXPIRY_SECONDS = 30 * 60;
const STRIPE_MAXIMUM_EXPIRY_SECONDS = 24 * 60 * 60;
const DEFAULT_HOLD_SAFETY_MARGIN_SECONDS = 60;
const MAXIMUM_AMOUNT = 9_999_999_999;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONNECTED_ACCOUNT_ID = /^acct_[A-Za-z0-9]{8,}$/;
const EVENT_ID = /^evt_[A-Za-z0-9]{8,}$/;
const PAYMENT_INTENT_ID = /^pi_[A-Za-z0-9]{8,}$/;
const CHECKOUT_SESSION_ID = /^cs_[A-Za-z0-9_]{1,250}$/;
const REFUND_ID = /^(re|pyr)_[A-Za-z0-9_]{1,250}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REFUND_STATUSES: ReadonlySet<string> = new Set(["pending", "requires_action", "succeeded", "failed", "canceled"]);
const REFUND_EVENTS: ReadonlySet<string> = new Set(["refund.created", "refund.updated", "refund.failed"]);
const FAILURE_CODE = /^[a-z0-9_]{1,80}$/;
const CURRENCY = /^[A-Z]{3}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL = /[\u0000-\u001F\u007F]/;

export type PaymentsStripeClient = Pick<Stripe, "checkout" | "webhooks" | "refunds">;
export type SettlementStripeClient = Pick<Stripe, "accounts" | "paymentIntents" | "charges" | "balanceTransactions" | "applicationFees" | "refunds" | "transfers">;

export interface CreateDirectCheckoutInput {
  readonly booking: Readonly<BookingRecord>;
  /**
   * A trusted, server-calculated fee in the currency's minor unit. A booking whose pricing snapshot fixes
   * the fee (`platformFee`, every guest booking) is charged that fee: leave this out, or pass the same
   * amount. A guest booking without the snapshot is refused.
   */
  readonly applicationFeeAmount?: number;
  /** An allowlisted server configuration value, such as https://experience.example. */
  readonly returnOrigin: string;
  /** A trusted local path. Query parameters are allowed; fragments and cross-origin URLs are not. */
  readonly returnPath: string;
  /** Where Stripe sends a guest who leaves Checkout: a trusted local path on returnOrigin, as returnPath. */
  readonly cancelPath?: string;
  /** Set a locale explicitly for localized flows; `auto` follows the guest's browser language. */
  readonly locale?: "auto" | "ja";
  /** Prefills Stripe's email field. Never put it in metadata; leave it out once the guest data is erased. */
  readonly customerEmail?: string;
  readonly platformStripeKey?: string;
  readonly stripe?: PaymentsStripeClient;
  /** Injectable clock for deterministic tests. */
  readonly now?: Date;
  readonly holdSafetyMarginSeconds?: number;
}

export interface DirectCheckoutResult {
  readonly checkoutSessionId: string;
  readonly checkoutUrl: string;
}

export interface PlatformAccountSummary {
  readonly id: string;
  readonly chargesEnabled: boolean;
  readonly detailsSubmitted: boolean;
  readonly country: string | null;
  readonly defaultCurrency: string | null;
}

/** Verifies that the dedicated key belongs to the configured platform itself. */
export async function retrievePlatformAccount(input: {
  readonly expectedAccountId: string;
  readonly platformStripeKey?: string;
  readonly stripe?: Pick<Stripe, "accounts">;
}): Promise<PlatformAccountSummary> {
  if (!CONNECTED_ACCOUNT_ID.test(input.expectedAccountId)) throw new ExperiencePaymentsValidationError("The configured platform account ID is malformed.");
  const stripe = accountsClient(input.platformStripeKey, input.stripe);
  // `retrieveCurrent` is deliberately used instead of retrieving an arbitrary
  // Connect account by ID: the configured ID must identify the account that
  // owns this dedicated secret key.
  const account = await stripe.accounts.retrieveCurrent();
  if (account.id !== input.expectedAccountId) throw new ExperiencePaymentsValidationError("The Stripe key does not belong to the configured platform account.");
  return {
    id: account.id, chargesEnabled: account.charges_enabled === true, detailsSubmitted: account.details_submitted === true,
    country: account.country ?? null, defaultCurrency: account.default_currency?.toUpperCase() ?? null,
  };
}

/** Identify an early dispute when the PaymentIntent has not yet been linked to a booking. */
export async function isManagedPlatformPaymentIntent(input: {
  readonly paymentIntentId: string;
  readonly platformStripeKey: string;
}): Promise<boolean> {
  if (!PAYMENT_INTENT_ID.test(input.paymentIntentId)) throw new ExperiencePaymentsValidationError("The platform PaymentIntent ID is malformed.");
  const stripe = resolveSettlementStripeClient(input.platformStripeKey, undefined);
  const paymentIntent = await stripe.paymentIntents.retrieve(input.paymentIntentId);
  if (paymentIntent.id !== input.paymentIntentId) throw new ExperiencePaymentsValidationError("Stripe returned a different PaymentIntent.");
  return paymentIntent.metadata?.source === "niho-experience-platform";
}

export interface RetrieveDirectCheckoutInput {
  /** The booking the Session was created for; its seller's account holds the Session. */
  readonly booking: Readonly<Pick<BookingRecord, "publicBookingId" | "sellerSnapshot">>;
  readonly checkoutSessionId: string;
  readonly platformStripeKey?: string;
  readonly stripe?: PaymentsStripeClient;
}

/** Checkout's complete status also covers a payment still processing. */
export type RetrievedDirectCheckout =
  | { readonly status: "open"; readonly checkoutUrl: string }
  | { readonly status: "complete" }
  | { readonly status: "expired" };

export type RetrievedPlatformCheckout = Exclude<RetrievedDirectCheckout, { status: "open" }>
  | { readonly status: "open"; readonly checkoutUrl: string; readonly expiresAtUtc: string };

export interface VerifyDirectCheckoutWebhookInput {
  /** Exact, unparsed bytes received from Stripe. */
  readonly rawBody: Uint8Array;
  readonly stripeSignature: string;
  readonly endpointSecret: string;
  readonly platformStripeKey?: string;
  readonly stripe?: PaymentsStripeClient;
}

export interface VerifyPlatformCheckoutWebhookInput extends VerifyDirectCheckoutWebhookInput {
  readonly expectedPlatformAccountId: string;
}

export interface VerifiedPlatformDisputeEvent {
  readonly eventId: string;
  readonly eventType: "charge.dispute.created" | "charge.dispute.updated" | "charge.dispute.closed";
  readonly eventOccurredAtUtc: string;
  readonly platformAccountId: string;
  readonly stripeDisputeRef: string;
  readonly paymentIntentRef: string;
  readonly amount: number;
  readonly currency: string;
  readonly status: "NEEDS_RESPONSE" | "UNDER_REVIEW" | "WON" | "LOST" | "WARNING_CLOSED";
}

export type VerifiedPlatformEvent = VerifiedDirectCheckoutEvent | VerifiedPlatformDisputeEvent;

/** A paid Session: Experience Store's confirmBookingPayment takes it. */
export interface VerifiedDirectCheckoutPaidEvent {
  readonly eventId: string;
  readonly eventType: "checkout.session.completed" | "checkout.session.async_payment_succeeded";
  readonly eventOccurredAtUtc: string;
  readonly connectedAccountId: string;
  readonly publicBookingId: string;
  readonly paymentIntentRef: string;
  readonly amountTotal: number;
  /** Uppercase ISO currency, matching Experience Store snapshots. */
  readonly currency: string;
}

/**
 * A Session that ended unpaid (#285 slice 4): it expired, or its delayed payment failed. Experience Store's
 * GuestBookingRepository.releaseGuestHold takes it. It has no payment fields.
 */
export interface VerifiedDirectCheckoutEndedEvent {
  readonly eventId: string;
  readonly eventType: "checkout.session.expired" | "checkout.session.async_payment_failed";
  readonly eventOccurredAtUtc: string;
  readonly connectedAccountId: string;
  readonly publicBookingId: string;
  readonly checkoutSessionId: string;
}

/**
 * A refund this service made (#285 slice 7): its metadata names the booking and our refund. Experience Store's
 * BookingCancellations.applyRefundEvent takes it. A refund made elsewhere (the Dashboard, NIHO) is not one.
 */
export interface VerifiedRefundEvent {
  readonly eventId: string;
  readonly eventType: "refund.created" | "refund.updated" | "refund.failed";
  readonly eventOccurredAtUtc: string;
  readonly connectedAccountId: string;
  readonly publicBookingId: string;
  /** Ours (booking_refunds.id). */
  readonly refundId: string;
  readonly stripeRefundRef: string;
  readonly paymentIntentRef: string;
  readonly amount: number;
  /** Uppercase ISO currency. */
  readonly currency: string;
  readonly status: StripeRefundStatus;
  /** Stripe's failure_reason when it failed; null otherwise. */
  readonly failureCode: string | null;
}

export type VerifiedDirectCheckoutEvent = VerifiedDirectCheckoutPaidEvent | VerifiedDirectCheckoutEndedEvent | VerifiedRefundEvent;

/** Tells the kinds apart (each kind's eventType is a union, so comparing it narrows only one way). */
export function isEndedCheckoutEvent(event: VerifiedDirectCheckoutEvent | VerifiedAccountUpdatedEvent): event is VerifiedDirectCheckoutEndedEvent {
  return event.eventType === "checkout.session.expired" || event.eventType === "checkout.session.async_payment_failed";
}

export function isRefundEvent(event: VerifiedDirectCheckoutEvent | VerifiedAccountUpdatedEvent): event is VerifiedRefundEvent {
  return REFUND_EVENTS.has(event.eventType);
}

export interface SubmitBookingRefundInput {
  /** What BookingCancellations returned: every field comes from the stored booking and refund. */
  readonly refund: RefundSubmission;
  readonly platformStripeKey?: string;
  readonly stripe?: PaymentsStripeClient;
}

export class ExperiencePaymentsValidationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ExperiencePaymentsValidationError";
  }
}

/** The hold ends too soon for a Checkout Session (Stripe's 30-minute minimum plus the safety margin). */
export class ExperiencePaymentsHoldTooShortError extends ExperiencePaymentsValidationError {
  constructor() {
    super("The booking hold must remain valid beyond Stripe's 30-minute minimum plus the safety margin.");
    this.name = "ExperiencePaymentsHoldTooShortError";
  }
}

function resolveStripeClient(
  platformStripeKey: string | undefined,
  injected: PaymentsStripeClient | undefined,
): PaymentsStripeClient {
  if (injected !== undefined && platformStripeKey !== undefined) {
    throw new ExperiencePaymentsValidationError("Provide either platformStripeKey or stripe, not both.");
  }
  if (injected !== undefined) return injected;
  if (platformStripeKey === undefined || platformStripeKey.trim().length === 0) {
    throw new ExperiencePaymentsValidationError("A platform Stripe key or injected Stripe client is required.");
  }
  return new Stripe(platformStripeKey);
}

function resolveSettlementStripeClient(key: string | undefined, injected: SettlementStripeClient | undefined): SettlementStripeClient {
  if (injected !== undefined && key !== undefined) throw new ExperiencePaymentsValidationError("Provide either platformStripeKey or stripe, not both.");
  if (injected !== undefined) return injected;
  if (typeof key !== "string" || key.trim().length === 0) throw new ExperiencePaymentsValidationError("A platform Stripe key or injected Stripe client is required.");
  return new Stripe(key);
}

function assertPositiveAmount(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAXIMUM_AMOUNT) {
    throw new ExperiencePaymentsValidationError(`${field} must be a positive safe integer in minor currency units.`);
  }
}

function assertBookingForCheckout(booking: Readonly<BookingRecord>): void {
  if (!UUID_V4.test(booking.publicBookingId)) {
    throw new ExperiencePaymentsValidationError("booking.publicBookingId must be a UUID v4.");
  }
  if (booking.status !== "HOLD") {
    throw new ExperiencePaymentsValidationError("Only a held booking can start Checkout.");
  }
  if (!CONNECTED_ACCOUNT_ID.test(booking.sellerSnapshot.stripeConnectAccountRef)) {
    throw new ExperiencePaymentsValidationError("The booking seller snapshot has an invalid connected account reference.");
  }
  assertPositiveAmount(booking.pricingSnapshot.unitAmount, "booking.pricingSnapshot.unitAmount");
  assertPositiveAmount(booking.pricingSnapshot.totalAmount, "booking.pricingSnapshot.totalAmount");
  if (!CURRENCY.test(booking.pricingSnapshot.currency)) {
    throw new ExperiencePaymentsValidationError("The booking pricing snapshot currency must be three uppercase letters.");
  }
  if (
    !Number.isInteger(booking.pricingSnapshot.seats) ||
    booking.pricingSnapshot.seats <= 0 ||
    booking.pricingSnapshot.seats !== booking.seats ||
    booking.occurrenceSnapshot.seats !== booking.seats
  ) {
    throw new ExperiencePaymentsValidationError("The booking seat count does not match its snapshots.");
  }
  if (!Number.isSafeInteger(expectedSnapshotTotal(booking)) || expectedSnapshotTotal(booking) !== booking.pricingSnapshot.totalAmount) {
    throw new ExperiencePaymentsValidationError("The booking pricing snapshot total is inconsistent.");
  }
}

/** unitAmount × seats, or for a guest booking (#285) adults at unitAmount plus children at their own price. */
function expectedSnapshotTotal(booking: Readonly<BookingRecord>): number {
  const pricing = booking.pricingSnapshot;
  const breakdown = pricing.breakdown;
  if (breakdown === undefined) return pricing.unitAmount * pricing.seats;
  const { adultCount, childCount, childUnitAmount } = breakdown;
  const minimumChargeableParticipants = booking.pricingSnapshot.bookingTerms?.minimumChargeableParticipants
    ?? breakdown.minimumChargeableParticipants ?? 1;
  if (
    !Number.isInteger(adultCount) || !Number.isInteger(childCount) || adultCount < 0 || childCount < 0 ||
    adultCount + childCount !== pricing.seats || (childCount > 0 && childUnitAmount === null) ||
    (childUnitAmount !== null && (!Number.isSafeInteger(childUnitAmount) || childUnitAmount < 0)) ||
    !Number.isInteger(minimumChargeableParticipants) || minimumChargeableParticipants < 1
  ) {
    return Number.NaN;
  }
  return Math.max(
    pricing.unitAmount * adultCount + (childUnitAmount ?? 0) * childCount,
    pricing.unitAmount * minimumChargeableParticipants,
  );
}

function checkoutExpiry(
  booking: Readonly<BookingRecord>,
  now: Date,
  holdSafetyMarginSeconds: number,
): number {
  const nowMilliseconds = now.getTime();
  const holdExpiresMilliseconds = Date.parse(booking.holdExpiresAtUtc);
  if (!Number.isFinite(nowMilliseconds) || !Number.isFinite(holdExpiresMilliseconds)) {
    throw new ExperiencePaymentsValidationError("Checkout time and hold expiry must be valid instants.");
  }
  if (!Number.isSafeInteger(holdSafetyMarginSeconds) || holdSafetyMarginSeconds <= 0) {
    throw new ExperiencePaymentsValidationError("holdSafetyMarginSeconds must be a positive safe integer.");
  }

  const nowSeconds = Math.floor(nowMilliseconds / 1_000);
  const beforeHoldSeconds = Math.floor(holdExpiresMilliseconds / 1_000) - holdSafetyMarginSeconds;
  const expiresAt = Math.min(beforeHoldSeconds, nowSeconds + STRIPE_MAXIMUM_EXPIRY_SECONDS);
  if (expiresAt < nowSeconds + STRIPE_MINIMUM_EXPIRY_SECONDS) throw new ExperiencePaymentsHoldTooShortError();
  if (expiresAt * 1_000 >= holdExpiresMilliseconds) {
    throw new ExperiencePaymentsValidationError("Checkout must expire before the booking hold.");
  }
  return expiresAt;
}

function trustedOrigin(returnOrigin: string): URL {
  let origin: URL;
  try {
    origin = new URL(returnOrigin);
  } catch (error) {
    throw new ExperiencePaymentsValidationError("returnOrigin must be an absolute URL.", { cause: error });
  }
  const isLocalHttp = origin.protocol === "http:" && (origin.hostname === "localhost" || origin.hostname === "127.0.0.1");
  if (origin.protocol !== "https:" && !isLocalHttp) {
    throw new ExperiencePaymentsValidationError("returnOrigin must use HTTPS (HTTP is allowed only for localhost).");
  }
  if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
    throw new ExperiencePaymentsValidationError("returnOrigin must contain only a trusted origin.");
  }
  return origin;
}

/** A local path (returnPath or cancelPath) on the trusted origin. */
function trustedUrl(origin: URL, path: string, field: "returnPath" | "cancelPath"): string {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new ExperiencePaymentsValidationError(`${field} must be a same-origin absolute path.`);
  }

  let url: URL;
  try {
    url = new URL(path, origin);
  } catch (error) {
    throw new ExperiencePaymentsValidationError(`${field} is invalid.`, { cause: error });
  }
  if (url.origin !== origin.origin || url.hash) {
    throw new ExperiencePaymentsValidationError(`${field} must stay on the trusted origin and contain no fragment.`);
  }
  return url.href;
}

/**
 * The fee fixed in the booking's pricing snapshot (guest bookings, #285), or for a booking without one the
 * caller's trusted amount. Either way at least 1 and below the total, as Stripe requires.
 */
function applicationFee(booking: Readonly<BookingRecord>, requested: number | undefined): number {
  const snapshot = booking.pricingSnapshot.platformFee;
  let fee: number;
  if (snapshot !== undefined) {
    assertPositiveAmount(snapshot.amount, "booking.pricingSnapshot.platformFee.amount");
    if (requested !== undefined && requested !== snapshot.amount) {
      throw new ExperiencePaymentsValidationError("applicationFeeAmount must equal the booking's platform fee snapshot.");
    }
    fee = snapshot.amount;
  } else if (booking.pricingSnapshot.breakdown !== undefined) {
    throw new ExperiencePaymentsValidationError("A guest booking must carry its platform fee snapshot.");
  } else if (requested === undefined) {
    throw new ExperiencePaymentsValidationError("applicationFeeAmount is required for a booking without a platform fee snapshot.");
  } else {
    assertPositiveAmount(requested, "applicationFeeAmount");
    fee = requested;
  }
  if (fee >= booking.pricingSnapshot.totalAmount) {
    throw new ExperiencePaymentsValidationError("applicationFeeAmount must be less than the booking total.");
  }
  return fee;
}

/** The guest's address for Stripe's own email field. The message never repeats the value. */
function checkoutEmail(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length < 3 || value.length > 254 || !EMAIL.test(value) || CONTROL.test(value)) {
    throw new ExperiencePaymentsValidationError("customerEmail must be an email address.");
  }
  return value;
}

function snapshotTitle(booking: Readonly<BookingRecord>): string {
  const occurrence = booking.occurrenceSnapshot;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(occurrence.localDate) || !/^\d{2}:\d{2}$/.test(occurrence.localStartTime)) {
    throw new ExperiencePaymentsValidationError("The booking occurrence snapshot has an invalid local date or time.");
  }
  return `Experience booking — ${occurrence.localDate} ${occurrence.localStartTime}`;
}

/**
 * Creates a Stripe-hosted, card-only Checkout Session as a Direct charge.
 * All charge-defining fields, the application fee included, come from the immutable booking snapshots.
 * The idempotency key is the booking's, so calling again for the same booking returns the same Session.
 */
export async function createDirectCheckout(input: CreateDirectCheckoutInput): Promise<DirectCheckoutResult> {
  assertBookingForCheckout(input.booking);
  const applicationFeeAmount = applicationFee(input.booking, input.applicationFeeAmount);
  const customerEmail = checkoutEmail(input.customerEmail);

  const stripe = resolveStripeClient(input.platformStripeKey, input.stripe);
  const expiresAt = checkoutExpiry(
    input.booking,
    input.now ?? new Date(),
    input.holdSafetyMarginSeconds ?? DEFAULT_HOLD_SAFETY_MARGIN_SECONDS,
  );
  const origin = trustedOrigin(input.returnOrigin);
  const successUrl = trustedUrl(origin, input.returnPath, "returnPath");
  const cancelUrl = input.cancelPath === undefined ? undefined : trustedUrl(origin, input.cancelPath, "cancelPath");
  const bookingId = input.booking.publicBookingId.toLowerCase();
  const session = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      locale: input.locale ?? "auto",
      payment_method_types: ["card"],
      success_url: successUrl,
      ...(cancelUrl === undefined ? {} : { cancel_url: cancelUrl }),
      ...(customerEmail === undefined ? {} : { customer_email: customerEmail }),
      expires_at: expiresAt,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: input.booking.pricingSnapshot.currency.toLowerCase(),
            unit_amount: input.booking.pricingSnapshot.totalAmount,
            product_data: { name: snapshotTitle(input.booking) },
          },
        },
      ],
      metadata: { source: "niho-experience", booking_id: bookingId },
      ...sellerSubmitText(input.booking, input.locale),
      payment_intent_data: {
        application_fee_amount: applicationFeeAmount,
        metadata: { source: "niho-experience", booking_id: bookingId },
      },
    },
    {
      stripeAccount: input.booking.sellerSnapshot.stripeConnectAccountRef,
      idempotencyKey: `experience-checkout:${bookingId}`,
    },
  );

  if (session.id.length === 0 || session.url === null || session.url.length === 0) {
    throw new ExperiencePaymentsValidationError("Stripe returned a Checkout Session without a redirect URL.");
  }
  return { checkoutSessionId: session.id, checkoutUrl: session.url };
}

/** PLATFORM charge: deliberately no Stripe-Account option and no application_fee_amount. */
export async function createPlatformCheckout(input: Omit<CreateDirectCheckoutInput, "applicationFeeAmount">): Promise<DirectCheckoutResult> {
  assertBookingForCheckout(input.booking);
  // MANAGED_20 (NIHO sells) and AGENT_15 (the host sells, NIHO takes the payment as its agent, #725): the same platform charge.
  // NIHO_SUPPORT_15 (#507) takes payment as NIHO's sale. The host's monthly reward uses its own ledger, so the charge has no transfer group.
  // A PLATFORM booking that matches none of these plans is refused.
  const kind = input.booking.sellerSnapshot.chargeMode === "PLATFORM" ? salesKindOf(input.booking.sellerSnapshot) : null;
  if (kind !== "MANAGED_20" && kind !== "AGENT_15" && kind !== "NIHO_SUPPORT_15") {
    throw new ExperiencePaymentsValidationError("The booking is not a managed platform charge.");
  }
  const customerEmail = checkoutEmail(input.customerEmail);
  const stripe = resolveStripeClient(input.platformStripeKey, input.stripe);
  const expiresAt = checkoutExpiry(input.booking, input.now ?? new Date(), input.holdSafetyMarginSeconds ?? DEFAULT_HOLD_SAFETY_MARGIN_SECONDS);
  const origin = trustedOrigin(input.returnOrigin);
  const successUrl = trustedUrl(origin, input.returnPath, "returnPath");
  const cancelUrl = input.cancelPath === undefined ? undefined : trustedUrl(origin, input.cancelPath, "cancelPath");
  const bookingId = input.booking.publicBookingId.toLowerCase();
  const session = await stripe.checkout.sessions.create({
    mode: "payment", locale: input.locale ?? "auto", success_url: successUrl,
    ...(cancelUrl === undefined ? {} : { cancel_url: cancelUrl }),
    ...(customerEmail === undefined ? {} : { customer_email: customerEmail }), expires_at: expiresAt,
    line_items: [{ quantity: 1, price_data: { currency: input.booking.pricingSnapshot.currency.toLowerCase(),
      unit_amount: input.booking.pricingSnapshot.totalAmount, product_data: { name: snapshotTitle(input.booking) } } }],
    metadata: { source: "niho-experience-platform", booking_id: bookingId },
    payment_intent_data: {
      metadata: { source: "niho-experience-platform", booking_id: bookingId },
      // The payout (3b-2) finds the payment by this group; the prefix is not the settlement's.
      ...(kind === "AGENT_15" ? { transfer_group: `niho-experience-agent-payout:${bookingId}` } : {}),
    },
    ...(kind === "AGENT_15" ? { custom_text: { submit: { message: agentSubmitMessage(input.booking, input.locale) } } }
      : sellerSubmitText(input.booking, input.locale)),
  }, { idempotencyKey: `experience-platform-checkout:${bookingId}` });
  if (!session.id || !session.url) throw new ExperiencePaymentsValidationError("Stripe returned a Checkout Session without a redirect URL.");
  return { checkoutSessionId: session.id, checkoutUrl: platformCheckoutUrl(session.url) };
}

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const SUBMIT_MESSAGE_LIMIT = 1200;

function cleanSubmitName(value: string | undefined): string {
  return (value ?? "").replace(CONTROL_CHARACTERS, " ").replace(/\s+/g, " ").trim();
}

function sellerSubmitText(booking: Readonly<BookingRecord>, locale: CreateDirectCheckoutInput["locale"]): Pick<Stripe.Checkout.SessionCreateParams, "custom_text"> {
  const snapshot = booking.sellerSnapshot;
  // The public host names are fixed in new booking snapshots. Existing bookings keep their original Stripe create parameters on retry.
  if (!snapshot.providerDisplayName && !snapshot.providerDisplayNameEn) return {};
  const office = salesKindOf(snapshot) === "NIHO_SUPPORT_15";
  if (!office && !(snapshot.salesPlan === "INDEPENDENT_10" && snapshot.chargeMode === "CONNECT_DIRECT" && snapshot.feeBasisPoints === 1000)) return {};
  const seller = cleanSubmitName(snapshot.displayName).replace(/[\[\]]/g, (character) => character === "[" ? "［" : "］");
  if (!seller) throw new ExperiencePaymentsValidationError("The booking has no seller name.");
  const message = locale === "ja"
    ? `販売者は${seller}です。${office ? "予約に関するご相談はNIHO事務局が承ります。" : "予約に関するご相談はホストが承ります。"}`
    : `${seller} is the seller. ${office ? "NIHO support handles questions about this booking." : "Your host handles questions about this booking."}`;
  return { custom_text: { submit: { message: message.length <= SUBMIT_MESSAGE_LIMIT ? message : `${message.slice(0, SUBMIT_MESSAGE_LIMIT - 1)}…` } } };
}

/** Stripe shows this beside the pay button: who the seller is, and who takes the payment for it (代理受領, #725). */
function agentSubmitMessage(booking: Readonly<BookingRecord>, locale: "auto" | "ja" | undefined): string {
  const seller = cleanSubmitName(booking.sellerSnapshot.displayName);
  const agent = cleanSubmitName(booking.sellerSnapshot.receivingAgentName);
  if (seller.length === 0 || agent.length === 0) throw new ExperiencePaymentsValidationError("The agent-sales booking has no seller or receiving party name.");
  const message = locale === "ja"
    ? `販売者：${seller}。お支払いは${agent}が販売者に代わって受け取ります。`
    : `Seller: ${seller}. Your payment is received by ${agent} on the seller's behalf.`;
  return message.length > SUBMIT_MESSAGE_LIMIT ? `${message.slice(0, SUBMIT_MESSAGE_LIMIT - 1)}…` : message;
}

function platformCheckoutUrl(value: string): string {
  let url: URL;
  try { url = new URL(value); }
  catch { throw new ExperiencePaymentsValidationError("Stripe returned an invalid Checkout URL."); }
  if (url.protocol !== "https:" || url.hostname !== "checkout.stripe.com" || url.username || url.password) {
    throw new ExperiencePaymentsValidationError("Stripe returned an untrusted Checkout URL.");
  }
  return url.href;
}

export async function retrievePlatformCheckout(input: RetrieveDirectCheckoutInput): Promise<RetrievedPlatformCheckout> {
  if (input.booking.sellerSnapshot.chargeMode !== "PLATFORM" || !CHECKOUT_SESSION_ID.test(input.checkoutSessionId)) {
    throw new ExperiencePaymentsValidationError("The platform Checkout input is invalid.");
  }
  const stripe = resolveStripeClient(input.platformStripeKey, input.stripe);
  const session = await stripe.checkout.sessions.retrieve(input.checkoutSessionId);
  if (session.id !== input.checkoutSessionId || session.metadata?.source !== "niho-experience-platform"
    || session.metadata?.booking_id !== input.booking.publicBookingId.toLowerCase()) {
    throw new ExperiencePaymentsValidationError("The Checkout Session belongs to another booking or source.");
  }
  if (session.status === "complete") return { status: "complete" };
  if (session.status === "open") {
    if (!session.url || !Number.isSafeInteger(session.expires_at) || session.expires_at <= 0) {
      throw new ExperiencePaymentsValidationError("Stripe returned an open Checkout Session without a URL or expiry.");
    }
    return { status: "open", checkoutUrl: platformCheckoutUrl(session.url), expiresAtUtc: new Date(session.expires_at * 1000).toISOString() };
  }
  return { status: "expired" };
}

export async function expirePlatformCheckout(input: RetrieveDirectCheckoutInput): Promise<"expired" | "paid" | "unknown"> {
  if (input.booking.sellerSnapshot.chargeMode !== "PLATFORM" || !CHECKOUT_SESSION_ID.test(input.checkoutSessionId)) {
    throw new ExperiencePaymentsValidationError("The platform Checkout input is invalid.");
  }
  const stripe = resolveStripeClient(input.platformStripeKey, input.stripe);
  const existing = await stripe.checkout.sessions.retrieve(input.checkoutSessionId);
  if (existing.metadata?.source !== "niho-experience-platform" || existing.metadata.booking_id !== input.booking.publicBookingId.toLowerCase()) {
    throw new ExperiencePaymentsValidationError("The Checkout Session belongs to another booking or source.");
  }
  if (existing.payment_status === "paid" || existing.status === "complete") return "paid";
  if (existing.status === "expired") return "expired";
  try {
    const expired = await stripe.checkout.sessions.expire(input.checkoutSessionId);
    return expired.status === "expired" ? "expired" : "unknown";
  } catch {
    const after = await stripe.checkout.sessions.retrieve(input.checkoutSessionId);
    if (after.payment_status === "paid" || after.status === "complete") return "paid";
    if (after.status === "expired") return "expired";
    return "unknown";
  }
}

/** Direct charge cutover: expires the Session on its original connected account. */
export async function expireDirectCheckout(input: RetrieveDirectCheckoutInput): Promise<"expired" | "paid" | "unknown"> {
  if (input.booking.sellerSnapshot.chargeMode === "PLATFORM" || !CHECKOUT_SESSION_ID.test(input.checkoutSessionId)) {
    throw new ExperiencePaymentsValidationError("The Direct Checkout input is invalid.");
  }
  const account = input.booking.sellerSnapshot.stripeConnectAccountRef;
  if (!CONNECTED_ACCOUNT_ID.test(account)) throw new ExperiencePaymentsValidationError("The booking connected account is invalid.");
  const stripe = resolveStripeClient(input.platformStripeKey, input.stripe);
  const options = { stripeAccount: account };
  const existing = await stripe.checkout.sessions.retrieve(input.checkoutSessionId, undefined, options);
  if (existing.metadata?.source !== "niho-experience" || existing.metadata.booking_id !== input.booking.publicBookingId.toLowerCase()) {
    throw new ExperiencePaymentsValidationError("The Checkout Session belongs to another booking or source.");
  }
  if (existing.payment_status === "paid" || existing.status === "complete") return "paid";
  if (existing.status === "expired") return "expired";
  try {
    const expired = await stripe.checkout.sessions.expire(input.checkoutSessionId, undefined, options);
    return expired.status === "expired" ? "expired" : "unknown";
  } catch {
    const after = await stripe.checkout.sessions.retrieve(input.checkoutSessionId, undefined, options);
    if (after.payment_status === "paid" || after.status === "complete") return "paid";
    if (after.status === "expired") return "expired";
    return "unknown";
  }
}

/**
 * Reads back the Checkout Session created for a booking, on the seller's account, so a repeated request
 * returns the same Session even after the hold is too short for a new one. A Session of another booking
 * is refused.
 */
export async function retrieveDirectCheckout(input: RetrieveDirectCheckoutInput): Promise<RetrievedDirectCheckout> {
  if (typeof input.checkoutSessionId !== "string" || !CHECKOUT_SESSION_ID.test(input.checkoutSessionId)) {
    throw new ExperiencePaymentsValidationError("checkoutSessionId is malformed.");
  }
  const stripe = resolveStripeClient(input.platformStripeKey, input.stripe);
  const session = await stripe.checkout.sessions.retrieve(input.checkoutSessionId, undefined, {
    stripeAccount: input.booking.sellerSnapshot.stripeConnectAccountRef,
  });
  if (session.id !== input.checkoutSessionId || session.metadata?.booking_id !== input.booking.publicBookingId.toLowerCase()) {
    throw new ExperiencePaymentsValidationError("The Checkout Session belongs to another booking.");
  }
  if (session.status === "complete") return { status: "complete" };
  if (session.status === "open" && typeof session.url === "string" && session.url.length > 0) return { status: "open", checkoutUrl: session.url };
  return { status: "expired" };
}

function assertRefundSubmission(refund: RefundSubmission): void {
  if (typeof refund?.refundId !== "string" || !UUID.test(refund.refundId)) throw new ExperiencePaymentsValidationError("refund.refundId must be a UUID.");
  if (typeof refund.publicBookingId !== "string" || !UUID_V4.test(refund.publicBookingId)) throw new ExperiencePaymentsValidationError("refund.publicBookingId must be a UUID v4.");
  if (typeof refund.connectedAccountId !== "string" || !CONNECTED_ACCOUNT_ID.test(refund.connectedAccountId)) throw new ExperiencePaymentsValidationError("refund.connectedAccountId is malformed.");
  if (typeof refund.stripePaymentRef !== "string" || !PAYMENT_INTENT_ID.test(refund.stripePaymentRef)) throw new ExperiencePaymentsValidationError("refund.stripePaymentRef is malformed.");
  assertPositiveAmount(refund.amount, "refund.amount");
  if (typeof refund.currency !== "string" || !CURRENCY.test(refund.currency)) throw new ExperiencePaymentsValidationError("refund.currency must be three uppercase letters.");
  if (refund.kind !== "FULL" && refund.kind !== "PARTIAL") throw new ExperiencePaymentsValidationError("refund.kind must be FULL or PARTIAL.");
  // Stripe returns the proportional part of NIHO's application fee on both full and partial refunds.
  if (refund.chargeMode === "PLATFORM" ? refund.refundApplicationFee !== false : refund.refundApplicationFee !== true) {
    throw new ExperiencePaymentsValidationError("refundApplicationFee does not match the booking charge mode.");
  }
}

function refundStatusOf(value: unknown): StripeRefundStatus {
  if (value === null || value === undefined) return "pending";
  if (typeof value !== "string" || !REFUND_STATUSES.has(value)) throw new ExperiencePaymentsValidationError("The refund status is unknown.");
  return value as StripeRefundStatus;
}

function failureCodeOf(value: unknown): string | null {
  return typeof value === "string" && FAILURE_CODE.test(value) ? value : null;
}

/** Stripe refused the request for good (a 4xx that is not a conflict or a limit): sending it again changes nothing. */
function definitiveRefusal(error: unknown): string | null {
  const type = (error as { type?: unknown } | null)?.type;
  if (type !== "StripeInvalidRequestError" && type !== "StripePermissionError") return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && FAILURE_CODE.test(code) ? code : type === "StripePermissionError" ? "permission_denied" : "invalid_request";
}

/**
 * Sends one refund to Stripe on the seller's account (Direct charge) for the booking's PaymentIntent (#285 slice 7).
 * It looks for the refund at Stripe first (by our refund ID in its metadata), so sending it again, also after
 * Stripe's idempotency keys expired, never makes a second refund; otherwise it creates it with our refund ID as the
 * idempotency key. NIHO's fee goes back with every refund, in proportion to it (refund_application_fee). Returns Stripe's answer for
 * BookingCancellations.recordRefundSubmission: accepted (with Stripe's status; pending is not done), or refused for
 * good. Any other failure (network, Stripe's 5xx, a limit, a conflict) throws: the refund stays requested and is
 * sent again later.
 */
export async function submitBookingRefund(input: SubmitBookingRefundInput): Promise<StripeRefundAnswer> {
  const refund = input.refund;
  assertRefundSubmission(refund);
  const stripe = resolveStripeClient(input.platformStripeKey, input.stripe);
  const options = refund.chargeMode === "PLATFORM" ? {} : { stripeAccount: refund.connectedAccountId };
  const existing = await stripe.refunds.list({ payment_intent: refund.stripePaymentRef, limit: 100 }, options);
  const found = existing.data.find((item) => item.metadata?.refund_id === refund.refundId);
  let created: Stripe.Refund;
  if (found) {
    created = found;
  } else {
    try {
      created = await stripe.refunds.create(
        {
          payment_intent: refund.stripePaymentRef,
          amount: refund.amount,
          ...(refund.chargeMode === "PLATFORM" ? {} : { refund_application_fee: refund.refundApplicationFee }),
          metadata: { source: refund.chargeMode === "PLATFORM" ? "niho-experience-platform" : "niho-experience", booking_id: refund.publicBookingId.toLowerCase(), refund_id: refund.refundId.toLowerCase() },
        },
        { ...options, idempotencyKey: `experience-refund:${refund.refundId.toLowerCase()}` },
      );
    } catch (error) {
      const refused = definitiveRefusal(error);
      if (refused !== null) return { kind: "rejected", failureCode: refused };
      throw error;
    }
  }
  if (typeof created.id !== "string" || !REFUND_ID.test(created.id)) throw new ExperiencePaymentsValidationError("Stripe returned a refund without a valid ID.");
  if (created.amount !== refund.amount) throw new ExperiencePaymentsValidationError("Stripe returned a refund of another amount.");
  return { kind: "accepted", stripeRefundRef: created.id, status: refundStatusOf(created.status), failureCode: failureCodeOf(created.failure_reason) };
}

export interface ReadBookingSettlementInput {
  readonly publicBookingId: string;
  readonly connectedAccountId: string;
  readonly paymentIntentId: string;
  readonly expectedGrossAmount: number;
  readonly expectedCurrency: string;
  readonly platformStripeKey?: string;
  readonly stripe?: SettlementStripeClient;
}

export interface StripeSettlementRefund {
  readonly stripeRefundRef: string;
  readonly internalRefundId: string | null;
  readonly amount: number;
  readonly currency: string;
  readonly status: "succeeded" | "pending" | "requires_action" | "failed" | "canceled" | "unknown";
}

function positiveOrZero(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new ExperiencePaymentsValidationError(`${field} is invalid.`);
  return value;
}

function stripeReference(value: unknown, prefix: string, field: string): string {
  const id = typeof value === "string" ? value : asRecord(value, field).id;
  if (typeof id !== "string" || !id.startsWith(prefix) || id.length < 12 || id.length > 256) throw new ExperiencePaymentsValidationError(`${field} is missing or malformed.`);
  return id;
}

function feePayerFromAccount(account: Stripe.Account): StripeSettlementEvidence["feePayer"] {
  const payer = account.controller?.fees?.payer;
  if (payer === "account" || payer === "application_custom" || payer === "application_express") return "ACCOUNT";
  if (payer === "application") return "APPLICATION";
  // Stripe's Accounts v1 Standard accounts use account-level fee collection for direct charges. Some older
  // Standard accounts omit controller.fees.payer from the response, so use the documented account type only
  // when the payer field itself is absent; preserve unknown explicit values for review.
  if (payer == null && account.type === "standard") return "ACCOUNT";
  return null;
}

/**
 * Reads actual fee and refund totals for an Experience direct charge. Unknown fee-payer/account/snapshot combinations
 * are returned as review issues; this function never estimates Stripe's fee from a percentage.
 */
export async function readBookingSettlement(input: ReadBookingSettlementInput): Promise<StripeSettlementEvidence> {
  if (typeof input.publicBookingId !== "string" || !UUID_V4.test(input.publicBookingId)) throw new ExperiencePaymentsValidationError("publicBookingId is malformed.");
  if (typeof input.connectedAccountId !== "string" || !CONNECTED_ACCOUNT_ID.test(input.connectedAccountId)) throw new ExperiencePaymentsValidationError("connectedAccountId is malformed.");
  if (typeof input.paymentIntentId !== "string" || !PAYMENT_INTENT_ID.test(input.paymentIntentId)) throw new ExperiencePaymentsValidationError("paymentIntentId is malformed.");
  assertPositiveAmount(input.expectedGrossAmount, "expectedGrossAmount");
  if (typeof input.expectedCurrency !== "string" || !CURRENCY.test(input.expectedCurrency)) throw new ExperiencePaymentsValidationError("expectedCurrency is malformed.");
  const stripe = resolveSettlementStripeClient(input.platformStripeKey, input.stripe);
  const options = { stripeAccount: input.connectedAccountId };
  const account = await stripe.accounts.retrieve(input.connectedAccountId);
  const payer = feePayerFromAccount(account);
  const issueCodes: string[] = [];
  if (!payer) issueCodes.push("fee_payer_unknown");
  const intent = await stripe.paymentIntents.retrieve(input.paymentIntentId, { expand: ["latest_charge.balance_transaction", "latest_charge.application_fee"] }, options);
  if (intent.id !== input.paymentIntentId || (intent.metadata?.booking_id && intent.metadata.booking_id !== input.publicBookingId.toLowerCase())) issueCodes.push("payment_intent_mismatch");
  const latest = intent.latest_charge;
  if (latest === null) {
    return {
      connectedAccountId: input.connectedAccountId,
      currency: input.expectedCurrency,
      grossAmount: input.expectedGrossAmount,
      chargeRef: null,
      balanceTransactionRef: null,
      applicationFeeRef: null,
          feePayer: payer,
      processingFeeAmount: null,
          processingFeeCurrency: null,
      applicationFeeAmount: null,
      applicationFeeRefunded: null,
      successfulRefundAmount: 0,
      pendingRefundAmount: 0,
          refunds: [],
          refundHistoryTruncated: false,
      issueCode: issueCodes[0] ?? null,
    };
  }
  const charge = typeof latest === "string"
    ? await stripe.charges.retrieve(latest, { expand: ["balance_transaction", "application_fee"] }, options)
    : latest;
  const chargeRef = stripeReference(charge.id, "ch_", "charge.id");
  if (charge.payment_intent && stripeReference(charge.payment_intent, "pi_", "charge.payment_intent") !== input.paymentIntentId) issueCodes.push("payment_intent_mismatch");
  const currency = typeof charge.currency === "string" ? charge.currency.toUpperCase() : input.expectedCurrency;
  const grossAmount = positiveOrZero(charge.amount, "charge.amount");
  if (grossAmount !== input.expectedGrossAmount) issueCodes.push("gross_amount_mismatch");
  if (currency !== input.expectedCurrency) issueCodes.push("currency_mismatch");
  let balanceTransaction: Stripe.BalanceTransaction | null = null;
  if (charge.balance_transaction) {
    balanceTransaction = typeof charge.balance_transaction === "string"
      ? await stripe.balanceTransactions.retrieve(charge.balance_transaction, {}, options)
      : charge.balance_transaction;
  }
  let appFee: Stripe.ApplicationFee | null = null;
  if (charge.application_fee) {
    appFee = typeof charge.application_fee === "string"
      ? await stripe.applicationFees.retrieve(charge.application_fee)
      : charge.application_fee;
  } else {
    // Direct-charge Application Fees belong to the platform account, and some connected-account Charge reads omit
    // the application_fee reference. Resolve by the verified Charge ID on the platform key instead of treating it
    // as missing or guessing the fee/refund amount.
    const listed = await stripe.applicationFees.list({ charge: chargeRef, limit: 2 });
    if (listed.has_more || listed.data.length > 1) {
      issueCodes.push("application_fee_reference_ambiguous");
    } else if (listed.data.length === 1) {
      const candidate = listed.data[0]!;
      if (candidate.charge && stripeReference(candidate.charge, "ch_", "application_fee.charge") === chargeRef) {
        appFee = candidate;
      } else {
        issueCodes.push("application_fee_charge_mismatch");
      }
    }
  }
  const applicationFeeRef = appFee ? stripeReference(appFee.id, "fee_", "application_fee.id") : null;
  const applicationFeeAmount = appFee ? positiveOrZero(appFee.amount, "application_fee.amount") : null;
  const applicationFeeRefunded = appFee ? positiveOrZero(appFee.amount_refunded, "application_fee.amount_refunded") : null;
  if (applicationFeeAmount === null || applicationFeeAmount <= 0) issueCodes.push("application_fee_missing");
  if (applicationFeeAmount !== null && applicationFeeRefunded !== null && applicationFeeRefunded > applicationFeeAmount) issueCodes.push("application_fee_refund_mismatch");
  const refunds: StripeSettlementRefund[] = [];
  let startingAfter: string | undefined;
  let refundHistoryTruncated = false;
  for (let page = 0; page < 100; page += 1) {
    const result = await stripe.refunds.list({ payment_intent: input.paymentIntentId, limit: 100, ...(startingAfter ? { starting_after: startingAfter } : {}) }, options);
    for (const refund of result.data) {
      const status = refund.status === "succeeded" || refund.status === "pending" || refund.status === "requires_action"
        || refund.status === "failed" || refund.status === "canceled" ? refund.status : "unknown";
      if (status === "unknown") issueCodes.push("refund_status_unknown");
      const currency = typeof refund.currency === "string" ? refund.currency.toUpperCase() : "";
      if (currency !== input.expectedCurrency) issueCodes.push("refund_currency_mismatch");
      const metadataId = refund.metadata?.refund_id;
      const internalRefundId = typeof metadataId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(metadataId)
        ? metadataId.toLowerCase() : null;
      refunds.push({
        stripeRefundRef: stripeReference(refund.id, "re_", "refund.id"),
        internalRefundId,
        amount: positiveOrZero(refund.amount, "refund.amount"),
        currency,
        status,
      });
    }
    if (!result.has_more) break;
    const last = result.data.at(-1)?.id;
    if (page === 99 || !last || last === startingAfter) {
      refundHistoryTruncated = true;
      break;
    }
    startingAfter = last;
  }
  if (refundHistoryTruncated) issueCodes.push("refund_history_truncated");
  const refundStatusesKnown = refunds.every((refund) => refund.status !== "unknown");
  const successfulRefundAmount = refundHistoryTruncated || !refundStatusesKnown ? null
    : refunds.reduce((total, refund) => total + (refund.status === "succeeded" ? refund.amount : 0), 0);
  const pendingRefundAmount = refundHistoryTruncated || !refundStatusesKnown ? null
    : refunds.reduce((total, refund) => total + (refund.status === "pending" || refund.status === "requires_action" ? refund.amount : 0), 0);
  let processingFeeAmount: number | null = null;
  const processingFeeCurrency = balanceTransaction && typeof balanceTransaction.currency === "string"
    ? balanceTransaction.currency.toUpperCase() : null;
  if (balanceTransaction) {
    const totalFee = positiveOrZero(balanceTransaction.fee, "balance_transaction.fee");
    const details = balanceTransaction.fee_details;
    if (!Array.isArray(details)) {
      issueCodes.push("processing_fee_breakdown_missing");
    } else {
      let detailTotal = 0;
      let applicationFeeDetailTotal = 0;
      let processingFeeDetailTotal = 0;
      let validBreakdown = true;
      for (const [index, detail] of details.entries()) {
        const amount = positiveOrZero(detail.amount, `balance_transaction.fee_details.${index}.amount`);
        const detailCurrency = typeof detail.currency === "string" ? detail.currency.toUpperCase() : "";
        detailTotal += amount;
        if (!Number.isSafeInteger(detailTotal) || detailCurrency !== processingFeeCurrency) {
          issueCodes.push("processing_fee_breakdown_mismatch");
          validBreakdown = false;
        }
        if (detail.type === "application_fee") {
          applicationFeeDetailTotal += amount;
        } else if (detail.type === "stripe_fee" || detail.type === "payment_method_passthrough_fee" || detail.type === "tax") {
          // Stripe's transaction-level tax on its fees is part of the observed processing cost, including
          // after a refund. Use the charged amount; never infer a tax rate or include our Application Fee.
          processingFeeDetailTotal += amount;
        } else {
          // Unknown fee categories (for example withheld taxes) need an explicit settlement policy.
          issueCodes.push("processing_fee_type_unknown");
          validBreakdown = false;
        }
      }
      if (detailTotal !== totalFee || applicationFeeAmount === null || applicationFeeDetailTotal !== applicationFeeAmount) {
        issueCodes.push("processing_fee_breakdown_mismatch");
        validBreakdown = false;
      }
      if (!Number.isSafeInteger(processingFeeDetailTotal)) {
        issueCodes.push("processing_fee_breakdown_mismatch");
        validBreakdown = false;
      }
      if (validBreakdown) processingFeeAmount = processingFeeDetailTotal;
    }
  }
  const balanceTransactionRef = balanceTransaction ? stripeReference(balanceTransaction.id, "txn_", "balance_transaction.id") : null;
  if (processingFeeAmount !== null && processingFeeCurrency !== input.expectedCurrency) issueCodes.push("processing_fee_currency_mismatch");
  return {
    connectedAccountId: input.connectedAccountId,
    currency,
    grossAmount,
    chargeRef,
    balanceTransactionRef,
    applicationFeeRef,
    feePayer: payer,
    processingFeeAmount,
    processingFeeCurrency,
    applicationFeeAmount,
    applicationFeeRefunded,
    successfulRefundAmount,
    pendingRefundAmount,
    refunds,
    refundHistoryTruncated,
    issueCode: issueCodes[0] ?? null,
  };
}

export interface SubmitSettlementTransferInput {
  readonly command: SettlementTransferCommand;
  readonly platformStripeKey?: string;
  readonly stripe?: SettlementStripeClient;
  readonly now?: Date;
}

export type SettlementTransferAnswer =
  | { readonly kind: "transferred"; readonly stripeTransferRef: string }
  | { readonly kind: "already_transferred"; readonly stripeTransferRef: string }
  | { readonly kind: "unknown" }
  | { readonly kind: "retryable_failed"; readonly issueCode: string }
  | { readonly kind: "review_required"; readonly issueCode: string };

/**
 * Finds a previous transfer before creating one. An unknown outcome may reuse its same idempotency key inside Stripe's
 * retention window; after that, the stable transfer group is the reconciliation evidence and blind resubmission stops.
 */
export async function submitSettlementTransfer(input: SubmitSettlementTransferInput): Promise<SettlementTransferAnswer> {
  const command = input.command;
  if (!UUID.test(command.commandId) || !UUID_V4.test(command.publicBookingId) || !CONNECTED_ACCOUNT_ID.test(command.destinationAccountId)
    || !Number.isSafeInteger(command.amount) || command.amount <= 0 || !CURRENCY.test(command.currency.toUpperCase())
    || command.transferGroup !== `niho-experience-settlement:${command.publicBookingId}`) throw new ExperiencePaymentsValidationError("Settlement transfer command is malformed.");
  const stripe = resolveSettlementStripeClient(input.platformStripeKey, input.stripe);
  const found = await stripe.transfers.list({ transfer_group: command.transferGroup, limit: 100 });
  const groupTransfers = found.data.filter((transfer) => transfer.transfer_group === command.transferGroup);
  const matching = groupTransfers.filter((transfer) => transfer.metadata?.source === "niho-experience"
    && transfer.metadata?.booking_id === command.publicBookingId.toLowerCase());
  if (groupTransfers.length !== matching.length) return { kind: "review_required", issueCode: "settlement_transfer_group_occupied" };
  if (matching.length > 1) return { kind: "review_required", issueCode: "duplicate_settlement_transfers" };
  const previous = matching[0];
  if (previous) {
    const destination = stripeReference(previous.destination, "acct_", "transfer.destination");
    if (previous.amount !== command.amount || previous.currency.toLowerCase() !== command.currency.toLowerCase() || destination !== command.destinationAccountId || previous.transfer_group !== command.transferGroup) {
      return { kind: "review_required", issueCode: "settlement_transfer_mismatch" };
    }
    return { kind: "already_transferred", stripeTransferRef: stripeReference(previous.id, "tr_", "transfer.id") };
  }
  if (found.has_more) return { kind: "review_required", issueCode: "settlement_transfer_history_truncated" };
  if (command.status === "REVIEW_REQUIRED") return { kind: "review_required", issueCode: "settlement_transfer_review_required" };
  if (command.status === "TRANSFERRED") return { kind: "unknown" };
  const now = input.now ?? new Date();
  const commandAge = now.getTime() - Date.parse(command.createdAtUtc);
  if (!Number.isFinite(commandAge) || commandAge > 23 * 60 * 60 * 1000) return { kind: "review_required", issueCode: "settlement_transfer_idempotency_window_expired" };
  let transfer: Stripe.Transfer;
  try {
    transfer = await stripe.transfers.create({
      amount: command.amount,
      currency: command.currency.toLowerCase(),
      destination: command.destinationAccountId,
      transfer_group: command.transferGroup,
      metadata: { source: "niho-experience", booking_id: command.publicBookingId.toLowerCase(), settlement_command_id: command.commandId.toLowerCase() },
    }, { idempotencyKey: `experience-settlement:${command.commandId.toLowerCase()}` });
  } catch (error) {
    const refusal = definitiveRefusal(error);
    if (refusal === "balance_insufficient" || refusal === "insufficient_funds") {
      return { kind: "retryable_failed", issueCode: `settlement_transfer_${refusal}` };
    }
    if (refusal !== null) return { kind: "review_required", issueCode: `settlement_transfer_${refusal}` };
    throw error;
  }
  if (transfer.amount !== command.amount || transfer.currency.toLowerCase() !== command.currency.toLowerCase()
    || stripeReference(transfer.destination, "acct_", "transfer.destination") !== command.destinationAccountId) {
    return { kind: "review_required", issueCode: "settlement_transfer_mismatch" };
  }
  return { kind: "transferred", stripeTransferRef: stripeReference(transfer.id, "tr_", "transfer.id") };
}

/* ---------- 代理受領の送金 (#725, Epic #700 stage 3b-2) ---------- */

export type AgentPayoutStripeClient = Pick<Stripe, "paymentIntents" | "transfers">;

const AGENT_PAYOUT_GROUP_PREFIX = "niho-experience-agent-payout:";
const SETTLEMENT_GROUP_PREFIX = "niho-experience-settlement:";
const CHARGE_ID = /^(ch|py)_[A-Za-z0-9_]{8,250}$/;
const TRANSFER_ID = /^tr_[A-Za-z0-9_]{8,250}$/;
/** Stripe keeps an idempotency key for 24 hours; a transfer is created again with the same key only within this window. */
export const AGENT_PAYOUT_IDEMPOTENCY_WINDOW_MS = 23 * 60 * 60 * 1000;
/** Stripe's codes for "the destination cannot receive transfers" (its capability is not active). Not verified against a live account: see docs/host-payouts.md. */
const TRANSFER_CAPABILITY_REFUSALS: ReadonlySet<string> = new Set(["insufficient_capabilities_for_transfer", "transfers_not_allowed"]);
const BALANCE_REFUSALS: ReadonlySet<string> = new Set(["balance_insufficient", "insufficient_funds"]);

/**
 * The payout job's own Stripe client (Transfers, reversals, the Charge read) is bounded so that one row's worst case stays far inside its lease
 * (AGENT_PAYOUT_LIMITS.leaseSeconds = 300, extended right before the Stripe calls): a call is tried at most twice (1 retry) for 20 s each, about
 * 45 s with the wait between; a transfer is a list and a create (about 90 s at worst), a reversal a list and a create, and the lease
 * is 3 times that or more. The SDK's defaults (80 s, retries) could outlast a lease, and a transfer made while the office could already act on the row.
 */
export const AGENT_PAYOUT_STRIPE_TIMEOUT_MS = 20_000;
export const AGENT_PAYOUT_STRIPE_RETRIES = 1;
/** Calls of one row at worst (list, then create), each at most (retries + 1) tries of the timeout, plus a second each for the wait before a retry. */
export const AGENT_PAYOUT_ROW_WORST_CASE_MS = 2 * ((AGENT_PAYOUT_STRIPE_RETRIES + 1) * AGENT_PAYOUT_STRIPE_TIMEOUT_MS + AGENT_PAYOUT_STRIPE_RETRIES * 5_000);

function resolveAgentPayoutClient(key: string | undefined, injected: AgentPayoutStripeClient | undefined): AgentPayoutStripeClient {
  if (injected !== undefined && key !== undefined) throw new ExperiencePaymentsValidationError("Provide either platformStripeKey or stripe, not both.");
  if (injected !== undefined) return injected;
  if (typeof key !== "string" || key.trim().length === 0) throw new ExperiencePaymentsValidationError("A platform Stripe key or injected Stripe client is required.");
  return new Stripe(key, { timeout: AGENT_PAYOUT_STRIPE_TIMEOUT_MS, maxNetworkRetries: AGENT_PAYOUT_STRIPE_RETRIES });
}

export interface RetrieveAgentPayoutChargeInput {
  readonly paymentIntentId: string;
  readonly publicBookingId: string;
  readonly expectedAmount: number;
  /** What our own records say was refunded (succeeded refunds). A Charge refunded for more (say, from Stripe's Dashboard) is not sent from. */
  readonly knownRefundedAmount: number;
  /** How many disputes our ledger has for the booking, in any state (managed_booking_disputes). */
  readonly knownDisputeCount: number;
  readonly platformStripeKey?: string;
  readonly stripe?: AgentPayoutStripeClient;
}

export type AgentPayoutChargeCheck =
  | { readonly kind: "ok"; readonly chargeRef: string; readonly amount: number; readonly currency: string }
  | { readonly kind: "mismatch"; readonly issueCode: string };

/**
 * Reads the booking's payment from Stripe (never from a stored copy) and checks that it is the captured, succeeded, JPY payment of the
 * expected amount in the booking's transfer group. The Charge's ID is what the Transfer's source_transaction names.
 */
export async function retrieveAgentPayoutCharge(input: RetrieveAgentPayoutChargeInput): Promise<AgentPayoutChargeCheck> {
  if (!PAYMENT_INTENT_ID.test(input.paymentIntentId) || !UUID_V4.test(input.publicBookingId)) throw new ExperiencePaymentsValidationError("The payment or booking ID is malformed.");
  assertPositiveAmount(input.expectedAmount, "expectedAmount");
  if (!Number.isSafeInteger(input.knownRefundedAmount) || input.knownRefundedAmount < 0) throw new ExperiencePaymentsValidationError("knownRefundedAmount is malformed.");
  if (!Number.isSafeInteger(input.knownDisputeCount) || input.knownDisputeCount < 0) throw new ExperiencePaymentsValidationError("knownDisputeCount is malformed.");
  const stripe = resolveAgentPayoutClient(input.platformStripeKey, input.stripe);
  const intent = await stripe.paymentIntents.retrieve(input.paymentIntentId, { expand: ["latest_charge"] });
  if (intent.id !== input.paymentIntentId) return { kind: "mismatch", issueCode: "agent_payout_payment_mismatch" };
  const group = `${AGENT_PAYOUT_GROUP_PREFIX}${input.publicBookingId.toLowerCase()}`;
  const charge = intent.latest_charge;
  if (charge === null || charge === undefined || typeof charge === "string") return { kind: "mismatch", issueCode: "agent_payout_charge_missing" };
  if (intent.status !== "succeeded" || charge.status !== "succeeded" || charge.paid !== true || charge.captured === false) return { kind: "mismatch", issueCode: "agent_payout_charge_not_succeeded" };
  if (typeof charge.id !== "string" || !CHARGE_ID.test(charge.id)) return { kind: "mismatch", issueCode: "agent_payout_charge_missing" };
  const chargeIntent = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (chargeIntent !== input.paymentIntentId) return { kind: "mismatch", issueCode: "agent_payout_payment_mismatch" };
  if (charge.amount !== input.expectedAmount || String(charge.currency).toLowerCase() !== "jpy") return { kind: "mismatch", issueCode: "agent_payout_charge_amount_mismatch" };
  if (intent.transfer_group !== group || charge.transfer_group !== group) return { kind: "mismatch", issueCode: "agent_payout_transfer_group_mismatch" };
  // A dispute we have no row for yet, or a refund made outside this service: the office looks before anything is sent. Stripe's `disputed` stays true
  // after the dispute is decided, so it stops the payout only while our ledger knows of no dispute at all; with rows, the amount (lost disputes are
  // taken off, open ones hold the payout) is the ledger's calculation.
  if (charge.disputed === true && input.knownDisputeCount === 0) return { kind: "mismatch", issueCode: "agent_payout_charge_disputed" };
  if (!Number.isSafeInteger(charge.amount_refunded) || charge.amount_refunded > input.knownRefundedAmount) return { kind: "mismatch", issueCode: "agent_payout_charge_refunded_outside" };
  return { kind: "ok", chargeRef: charge.id, amount: charge.amount, currency: String(charge.currency).toUpperCase() };
}

export interface SubmitAgentPayoutTransferInput {
  readonly command: AgentPayoutCommand;
  readonly platformStripeKey?: string;
  readonly stripe?: AgentPayoutStripeClient;
  readonly now?: Date;
  /** false (the job is paused): only look the transfer up; when none is found, answer `unknown` and create nothing. Default true. */
  readonly create?: boolean;
}

export type AgentPayoutTransferAnswer =
  | { readonly kind: "transferred"; readonly stripeTransferRef: string }
  | { readonly kind: "already_transferred"; readonly stripeTransferRef: string }
  | { readonly kind: "unknown" }
  /** Stripe refused for want of the destination's transfers capability: nothing was sent. */
  | { readonly kind: "account_not_ready"; readonly issueCode: string }
  | { readonly kind: "review_required"; readonly issueCode: string };

/**
 * Sends the host's share as one Transfer funded by the booking's own Charge (source_transaction). It lists the booking's transfer group first: a
 * matching transfer there is the answer (an unknown result is looked up, never sent again); anything else in the group is for the office. A
 * transfer is created with the command's idempotency key only within 23 hours of the command; after that nothing is sent again by this function.
 * It never uses the settlement's group (niho-experience-settlement:).
 */
export async function submitAgentPayoutTransfer(input: SubmitAgentPayoutTransferInput): Promise<AgentPayoutTransferAnswer> {
  const command = input.command;
  if (typeof command.transferGroup === "string" && command.transferGroup.startsWith(SETTLEMENT_GROUP_PREFIX)) {
    throw new ExperiencePaymentsValidationError("An agent payout never uses the settlement's transfer group.");
  }
  if (!UUID.test(command.commandId) || !UUID.test(command.payoutId) || !UUID_V4.test(command.publicBookingId) || !CONNECTED_ACCOUNT_ID.test(command.destinationAccountId)
    || !CHARGE_ID.test(command.chargeRef) || !Number.isSafeInteger(command.amount) || command.amount <= 0 || command.amount > MAXIMUM_AMOUNT || command.currency !== "JPY"
    || command.transferGroup !== `${AGENT_PAYOUT_GROUP_PREFIX}${command.publicBookingId}`) throw new ExperiencePaymentsValidationError("Agent payout transfer command is malformed.");
  const stripe = resolveAgentPayoutClient(input.platformStripeKey, input.stripe);
  const bookingId = command.publicBookingId.toLowerCase();
  const found = await stripe.transfers.list({ transfer_group: command.transferGroup, limit: 100 });
  const groupTransfers = found.data.filter((transfer) => transfer.transfer_group === command.transferGroup);
  const matching = groupTransfers.filter((transfer) => transfer.metadata?.source === "niho-experience" && transfer.metadata?.purpose === "agent_payout"
    && transfer.metadata?.booking_id === bookingId);
  if (groupTransfers.length !== matching.length) return { kind: "review_required", issueCode: "agent_payout_group_occupied" };
  if (matching.length > 1) return { kind: "review_required", issueCode: "agent_payout_duplicate_transfers" };
  const previous = matching[0];
  if (previous) {
    if (previous.amount !== command.amount || previous.currency.toLowerCase() !== "jpy" || stripeReference(previous.destination, "acct_", "transfer.destination") !== command.destinationAccountId
      || previous.metadata?.payout_id !== command.payoutId.toLowerCase()) {
      return { kind: "review_required", issueCode: "agent_payout_transfer_mismatch" };
    }
    return { kind: "already_transferred", stripeTransferRef: stripeReference(previous.id, "tr_", "transfer.id") };
  }
  if (found.has_more) return { kind: "review_required", issueCode: "agent_payout_history_truncated" };
  if (input.create === false) return { kind: "unknown" };
  const commandAge = (input.now ?? new Date()).getTime() - Date.parse(command.createdAtUtc);
  if (!Number.isFinite(commandAge) || commandAge > AGENT_PAYOUT_IDEMPOTENCY_WINDOW_MS) return { kind: "review_required", issueCode: "agent_payout_idempotency_window_expired" };
  let transfer: Stripe.Transfer;
  try {
    transfer = await stripe.transfers.create({
      amount: command.amount,
      currency: "jpy",
      destination: command.destinationAccountId,
      source_transaction: command.chargeRef,
      transfer_group: command.transferGroup,
      metadata: { source: "niho-experience", purpose: "agent_payout", booking_id: bookingId, payout_id: command.payoutId.toLowerCase(), command_id: command.commandId.toLowerCase() },
    }, { idempotencyKey: `experience-agent-payout:${command.commandId.toLowerCase()}` });
  } catch (error) {
    const refusal = definitiveRefusal(error);
    if (refusal !== null && TRANSFER_CAPABILITY_REFUSALS.has(refusal)) return { kind: "account_not_ready", issueCode: `agent_payout_${refusal}` };
    if (refusal !== null) return { kind: "review_required", issueCode: `agent_payout_transfer_${refusal}` };
    throw error;
  }
  if (transfer.amount !== command.amount || transfer.currency.toLowerCase() !== "jpy"
    || stripeReference(transfer.destination, "acct_", "transfer.destination") !== command.destinationAccountId) {
    return { kind: "review_required", issueCode: "agent_payout_transfer_mismatch" };
  }
  const ref = stripeReference(transfer.id, "tr_", "transfer.id");
  if (!TRANSFER_ID.test(ref)) throw new ExperiencePaymentsValidationError("transfer.id is malformed.");
  return { kind: "transferred", stripeTransferRef: ref };
}

export interface ReverseAgentPayoutTransferInput {
  readonly transferRef: string;
  readonly adjustmentId: string;
  readonly amount: number;
  readonly platformStripeKey?: string;
  readonly stripe?: AgentPayoutStripeClient;
}

export type AgentPayoutReversalAnswer =
  | { readonly kind: "reversed"; readonly stripeReversalRef: string }
  /** The host's account has not enough balance to give it back: the amount waits for later payouts. */
  | { readonly kind: "insufficient_balance" }
  | { readonly kind: "review_required"; readonly issueCode: string };

/**
 * Takes back part of a sent transfer (a refund or a lost dispute that came later). It lists the transfer's reversals first and adopts the one
 * whose metadata names this adjustment; otherwise it creates one with the adjustment's idempotency key. An unknown failure throws (the caller keeps
 * the adjustment as unknown and looks it up next time).
 */
export async function reverseAgentPayoutTransfer(input: ReverseAgentPayoutTransferInput): Promise<AgentPayoutReversalAnswer> {
  if (!TRANSFER_ID.test(input.transferRef) || !UUID.test(input.adjustmentId)) throw new ExperiencePaymentsValidationError("The transfer or adjustment ID is malformed.");
  assertPositiveAmount(input.amount, "reversal amount");
  const stripe = resolveAgentPayoutClient(input.platformStripeKey, input.stripe);
  const adjustmentId = input.adjustmentId.toLowerCase();
  const listed = await stripe.transfers.listReversals(input.transferRef, { limit: 100 });
  const previous = listed.data.find((reversal) => reversal.metadata?.adjustment_id === adjustmentId);
  if (previous) {
    if (previous.amount !== input.amount) return { kind: "review_required", issueCode: "agent_payout_reversal_mismatch" };
    return { kind: "reversed", stripeReversalRef: stripeReference(previous.id, "trr_", "reversal.id") };
  }
  if (listed.has_more) return { kind: "review_required", issueCode: "agent_payout_reversal_history_truncated" };
  let reversal: Stripe.TransferReversal;
  try {
    reversal = await stripe.transfers.createReversal(input.transferRef, {
      amount: input.amount,
      metadata: { source: "niho-experience", purpose: "agent_payout_reversal", adjustment_id: adjustmentId },
    }, { idempotencyKey: `experience-agent-payout-reversal:${adjustmentId}` });
  } catch (error) {
    const refusal = definitiveRefusal(error);
    if (refusal !== null && BALANCE_REFUSALS.has(refusal)) return { kind: "insufficient_balance" };
    if (refusal !== null) return { kind: "review_required", issueCode: `agent_payout_reversal_${refusal}` };
    throw error;
  }
  if (reversal.amount !== input.amount) return { kind: "review_required", issueCode: "agent_payout_reversal_mismatch" };
  return { kind: "reversed", stripeReversalRef: stripeReference(reversal.id, "trr_", "reversal.id") };
}

function asRecord(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ExperiencePaymentsValidationError(`${field} is malformed.`);
  }
  return value as Record<string, unknown>;
}

function paymentIntentReference(value: unknown): string {
  const reference = typeof value === "string" ? value : asRecord(value, "payment_intent").id;
  if (typeof reference !== "string" || !PAYMENT_INTENT_ID.test(reference)) {
    throw new ExperiencePaymentsValidationError("payment_intent is missing or malformed.");
  }
  return reference;
}

interface CheckoutEventEnvelope {
  readonly eventId: string;
  readonly eventOccurredAtUtc: string;
  readonly connectedAccountId: string;
  readonly publicBookingId: string;
  readonly session: Record<string, unknown>;
}

/**
 * The checks every Checkout event of this service passes, whatever its type: the event ID, connected
 * account and time, a payment Session, and metadata naming one booking. null for another service's Session.
 */
function checkoutEventEnvelope(event: Stripe.Event): CheckoutEventEnvelope | null {
  if (!EVENT_ID.test(event.id)) {
    throw new ExperiencePaymentsValidationError("The Stripe event ID is malformed.");
  }
  if (event.account === undefined || !CONNECTED_ACCOUNT_ID.test(event.account)) {
    throw new ExperiencePaymentsValidationError("A valid connected account ID is required on the Stripe event.");
  }
  if (!Number.isSafeInteger(event.created) || event.created <= 0) {
    throw new ExperiencePaymentsValidationError("The Stripe event time is invalid.");
  }

  const session = asRecord(event.data.object, "checkout session");
  // The mark comes first: another service's Session on a shared connected account (a subscription Checkout
  // with no metadata, say) is not ours, whatever its mode, and must be ignored (204), never a 400 that Stripe retries.
  const metadataValue = session.metadata;
  if (metadataValue === null || typeof metadataValue !== "object" || Array.isArray(metadataValue) || (metadataValue as Record<string, unknown>).source !== "niho-experience") return null;
  if (session.object !== "checkout.session" || session.mode !== "payment") {
    throw new ExperiencePaymentsValidationError("The Stripe event does not contain a payment Checkout Session.");
  }

  const metadata = asRecord(session.metadata, "checkout session metadata");
  const metadataKeys = Object.keys(metadata);
  if (metadataKeys.length !== 2 || metadata.source !== "niho-experience" || typeof metadata.booking_id !== "string") {
    throw new ExperiencePaymentsValidationError("Checkout Session metadata is malformed.");
  }
  if (!UUID_V4.test(metadata.booking_id)) {
    throw new ExperiencePaymentsValidationError("Checkout Session booking_id must be a UUID v4.");
  }

  const eventDate = new Date(event.created * 1_000);
  if (!Number.isFinite(eventDate.getTime())) {
    throw new ExperiencePaymentsValidationError("The Stripe event time is invalid.");
  }
  return {
    eventId: event.id,
    eventOccurredAtUtc: eventDate.toISOString(),
    connectedAccountId: event.account,
    publicBookingId: metadata.booking_id.toLowerCase(),
    session,
  };
}

/** The checks every event of this service passes: its ID, connected account and time. */
function eventBasics(event: Stripe.Event): { eventId: string; eventOccurredAtUtc: string; connectedAccountId: string } {
  if (!EVENT_ID.test(event.id)) {
    throw new ExperiencePaymentsValidationError("The Stripe event ID is malformed.");
  }
  if (event.account === undefined || !CONNECTED_ACCOUNT_ID.test(event.account)) {
    throw new ExperiencePaymentsValidationError("A valid connected account ID is required on the Stripe event.");
  }
  if (!Number.isSafeInteger(event.created) || event.created <= 0) {
    throw new ExperiencePaymentsValidationError("The Stripe event time is invalid.");
  }
  return { eventId: event.id, eventOccurredAtUtc: new Date(event.created * 1_000).toISOString(), connectedAccountId: event.account };
}

/**
 * A refund event of this service (#285 slice 7): a Refund whose metadata says niho-experience and names the booking
 * and our refund, exactly. null for a refund made elsewhere (no such metadata): this service did not make it.
 */
function refundEvent(event: Stripe.Event, eventType: VerifiedRefundEvent["eventType"]): VerifiedRefundEvent | null {
  const basics = eventBasics(event);
  const refund = asRecord(event.data.object, "refund");
  if (refund.object !== "refund") throw new ExperiencePaymentsValidationError("The Stripe event does not contain a Refund.");
  const metadataValue = refund.metadata;
  if (metadataValue === null || typeof metadataValue !== "object" || Array.isArray(metadataValue) || (metadataValue as Record<string, unknown>).source !== "niho-experience") return null;
  const metadata = metadataValue as Record<string, unknown>;
  if (Object.keys(metadata).length !== 3 || typeof metadata.booking_id !== "string" || typeof metadata.refund_id !== "string") {
    throw new ExperiencePaymentsValidationError("Refund metadata is malformed.");
  }
  if (!UUID_V4.test(metadata.booking_id) || !UUID.test(metadata.refund_id)) throw new ExperiencePaymentsValidationError("Refund metadata IDs are malformed.");
  if (typeof refund.id !== "string" || !REFUND_ID.test(refund.id)) throw new ExperiencePaymentsValidationError("The Refund ID is malformed.");
  if (typeof refund.amount !== "number") throw new ExperiencePaymentsValidationError("The Refund amount is missing.");
  assertPositiveAmount(refund.amount, "refund amount");
  const currency = refund.currency;
  if (typeof currency !== "string" || !CURRENCY.test(currency.toUpperCase())) throw new ExperiencePaymentsValidationError("The Refund currency is invalid.");
  return {
    ...basics,
    eventType,
    publicBookingId: metadata.booking_id.toLowerCase(),
    refundId: metadata.refund_id.toLowerCase(),
    stripeRefundRef: refund.id,
    paymentIntentRef: paymentIntentReference(refund.payment_intent),
    amount: refund.amount,
    currency: currency.toUpperCase(),
    status: refundStatusOf(refund.status),
    failureCode: failureCodeOf(refund.failure_reason),
  };
}

/**
 * Verifies and validates a Connect webhook of this service. This function never writes to storage.
 * A paid Session (completed, or a delayed payment that succeeded) returns the payment fields; a Session
 * that ended unpaid (expired, or a delayed payment that failed) returns its Session ID instead, so the
 * caller can release that hold. A refund this service made (refund.created, refund.updated, refund.failed,
 * #285 slice 7) returns its status for the booking's refund. Any other event (charge.refunded among them:
 * its charge carries none of this service's metadata), or another service's Session or refund, returns null.
 */
export function verifyDirectCheckoutWebhook(
  input: VerifyDirectCheckoutWebhookInput,
): VerifiedDirectCheckoutEvent | null {
  if (input.rawBody.byteLength === 0) {
    throw new ExperiencePaymentsValidationError("The raw webhook body is required.");
  }
  if (input.stripeSignature.length === 0 || input.endpointSecret.length === 0) {
    throw new ExperiencePaymentsValidationError("Stripe signature and endpoint secret are required.");
  }

  const stripe = resolveStripeClient(input.platformStripeKey, input.stripe);
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(Buffer.from(input.rawBody), input.stripeSignature, input.endpointSecret);
  } catch (error) {
    throw new ExperiencePaymentsValidationError("Stripe webhook signature verification failed.", { cause: error });
  }
  return directCheckoutEventOf(event);
}

/** The Connect events this service acts on, from an event whose signature is already verified. */
function directCheckoutEventOf(event: Stripe.Event): VerifiedDirectCheckoutEvent | null {
  if (event.type === "refund.created" || event.type === "refund.updated" || event.type === "refund.failed") {
    return refundEvent(event, event.type);
  }
  if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
    const envelope = checkoutEventEnvelope(event);
    if (envelope === null) return null;
    // An ended Session never gives back the seats of a paid one.
    if (envelope.session.payment_status === "paid") {
      throw new ExperiencePaymentsValidationError("The ended Checkout Session is paid.");
    }
    const checkoutSessionId = envelope.session.id;
    if (typeof checkoutSessionId !== "string" || !CHECKOUT_SESSION_ID.test(checkoutSessionId)) {
      throw new ExperiencePaymentsValidationError("The Checkout Session ID is malformed.");
    }
    return {
      eventId: envelope.eventId,
      eventType: event.type,
      eventOccurredAtUtc: envelope.eventOccurredAtUtc,
      connectedAccountId: envelope.connectedAccountId,
      publicBookingId: envelope.publicBookingId,
      checkoutSessionId,
    };
  }
  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") {
    return null;
  }
  const envelope = checkoutEventEnvelope(event);
  if (envelope === null) return null;
  const { session } = envelope;
  if (session.payment_status !== "paid") {
    throw new ExperiencePaymentsValidationError("The Checkout Session is not paid.");
  }

  if (typeof session.amount_total !== "number") {
    throw new ExperiencePaymentsValidationError(
      "checkout session amount_total must be a positive safe integer in minor currency units.",
    );
  }
  const amountTotal = session.amount_total;
  assertPositiveAmount(amountTotal, "checkout session amount_total");
  const currency = session.currency;
  if (typeof currency !== "string" || !CURRENCY.test(currency.toUpperCase())) {
    throw new ExperiencePaymentsValidationError("Checkout Session currency is invalid.");
  }

  return {
    eventId: envelope.eventId,
    eventType: event.type,
    eventOccurredAtUtc: envelope.eventOccurredAtUtc,
    connectedAccountId: envelope.connectedAccountId,
    publicBookingId: envelope.publicBookingId,
    paymentIntentRef: paymentIntentReference(session.payment_intent),
    amountTotal,
    currency: currency.toUpperCase(),
  };
}

/** Verifies the separate account-level endpoint. Connected-account events are always rejected. */
export function verifyPlatformCheckoutWebhook(input: VerifyPlatformCheckoutWebhookInput): VerifiedPlatformEvent | null {
  if (!CONNECTED_ACCOUNT_ID.test(input.expectedPlatformAccountId) || input.rawBody.byteLength === 0
    || !input.stripeSignature || !input.endpointSecret) throw new ExperiencePaymentsValidationError("The platform webhook input is invalid.");
  const stripe = resolveStripeClient(input.platformStripeKey, input.stripe);
  let event: Stripe.Event;
  try { event = stripe.webhooks.constructEvent(Buffer.from(input.rawBody), input.stripeSignature, input.endpointSecret); }
  catch (error) { throw new ExperiencePaymentsValidationError("Stripe webhook signature verification failed.", { cause: error }); }
  if (!EVENT_ID.test(event.id) || !Number.isSafeInteger(event.created) || event.created <= 0) throw new ExperiencePaymentsValidationError("The platform event envelope is invalid.");
  if (event.account !== undefined) throw new ExperiencePaymentsValidationError("Connected-account events are not accepted by the platform endpoint.");
  const occurred = new Date(event.created * 1000).toISOString();
  if (event.type === "refund.created" || event.type === "refund.updated" || event.type === "refund.failed") {
    const refund = asRecord(event.data.object, "refund");
    const metadata = refund.metadata as Record<string, unknown> | null | undefined;
    if (metadata?.source !== "niho-experience-platform") return null;
    if (refund.object !== "refund"
      || Object.keys(metadata).length !== 3 || typeof metadata.booking_id !== "string" || typeof metadata.refund_id !== "string"
      || !UUID_V4.test(metadata.booking_id) || !UUID.test(metadata.refund_id)
      || typeof refund.id !== "string" || !REFUND_ID.test(refund.id) || typeof refund.amount !== "number") return null;
    assertPositiveAmount(refund.amount, "refund amount");
    const currency = typeof refund.currency === "string" ? refund.currency.toUpperCase() : "";
    if (!CURRENCY.test(currency)) throw new ExperiencePaymentsValidationError("The platform Refund currency is invalid.");
    return { eventId: event.id, eventType: event.type, eventOccurredAtUtc: occurred,
      connectedAccountId: input.expectedPlatformAccountId, publicBookingId: metadata.booking_id.toLowerCase(),
      refundId: metadata.refund_id.toLowerCase(), stripeRefundRef: refund.id,
      paymentIntentRef: paymentIntentReference(refund.payment_intent), amount: refund.amount, currency,
      status: refundStatusOf(refund.status), failureCode: failureCodeOf(refund.failure_reason) };
  }
  if (event.type === "charge.dispute.created" || event.type === "charge.dispute.updated" || event.type === "charge.dispute.closed") {
    const dispute = asRecord(event.data.object, "dispute");
    if (dispute.object !== "dispute" || typeof dispute.id !== "string" || !/^dp_[A-Za-z0-9_]{1,250}$/.test(dispute.id)) throw new ExperiencePaymentsValidationError("The dispute is malformed.");
    if (dispute.payment_intent === null) return null;
    if (typeof dispute.amount !== "number") throw new ExperiencePaymentsValidationError("The dispute amount is missing.");
    assertPositiveAmount(dispute.amount, "dispute amount");
    const currency = typeof dispute.currency === "string" ? dispute.currency.toUpperCase() : "";
    if (!CURRENCY.test(currency)) throw new ExperiencePaymentsValidationError("The dispute currency is invalid.");
    const statusMap: Record<string, VerifiedPlatformDisputeEvent["status"]> = {
      needs_response: "NEEDS_RESPONSE", warning_needs_response: "NEEDS_RESPONSE", under_review: "UNDER_REVIEW",
      warning_under_review: "UNDER_REVIEW", won: "WON", lost: "LOST", warning_closed: "WARNING_CLOSED",
    };
    const status = typeof dispute.status === "string" ? statusMap[dispute.status] : undefined;
    if (!status) throw new ExperiencePaymentsValidationError("The dispute status is unknown.");
    return { eventId: event.id, eventType: event.type, eventOccurredAtUtc: occurred, platformAccountId: input.expectedPlatformAccountId,
      stripeDisputeRef: dispute.id, paymentIntentRef: paymentIntentReference(dispute.payment_intent), amount: dispute.amount, currency, status };
  }
  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded"
    && event.type !== "checkout.session.expired" && event.type !== "checkout.session.async_payment_failed") return null;
  const session = asRecord(event.data.object, "checkout session");
  const metadata = session.metadata as Record<string, unknown> | null | undefined;
  if (metadata?.source !== "niho-experience-platform") return null;
  if (session.object !== "checkout.session" || session.mode !== "payment") throw new ExperiencePaymentsValidationError("The platform event is not a payment Checkout Session.");
  if (Object.keys(metadata).length !== 2
    || typeof metadata.booking_id !== "string" || !UUID_V4.test(metadata.booking_id)) return null;
  const base = { eventId: event.id, eventOccurredAtUtc: occurred,
    connectedAccountId: input.expectedPlatformAccountId, publicBookingId: metadata.booking_id.toLowerCase() };
  if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
    if (session.payment_status === "paid" || typeof session.id !== "string" || !CHECKOUT_SESSION_ID.test(session.id)) throw new ExperiencePaymentsValidationError("The ended platform Session is invalid.");
    return { ...base, eventType: event.type, checkoutSessionId: session.id };
  }
  if (session.payment_status !== "paid") {
    if (event.type === "checkout.session.completed") return null;
    throw new ExperiencePaymentsValidationError("The platform Checkout Session is not paid.");
  }
  if (typeof session.amount_total !== "number") throw new ExperiencePaymentsValidationError("The platform Checkout Session amount is missing.");
  assertPositiveAmount(session.amount_total, "checkout session amount_total");
  const currency = typeof session.currency === "string" ? session.currency.toUpperCase() : "";
  if (!CURRENCY.test(currency)) throw new ExperiencePaymentsValidationError("The platform Checkout currency is invalid.");
  return { ...base, eventType: event.type, paymentIntentRef: paymentIntentReference(session.payment_intent), amountTotal: session.amount_total, currency };
}

/* ---------- the seller's connected account (#285 slice 9: the operator's registration) ---------- */

/** The part of Stripe the account check uses (the platform key reads its connected accounts). */
export type ConnectedAccountStripeClient = Pick<Stripe, "accounts">;

export interface RetrieveConnectedAccountInput {
  readonly accountId: string;
  readonly platformStripeKey?: string;
  readonly stripe?: ConnectedAccountStripeClient;
}

/** What the operator may see of the account: the last 4 characters of its ID and the facts checked, nothing else. */
export interface ConnectedAccountSummary {
  readonly idLast4: string;
  readonly country: string | null;
  readonly defaultCurrency: string | null;
  readonly chargesEnabled: boolean;
  readonly payoutsEnabled: boolean;
  readonly detailsSubmitted: boolean;
}

export type ConnectedAccountProblem = "CHARGES_DISABLED" | "PAYOUTS_DISABLED" | "DETAILS_NOT_SUBMITTED" | "NOT_JAPAN" | "NOT_JPY";

export type ConnectedAccountCheck =
  | { readonly kind: "ready"; readonly account: ConnectedAccountSummary }
  | { readonly kind: "not_ready"; readonly account: ConnectedAccountSummary; readonly problems: readonly ConnectedAccountProblem[] }
  /** Stripe would not show the account to this platform key: not connected to the platform, or the key may not read accounts. */
  | { readonly kind: "unreachable" };

function accountsClient(platformStripeKey: string | undefined, injected: ConnectedAccountStripeClient | undefined): ConnectedAccountStripeClient {
  if (injected !== undefined && platformStripeKey !== undefined) {
    throw new ExperiencePaymentsValidationError("Provide either platformStripeKey or stripe, not both.");
  }
  if (injected !== undefined) return injected;
  if (platformStripeKey === undefined || platformStripeKey.trim().length === 0) {
    throw new ExperiencePaymentsValidationError("A platform Stripe key or injected Stripe client is required.");
  }
  return new Stripe(platformStripeKey);
}

/** Stripe answered that this key cannot see the account (or that it does not exist for this platform). */
function accountOutOfReach(error: unknown): boolean {
  const type = (error as { type?: unknown } | null)?.type;
  if (type === "StripePermissionError") return true;
  const code = (error as { code?: unknown } | null)?.code;
  return type === "StripeInvalidRequestError" && (code === "resource_missing" || code === "account_invalid");
}

/**
 * Reads a seller's connected account with the experience platform key (owner decision 2026-10-31, #330: the
 * account is checked directly with Stripe, not through NIHO). It is ready to take this site's Direct charges in
 * JPY when Stripe shows it to the platform and it has charges and payouts enabled, its details submitted, Japan
 * as its country and JPY as its default currency. Returns no other account detail. A network, key or Stripe
 * failure other than "cannot see this account" throws.
 */
export async function retrieveConnectedAccount(input: RetrieveConnectedAccountInput): Promise<ConnectedAccountCheck> {
  if (typeof input.accountId !== "string" || !CONNECTED_ACCOUNT_ID.test(input.accountId)) {
    throw new ExperiencePaymentsValidationError("accountId must be a Stripe connected account ID.");
  }
  const stripe = accountsClient(input.platformStripeKey, input.stripe);
  let account: Stripe.Account;
  try {
    account = await stripe.accounts.retrieve(input.accountId);
  } catch (error) {
    if (accountOutOfReach(error)) return { kind: "unreachable" };
    throw error;
  }
  if (account?.id !== input.accountId) throw new ExperiencePaymentsValidationError("Stripe returned another account.");
  const summary: ConnectedAccountSummary = {
    idLast4: input.accountId.slice(-4),
    country: typeof account.country === "string" ? account.country.toUpperCase() : null,
    defaultCurrency: typeof account.default_currency === "string" ? account.default_currency.toLowerCase() : null,
    chargesEnabled: account.charges_enabled === true,
    payoutsEnabled: account.payouts_enabled === true,
    detailsSubmitted: account.details_submitted === true,
  };
  const problems: ConnectedAccountProblem[] = [];
  if (!summary.chargesEnabled) problems.push("CHARGES_DISABLED");
  if (!summary.payoutsEnabled) problems.push("PAYOUTS_DISABLED");
  if (!summary.detailsSubmitted) problems.push("DETAILS_NOT_SUBMITTED");
  if (summary.country !== "JP") problems.push("NOT_JAPAN");
  if (summary.defaultCurrency !== "jpy") problems.push("NOT_JPY");
  return problems.length === 0 ? { kind: "ready", account: summary } : { kind: "not_ready", account: summary, problems };
}

export interface CreateConnectedAccountLoginLinkInput {
  readonly accountId: string;
  readonly platformStripeKey?: string;
  readonly stripe?: ConnectedAccountStripeClient;
}

/**
 * Creates a short-lived Express Dashboard login link for a connected account. The URL is a bearer
 * credential: callers must redirect to it immediately and must never log, persist, or send it by
 * email. Stripe documents `stripe.com/express/...` as the link destination.
 */
export async function createConnectedAccountLoginLink(input: CreateConnectedAccountLoginLinkInput): Promise<string> {
  if (typeof input.accountId !== "string" || !CONNECTED_ACCOUNT_ID.test(input.accountId)) {
    throw new ExperiencePaymentsValidationError("accountId must be a Stripe connected account ID.");
  }
  const stripe = accountsClient(input.platformStripeKey, input.stripe);
  const loginLink = await stripe.accounts.createLoginLink(input.accountId);
  let target: URL;
  try {
    target = new URL(loginLink.url);
  } catch {
    throw new ExperiencePaymentsValidationError("Stripe returned an invalid login link.");
  }
  if (
    target.protocol !== "https:"
    || !["stripe.com", "connect.stripe.com"].includes(target.hostname)
    || target.port !== ""
    || target.username !== ""
    || target.password !== ""
    || !target.pathname.startsWith("/express/")
    || target.hash !== ""
  ) {
    throw new ExperiencePaymentsValidationError("Stripe returned an unsafe login link.");
  }
  return target.href;
}

/* ---------- the seller's payouts (#91: 売上's この口座への入金, read only) ---------- */

/** The part of Stripe the payout read uses: two GETs on the connected account, nothing that writes. */
export type ConnectedPayoutsStripeClient = Pick<Stripe, "balance" | "payouts">;

export interface ReadConnectedPayoutsInput {
  readonly accountId: string;
  /** Payouts expected to arrive at or after this instant (Unix seconds). */
  readonly arrivalFrom: number;
  /** …and before this one; null or left out for no end (payouts still on their way). */
  readonly arrivalBefore?: number | null;
  readonly platformStripeKey?: string;
  readonly stripe?: ConnectedPayoutsStripeClient;
  /** Each request's own limit (milliseconds, at most 30 s): Stripe's default of 80 s is longer than a page waits. */
  readonly timeoutMs?: number;
}

/** Stripe's payout states. PENDING is not sent to the bank yet; a PAID payout may still turn FAILED. */
export type ConnectedPayoutStatus = "PENDING" | "IN_TRANSIT" | "PAID" | "FAILED" | "CANCELED";

export interface ConnectedPayout {
  /** A digest of the payout's ID (16 hex characters): stable for a list key, and not Stripe's ID. */
  readonly key: string;
  /** In the currency's smallest unit, as Stripe has it (a debit for a negative balance would be below 0). */
  readonly amount: number;
  /** Upper case: "JPY". */
  readonly currency: string;
  /** The day Stripe expects it in the bank, as the instant Stripe gives. */
  readonly arrivalDateUtc: string;
  readonly status: ConnectedPayoutStatus;
}

/** The account's balance in one currency: what can be paid out now, and what is not available yet. */
export interface ConnectedBalanceAmount {
  readonly currency: string;
  readonly available: number;
  readonly pending: number;
}

export type ConnectedPayoutsRead =
  | {
    readonly kind: "read";
    readonly balance: readonly ConnectedBalanceAmount[];
    /** The latest arrival first. */
    readonly payouts: readonly ConnectedPayout[];
    /** Stripe has more payouts in the window than one page (100). */
    readonly more: boolean;
  }
  /** Stripe would not show the account to this platform key (as retrieveConnectedAccount). */
  | { readonly kind: "unreachable" };

const PAYOUT_PAGE = 100;
const DEFAULT_PAYOUT_TIMEOUT_MS = 5_000;
const PAYOUT_STATUSES: Readonly<Record<string, ConnectedPayoutStatus>> = {
  pending: "PENDING",
  in_transit: "IN_TRANSIT",
  paid: "PAID",
  failed: "FAILED",
  canceled: "CANCELED",
};

function payoutsClient(platformStripeKey: string | undefined, injected: ConnectedPayoutsStripeClient | undefined): ConnectedPayoutsStripeClient {
  if (injected !== undefined && platformStripeKey !== undefined) {
    throw new ExperiencePaymentsValidationError("Provide either platformStripeKey or stripe, not both.");
  }
  if (injected !== undefined) return injected;
  if (platformStripeKey === undefined || platformStripeKey.trim().length === 0) {
    throw new ExperiencePaymentsValidationError("A platform Stripe key or injected Stripe client is required.");
  }
  return new Stripe(platformStripeKey);
}

const isUnixSeconds = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

function wholeAmount(value: unknown): number {
  if (!Number.isSafeInteger(value)) throw new ExperiencePaymentsValidationError("Stripe returned an amount that is not a whole number.");
  return value as number;
}

function currencyCode(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z]{3}$/i.test(value)) throw new ExperiencePaymentsValidationError("Stripe returned an unknown currency.");
  return value.toUpperCase();
}

/** available and pending summed per currency; the rest of the balance (Instant Payouts, Issuing) is left out. */
function balanceOf(balance: Stripe.Balance): ConnectedBalanceAmount[] {
  const sums = new Map<string, { available: number; pending: number }>();
  const add = (entries: unknown, field: "available" | "pending") => {
    for (const entry of Array.isArray(entries) ? entries : []) {
      const currency = currencyCode((entry as { currency?: unknown } | null)?.currency);
      const sum = sums.get(currency) ?? { available: 0, pending: 0 };
      sum[field] += wholeAmount((entry as { amount?: unknown } | null)?.amount);
      sums.set(currency, sum);
    }
  };
  add(balance?.available, "available");
  add(balance?.pending, "pending");
  return [...sums].map(([currency, sum]) => ({ currency, ...sum })).sort((a, b) => a.currency.localeCompare(b.currency));
}

function payoutOf(payout: Stripe.Payout): ConnectedPayout {
  if (typeof payout?.id !== "string" || !payout.id.startsWith("po_")) throw new ExperiencePaymentsValidationError("Stripe returned something other than a payout.");
  const status = PAYOUT_STATUSES[String(payout.status)];
  if (!status) throw new ExperiencePaymentsValidationError("Stripe returned a payout status this package does not know.");
  if (!isUnixSeconds(payout.arrival_date)) throw new ExperiencePaymentsValidationError("Stripe returned a payout without an arrival date.");
  return {
    key: createHash("sha256").update(payout.id, "utf8").digest("hex").slice(0, 16),
    amount: wholeAmount(payout.amount),
    currency: currencyCode(payout.currency),
    arrivalDateUtc: new Date(payout.arrival_date * 1000).toISOString(),
    status,
  };
}

/**
 * Reads a seller's connected account with the experience platform key: its balance and the payouts Stripe expects
 * to arrive in [arrivalFrom, arrivalBefore) (one page, at most 100), for 売上's この口座への入金 (#91). Read only:
 * two GETs on the account, nothing created or changed. The account takes NIHO's sales too, so what this returns is the
 * account's, not this site's. Returns no Stripe ID (a payout's key is a digest), no bank detail and no failure text:
 * only amounts, currencies, arrival days and states. "Cannot see this account" answers unreachable; any other
 * failure, a slow answer (timeoutMs per request, one retry) included, throws.
 */
export async function readConnectedPayouts(input: ReadConnectedPayoutsInput): Promise<ConnectedPayoutsRead> {
  if (typeof input.accountId !== "string" || !CONNECTED_ACCOUNT_ID.test(input.accountId)) {
    throw new ExperiencePaymentsValidationError("accountId must be a Stripe connected account ID.");
  }
  const before = input.arrivalBefore ?? null;
  if (!isUnixSeconds(input.arrivalFrom) || (before !== null && (!isUnixSeconds(before) || before <= input.arrivalFrom))) {
    throw new ExperiencePaymentsValidationError("The arrival window must be Unix seconds, its end after its start.");
  }
  const timeout = input.timeoutMs ?? DEFAULT_PAYOUT_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 30_000) throw new ExperiencePaymentsValidationError("timeoutMs must be 1 to 30000.");
  const stripe = payoutsClient(input.platformStripeKey, input.stripe);
  const options = { stripeAccount: input.accountId, timeout, maxNetworkRetries: 1 };
  const arrival = before === null ? { gte: input.arrivalFrom } : { gte: input.arrivalFrom, lt: before };
  let balance: Stripe.Balance;
  let page: Stripe.ApiList<Stripe.Payout>;
  try {
    [balance, page] = await Promise.all([
      stripe.balance.retrieve({}, options),
      stripe.payouts.list({ arrival_date: arrival, limit: PAYOUT_PAGE }, options),
    ]);
  } catch (error) {
    if (accountOutOfReach(error)) return { kind: "unreachable" };
    throw error;
  }
  const payouts = (Array.isArray(page?.data) ? page.data : []).map(payoutOf);
  payouts.sort((a, b) => b.arrivalDateUtc.localeCompare(a.arrivalDateUtc));
  return { kind: "read", balance: balanceOf(balance), payouts, more: page?.has_more === true };
}

/* ---------- the host's payout account (Express; Epic #700 stage 3a, #710, docs/host-payouts.md) ---------- */

/**
 * The part of Stripe the payout account uses. Deliberately its own functions, apart from the Direct charge seller's
 * `retrieveConnectedAccount`: an Express payout account never takes this site's payments, so charges_enabled means nothing here.
 */
export type PayoutAccountStripeClient = Pick<Stripe, "accounts" | "accountLinks">;

const PAYOUT_ACCOUNT_SOURCE = "niho-experience";
const PAYOUT_ACCOUNT_PURPOSE = "payout";
const DIRECT_ACCOUNT_PURPOSE = "direct";
/** Stripe keeps an idempotency key for 24 hours; a retry with the same one is safe for this long (as submitSettlementTransfer). */
export const PAYOUT_ACCOUNT_IDEMPOTENCY_WINDOW_MS = 23 * 60 * 60 * 1000;
/** The day of the month the payouts leave Stripe (monthly, docs/host-payouts.md). */
const PAYOUT_MONTHLY_ANCHOR = 1;
const MAX_LIST_PAGES = 10;

/** The exact parameters accounts.create is called with; stored with the row, so a retry sends the same ones. */
export interface PayoutAccountCreationParams {
  readonly country: "JP";
  readonly controller: {
    readonly losses: { readonly payments: "application" };
    readonly fees: { readonly payer: "application" };
    readonly requirement_collection: "stripe";
    readonly stripe_dashboard: { readonly type: "express" };
  };
  readonly capabilities: { readonly transfers: { readonly requested: true } };
  readonly settings: { readonly payouts: { readonly schedule: { readonly interval: "monthly"; readonly monthly_anchor: number } | { readonly interval: "manual" } } };
  readonly metadata: {
    readonly provider_id: string;
    readonly creation_id: string;
    readonly source: "niho-experience";
    readonly purpose: "payout";
  };
}

/**
 * Express, Japan, transfers only, monthly payouts. `business_type` is left out on purpose: whether the host is an individual
 * or a company is chosen in Stripe's own screens, not derived from the host's kind.
 */
export function payoutAccountCreationParams(input: { readonly providerId: string; readonly creationId: string; readonly supportMonthly?: boolean }): PayoutAccountCreationParams {
  if (typeof input.providerId !== "string" || input.providerId.length < 1 || input.providerId.length > 256) {
    throw new ExperiencePaymentsValidationError("providerId must be 1-256 characters.");
  }
  if (typeof input.creationId !== "string" || !UUID.test(input.creationId)) throw new ExperiencePaymentsValidationError("creationId must be a UUID.");
  return {
    country: "JP",
    controller: {
      losses: { payments: "application" },
      fees: { payer: "application" },
      requirement_collection: "stripe",
      stripe_dashboard: { type: "express" },
    },
    capabilities: { transfers: { requested: true } },
    settings: { payouts: { schedule: input.supportMonthly ? { interval: "manual" } : { interval: "monthly", monthly_anchor: PAYOUT_MONTHLY_ANCHOR } } },
    metadata: { provider_id: input.providerId, creation_id: input.creationId.toLowerCase(), source: PAYOUT_ACCOUNT_SOURCE, purpose: PAYOUT_ACCOUNT_PURPOSE },
  };
}

function payoutClient(key: string | undefined, injected: PayoutAccountStripeClient | undefined): PayoutAccountStripeClient {
  if (injected !== undefined && key !== undefined) throw new ExperiencePaymentsValidationError("Provide either platformStripeKey or stripe, not both.");
  if (injected !== undefined) return injected;
  if (typeof key !== "string" || key.trim().length === 0) throw new ExperiencePaymentsValidationError("A platform Stripe key or injected Stripe client is required.");
  return new Stripe(key);
}

/** A stored parameter set is sent only if it still says exactly what a payout account is (it comes out of the database). */
function assertPayoutCreationParams(params: PayoutAccountCreationParams, creationId: string): void {
  const record = params as unknown as Record<string, unknown>;
  const allowed = ["country", "controller", "capabilities", "settings", "metadata"];
  const ok = record !== null && typeof record === "object" && !Array.isArray(record)
    && Object.keys(record).every((key) => allowed.includes(key))
    && params.country === "JP"
    && params.controller?.losses?.payments === "application"
    && params.controller?.fees?.payer === "application"
    && params.controller?.requirement_collection === "stripe"
    && params.controller?.stripe_dashboard?.type === "express"
    && JSON.stringify(params.capabilities) === JSON.stringify({ transfers: { requested: true } })
    && (params.settings?.payouts?.schedule?.interval === "monthly" || params.settings?.payouts?.schedule?.interval === "manual")
    && params.metadata?.creation_id === creationId.toLowerCase()
    && params.metadata?.source === PAYOUT_ACCOUNT_SOURCE
    && params.metadata?.purpose === PAYOUT_ACCOUNT_PURPOSE
    && typeof params.metadata?.provider_id === "string";
  if (!ok) throw new ExperiencePaymentsValidationError("The payout account parameters are not a payout account's.");
}

export interface CreatePayoutAccountInput {
  /** The row's id (experience_connect_accounts.id): Stripe's idempotency key and the account's metadata.creation_id. */
  readonly creationId: string;
  /** The stored parameters, sent as they are. */
  readonly creationParams: PayoutAccountCreationParams;
  readonly platformStripeKey?: string;
  readonly stripe?: PayoutAccountStripeClient;
  /** Required to opt a support/manual account into live mode. Omitted keeps the historical test-only boundary. */
  readonly supportStripeMode?: SupportStripeMode;
}

/**
 * accounts.create with the row's id as the idempotency key. The caller must not call it more than 23 hours after the row was
 * made (PAYOUT_ACCOUNT_IDEMPOTENCY_WINDOW_MS): later, look for the account with findPayoutAccountByCreationId instead.
 */
export async function createPayoutAccount(input: CreatePayoutAccountInput): Promise<{ readonly accountId: string }> {
  if (typeof input.creationId !== "string" || !UUID.test(input.creationId)) throw new ExperiencePaymentsValidationError("creationId must be a UUID.");
  assertPayoutCreationParams(input.creationParams, input.creationId);
  if (!input.stripe && input.creationParams.settings.payouts.schedule.interval === "manual") {
    assertSupportStripeKeyMode(input.platformStripeKey, input.supportStripeMode, "support payout onboarding");
  }
  const stripe = payoutClient(input.platformStripeKey, input.stripe);
  const account = await stripe.accounts.create(
    input.creationParams as unknown as Stripe.AccountCreateParams,
    { idempotencyKey: `experience-payout-account:${input.creationId.toLowerCase()}` },
  );
  if (typeof account?.id !== "string" || !CONNECTED_ACCOUNT_ID.test(account.id)) throw new ExperiencePaymentsValidationError("Stripe returned an invalid account.");
  if (account.metadata?.creation_id !== input.creationId.toLowerCase() || account.metadata?.provider_id !== input.creationParams.metadata.provider_id) {
    throw new ExperiencePaymentsValidationError("Stripe returned another account.");
  }
  return { accountId: account.id };
}

export interface CreateAccountOnboardingLinkInput {
  readonly accountId: string;
  readonly returnUrl: string;
  readonly refreshUrl: string;
  readonly platformStripeKey?: string;
  readonly stripe?: PayoutAccountStripeClient;
  /** The application's canonical mode when this link belongs to a support payout account. */
  readonly supportStripeMode?: SupportStripeMode;
}

function httpsOrLocalUrl(value: string, name: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new ExperiencePaymentsValidationError(`${name} must be a URL.`); }
  if (url.username !== "" || url.password !== "" || url.hash !== "" || (url.protocol !== "https:" && url.hostname !== "localhost")) {
    throw new ExperiencePaymentsValidationError(`${name} must be an https URL without credentials or a fragment.`);
  }
  return url.href;
}

/**
 * A one-time Account Link (type account_onboarding) to Stripe's own pages. The URL is a bearer credential: redirect to it
 * at once, never log, store or mail it.
 */
export async function createAccountOnboardingLink(input: CreateAccountOnboardingLinkInput): Promise<string> {
  if (typeof input.accountId !== "string" || !CONNECTED_ACCOUNT_ID.test(input.accountId)) throw new ExperiencePaymentsValidationError("accountId must be a Stripe connected account ID.");
  if (!input.stripe && input.supportStripeMode) assertSupportStripeKeyMode(input.platformStripeKey, input.supportStripeMode, "support payout onboarding");
  const stripe = payoutClient(input.platformStripeKey, input.stripe);
  const link = await stripe.accountLinks.create({
    account: input.accountId,
    type: "account_onboarding",
    return_url: httpsOrLocalUrl(input.returnUrl, "returnUrl"),
    refresh_url: httpsOrLocalUrl(input.refreshUrl, "refreshUrl"),
  });
  let target: URL;
  try { target = new URL(link.url); } catch { throw new ExperiencePaymentsValidationError("Stripe returned an invalid onboarding link."); }
  if (target.protocol !== "https:" || !["stripe.com", "connect.stripe.com"].includes(target.hostname) || target.username !== "" || target.password !== "" || target.port !== "") {
    throw new ExperiencePaymentsValidationError("Stripe returned an unsafe onboarding link.");
  }
  return target.href;
}

/** The screen's states of a registered payout account (NOT_STARTED, no row yet, is the caller's). */
export type PayoutAccountState = "IN_PROGRESS" | "VERIFYING" | "ACTION_REQUIRED" | "REJECTED" | "READY";

export interface PayoutAccountFacts {
  readonly state: PayoutAccountState;
  /** The one fact later stages (Transfers) depend on; READY exactly when true. */
  readonly payoutReady: boolean;
  readonly detailsSubmitted: boolean;
  readonly payoutsEnabled: boolean;
  readonly transfersActive: boolean;
  /** SHA-256 (hex) of the sorted due and past-due requirement codes and the disabled reason: the same need hashes the same. */
  readonly requirementsHash: string;
  /** The account is not the one this provider's payout account must be (country, currency, controller, metadata). */
  readonly mismatch: boolean;
}

export type PayoutAccountStatus =
  | ({ readonly kind: "read" } & PayoutAccountFacts)
  /** Stripe would not show the account to this platform key. */
  | { readonly kind: "unreachable" };

export interface RetrievePayoutAccountStatusInput {
  readonly accountId: string;
  readonly providerId: string;
  readonly platformStripeKey?: string;
  readonly stripe?: Pick<Stripe, "accounts">;
  /** The application's canonical mode when reading a support payout account. */
  readonly supportStripeMode?: SupportStripeMode;
}

const codes = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").sort() : []);

/** Pure: Stripe's account as the facts of a payout account (docs/host-payouts.md「状態」). */
export function payoutAccountFactsOf(account: Stripe.Account, providerId: string): PayoutAccountFacts {
  const requirements = account.requirements;
  const due = codes(requirements?.currently_due);
  const pastDue = codes(requirements?.past_due);
  const pending = codes(requirements?.pending_verification);
  const disabledReason = typeof requirements?.disabled_reason === "string" ? requirements.disabled_reason : "";
  const currency = typeof account.default_currency === "string" ? account.default_currency.toLowerCase() : null;
  const controller = account.controller as { type?: string; losses?: { payments?: string }; fees?: { payer?: string }; requirement_collection?: string; stripe_dashboard?: { type?: string } } | undefined;
  const mismatch = account.country !== "JP"
    || (currency !== null && currency !== "jpy")
    || controller?.losses?.payments !== "application"
    // Stripe reports an Express account's fee payer as `application_express` (the SDK lists both values).
    || (controller?.fees?.payer !== "application" && controller?.fees?.payer !== "application_express")
    || controller?.requirement_collection !== "stripe"
    || controller?.stripe_dashboard?.type !== "express"
    || account.metadata?.provider_id !== providerId
    || account.metadata?.source !== PAYOUT_ACCOUNT_SOURCE
    || account.metadata?.purpose !== PAYOUT_ACCOUNT_PURPOSE;
  const detailsSubmitted = account.details_submitted === true;
  const payoutsEnabled = account.payouts_enabled === true;
  const transfersActive = account.capabilities?.transfers === "active";
  const requirementsHash = createHash("sha256").update(JSON.stringify([due, pastDue, disabledReason])).digest("hex");
  const payoutReady = !mismatch && currency === "jpy" && detailsSubmitted && payoutsEnabled && transfersActive
    && due.length === 0 && pastDue.length === 0 && pending.length === 0 && !disabledReason.startsWith("rejected.");
  let state: PayoutAccountState;
  if (mismatch || disabledReason.startsWith("rejected.")) state = "REJECTED";
  else if (!detailsSubmitted) state = "IN_PROGRESS";
  else if (due.length > 0 || pastDue.length > 0) state = "ACTION_REQUIRED";
  else if (payoutReady) state = "READY";
  else state = "VERIFYING";
  return { state, payoutReady, detailsSubmitted, payoutsEnabled, transfersActive, requirementsHash, mismatch };
}

/**
 * Reads the payout account from Stripe (never from a webhook's payload) as the host's screen and the webhook state it. Not
 * `retrieveConnectedAccount`: that one is the Direct charge seller's, and answers about charges.
 */
export async function retrievePayoutAccountStatus(input: RetrievePayoutAccountStatusInput): Promise<PayoutAccountStatus> {
  if (typeof input.accountId !== "string" || !CONNECTED_ACCOUNT_ID.test(input.accountId)) throw new ExperiencePaymentsValidationError("accountId must be a Stripe connected account ID.");
  if (typeof input.providerId !== "string" || input.providerId.length < 1) throw new ExperiencePaymentsValidationError("providerId is required.");
  if (!input.stripe && input.supportStripeMode) assertSupportStripeKeyMode(input.platformStripeKey, input.supportStripeMode, "support payout account read");
  const stripe = accountsClient(input.platformStripeKey, input.stripe as ConnectedAccountStripeClient | undefined);
  let account: Stripe.Account;
  try {
    account = await stripe.accounts.retrieve(input.accountId);
  } catch (error) {
    if (accountOutOfReach(error)) return { kind: "unreachable" };
    throw error;
  }
  if (account?.id !== input.accountId) throw new ExperiencePaymentsValidationError("Stripe returned another account.");
  return { kind: "read", ...payoutAccountFactsOf(account, input.providerId) };
}

/* ---------- NIHO support monthly payout Transfer (#745 part 1) ---------- */

export type SupportPayoutStripeClient = Pick<Stripe, "accounts" | "balance" | "balanceTransactions" | "payouts" | "transfers">;

const SUPPORT_PAYOUT_GROUP_PREFIX = "niho-experience-support-payout:";
export type SupportStripeMode = "test" | "live";
const SUPPORT_STRIPE_SECRET_KEY: Record<SupportStripeMode, RegExp> = {
  test: /^(?:sk|rk)_test_[A-Za-z0-9_]+$/,
  live: /^(?:sk|rk)_live_[A-Za-z0-9_]+$/,
};

function assertSupportStripeKeyMode(key: string | undefined, requestedMode: SupportStripeMode | undefined, use: string): SupportStripeMode {
  const mode = requestedMode ?? "test";
  if (typeof key !== "string" || !SUPPORT_STRIPE_SECRET_KEY[mode].test(key)) {
    throw new ExperiencePaymentsValidationError(`The ${use} requires a Stripe ${mode}-mode platform key.`);
  }
  return mode;
}

/** A read failed before this invocation made any Transfer create request. */
export class SupportPayoutPreflightError extends Error {
  constructor(cause: unknown) {
    super("The support payout Stripe preflight failed.", { cause });
    this.name = "SupportPayoutPreflightError";
  }
}

/** The create request was attempted, but its outcome is not known. Reconcile the exact transfer group; never blindly retry it. */
export class SupportPayoutCreationUnknownError extends Error {
  constructor(cause: unknown) {
    super("The support payout Transfer result is unknown.", { cause });
    this.name = "SupportPayoutCreationUnknownError";
  }
}

/** The bank Payout create request was attempted, but its outcome is unknown. The immutable command is reconciled and never blindly retried. */
export class SupportBankPayoutCreationUnknownError extends Error {
  constructor(cause: unknown) {
    super("The support bank Payout result is unknown.", { cause });
    this.name = "SupportBankPayoutCreationUnknownError";
  }
}

function resolveSupportPayoutClient(
  key: string | undefined,
  injected: SupportPayoutStripeClient | undefined,
  requestedMode: SupportStripeMode | undefined,
): { readonly stripe: SupportPayoutStripeClient; readonly mode: SupportStripeMode } {
  if (injected !== undefined && key !== undefined) throw new ExperiencePaymentsValidationError("Provide either platformStripeKey or stripe, not both.");
  if (injected !== undefined) return { stripe: injected, mode: requestedMode ?? "test" };
  const mode = assertSupportStripeKeyMode(key, requestedMode, "support payout");
  return { stripe: new Stripe(key!, { timeout: AGENT_PAYOUT_STRIPE_TIMEOUT_MS, maxNetworkRetries: AGENT_PAYOUT_STRIPE_RETRIES }), mode };
}

/** The account read used immediately before a support Transfer, using the same bounded SDK client as the Transfer calls. */
export async function retrieveSupportPayoutAccountStatus(input: {
  readonly accountId: string;
  readonly providerId: string;
  readonly platformStripeKey?: string;
  readonly stripe?: SupportPayoutStripeClient;
  /** Required to opt the real SDK into live mode. Omitted keeps the historical test-only boundary. */
  readonly stripeMode?: SupportStripeMode;
  readonly requireManualBankPayout?: boolean;
}): Promise<PayoutAccountStatus> {
  const { stripe } = resolveSupportPayoutClient(input.platformStripeKey, input.stripe, input.stripeMode);
  if (!input.requireManualBankPayout) return retrievePayoutAccountStatus({ accountId: input.accountId, providerId: input.providerId, stripe });
  if (!CONNECTED_ACCOUNT_ID.test(input.accountId) || !input.providerId) throw new ExperiencePaymentsValidationError("The payout account identity is invalid.");
  let account: Stripe.Account;
  try { account = await stripe.accounts.retrieve(input.accountId); }
  catch (error) {
    if (accountOutOfReach(error)) return { kind: "unreachable" };
    throw error;
  }
  if (account.id !== input.accountId) throw new ExperiencePaymentsValidationError("Stripe returned another account.");
  const facts = payoutAccountFactsOf(account, input.providerId);
  return supportManualBankAccount(account, facts)
    ? { kind: "read", ...facts }
    : { kind: "read", ...facts, payoutReady: false, state: facts.state === "READY" ? "ACTION_REQUIRED" : facts.state };
}

function supportManualBankAccount(account: Stripe.Account, facts: PayoutAccountFacts): boolean {
  // Stripe can report charges_enabled on a sandbox account whose only requested capability is transfers.
  const transfersOnly = Object.keys(account.capabilities ?? {}).every((capability) => capability === "transfers");
  return facts.payoutReady && transfersOnly && account.settings?.payouts?.schedule?.interval === "manual";
}

export interface SubmitSupportPayoutTransferInput {
  readonly command: SupportPayoutCommand;
  readonly platformStripeKey?: string;
  readonly stripe?: SupportPayoutStripeClient;
  /** Required to opt the real SDK into live mode. Omitted keeps the historical test-only boundary. */
  readonly stripeMode?: SupportStripeMode;
  /** false reconciles by exact transfer_group only and cannot read balance or create. */
  readonly create: boolean;
}

export type SupportPayoutTransferAnswer =
  | { readonly kind: "transferred" | "already_transferred"; readonly stripeTransferRef: string; readonly transferredAtUtc: string }
  | { readonly kind: "not_found" }
  | { readonly kind: "not_created"; readonly reason: "available_balance_short" }
  | { readonly kind: "refused"; readonly issueCode: string }
  | { readonly kind: "review_required"; readonly issueCode: string };

function assertSupportPayoutCommand(command: SupportPayoutCommand): void {
  const group = `${SUPPORT_PAYOUT_GROUP_PREFIX}${command.providerId}:${command.payoutMonth}`;
  if (!UUID_V4.test(command.id) || !UUID_V4.test(command.statementId) || typeof command.providerId !== "string" || command.providerId.length < 1
    || !/^\d{4}-(?:0[1-9]|1[0-2])-01$/.test(command.payoutMonth) || !CONNECTED_ACCOUNT_ID.test(command.destinationAccountRef)
    || !Number.isSafeInteger(command.amountYen) || command.amountYen <= 0 || command.amountYen > MAXIMUM_AMOUNT
    || command.transferGroup !== group || command.idempotencyKey !== `experience-support-payout:${command.id.toLowerCase()}`
    || !Number.isFinite(Date.parse(command.createdAtUtc))) {
    throw new ExperiencePaymentsValidationError("Support payout transfer command is malformed.");
  }
}

function supportTransferEvidence(transfer: Stripe.Transfer, command: SupportPayoutCommand, mode: SupportStripeMode): { readonly ref: string; readonly at: string } | null {
  const metadata = transfer.metadata ?? {};
  const expectedMetadata = {
    source: "niho-experience", purpose: "support_payout", provider_id: command.providerId,
    payout_month: command.payoutMonth, statement_id: command.statementId.toLowerCase(), command_id: command.id.toLowerCase(),
  };
  const destination = typeof transfer.destination === "string" ? transfer.destination : transfer.destination?.id;
  const createdAtMs = Number.isSafeInteger(transfer.created) ? transfer.created * 1_000 : Number.NaN;
  if (!TRANSFER_ID.test(transfer.id) || transfer.livemode !== (mode === "live") || transfer.amount !== command.amountYen || String(transfer.currency).toLowerCase() !== "jpy"
    || destination !== command.destinationAccountRef || transfer.transfer_group !== command.transferGroup
    || transfer.reversed !== false || transfer.amount_reversed !== 0
    || JSON.stringify(Object.keys(metadata).sort()) !== JSON.stringify(Object.keys(expectedMetadata).sort())
    || Object.entries(expectedMetadata).some(([key, value]) => metadata[key] !== value)
    || !Number.isFinite(createdAtMs) || createdAtMs <= 0 || createdAtMs + 5 * 60 * 1_000 < Date.parse(command.createdAtUtc)) return null;
  return { ref: transfer.id, at: new Date(createdAtMs).toISOString() };
}

/**
 * Reconciles the exact immutable transfer group before any create. A complete empty list plus sufficient platform JPY available balance is the
 * only initial-create path. The Transfer is not charge-backed (`source_transaction` is intentionally absent). Live mode requires an explicit opt-in.
 */
export async function submitSupportPayoutTransfer(input: SubmitSupportPayoutTransferInput): Promise<SupportPayoutTransferAnswer> {
  assertSupportPayoutCommand(input.command);
  const { stripe, mode } = resolveSupportPayoutClient(input.platformStripeKey, input.stripe, input.stripeMode);
  let listed: Stripe.ApiList<Stripe.Transfer>;
  try {
    listed = await stripe.transfers.list({ transfer_group: input.command.transferGroup, limit: 100 });
  } catch (error) {
    throw new SupportPayoutPreflightError(error);
  }
  if (listed.has_more) return { kind: "review_required", issueCode: "support_payout_transfer_history_truncated" };
  if (!Array.isArray(listed.data)) return { kind: "review_required", issueCode: "support_payout_transfer_list_malformed" };
  if (listed.data.some((transfer) => transfer.transfer_group !== input.command.transferGroup)) {
    return { kind: "review_required", issueCode: "support_payout_transfer_list_mismatch" };
  }
  if (listed.data.length > 1) return { kind: "review_required", issueCode: "support_payout_duplicate_transfers" };
  const previous = listed.data[0];
  if (previous) {
    const evidence = supportTransferEvidence(previous, input.command, mode);
    if (!evidence) return { kind: "review_required", issueCode: "support_payout_transfer_mismatch" };
    return { kind: "already_transferred", stripeTransferRef: evidence.ref, transferredAtUtc: evidence.at };
  }
  if (!input.create) return { kind: "not_found" };

  let platformBalance: Stripe.Balance;
  try {
    platformBalance = await stripe.balance.retrieve();
  } catch (error) {
    throw new SupportPayoutPreflightError(error);
  }
  const jpyAvailable = balanceOf(platformBalance).find((amount) => amount.currency === "JPY")?.available ?? 0;
  if (jpyAvailable < input.command.amountYen) return { kind: "not_created", reason: "available_balance_short" };

  let transfer: Stripe.Transfer;
  try {
    transfer = await stripe.transfers.create({
      amount: input.command.amountYen,
      currency: "jpy",
      destination: input.command.destinationAccountRef,
      transfer_group: input.command.transferGroup,
      metadata: {
        source: "niho-experience", purpose: "support_payout", provider_id: input.command.providerId,
        payout_month: input.command.payoutMonth, statement_id: input.command.statementId.toLowerCase(), command_id: input.command.id.toLowerCase(),
      },
    }, { idempotencyKey: input.command.idempotencyKey });
  } catch (error) {
    const refusal = definitiveRefusal(error);
    if (refusal !== null && BALANCE_REFUSALS.has(refusal)) {
      return { kind: "not_created", reason: "available_balance_short" };
    }
    if (refusal !== null) return { kind: "refused", issueCode: `support_payout_transfer_${refusal}` };
    throw new SupportPayoutCreationUnknownError(error);
  }
  const evidence = supportTransferEvidence(transfer, input.command, mode);
  if (!evidence) return { kind: "review_required", issueCode: "support_payout_transfer_mismatch" };
  return { kind: "transferred", stripeTransferRef: evidence.ref, transferredAtUtc: evidence.at };
}

/* ---------- NIHO support monthly bank Payout (#745 part 2) ---------- */

const SUPPORT_BANK_PAYOUT_ID = /^po_[A-Za-z0-9_]{8,250}$/;
const SUPPORT_BANK_PAYOUT_STATUSES = new Set(["pending", "in_transit", "paid", "failed", "canceled"]);

export interface SubmitSupportBankPayoutInput {
  readonly command: SupportPayoutCommand;
  readonly stripeTransferRef: string;
  readonly expectedPayoutRef?: string | null;
  readonly platformStripeKey?: string;
  readonly stripe?: SupportPayoutStripeClient;
  /** Required to opt the real SDK into live mode. Omitted keeps the historical test-only boundary. */
  readonly stripeMode?: SupportStripeMode;
  /** False is read-only preflight/reconciliation. True is permitted only after the caller durably claims the command. */
  readonly create: boolean;
  readonly now?: Date;
}

export interface SupportBankPayoutObservation {
  readonly payoutRef: string;
  readonly status: "PENDING" | "IN_TRANSIT" | "PAID" | "FAILED" | "CANCELED";
  readonly expectedArrivalAtUtc: string;
  readonly failureCode: string | null;
  readonly observedAtUtc: string;
}

export type SupportBankPayoutAnswer =
  | { readonly kind: "ready" }
  | { readonly kind: "waiting"; readonly reason: "balance_pending" }
  | { readonly kind: "not_found" }
  | { readonly kind: "observed"; readonly observation: SupportBankPayoutObservation; readonly adopted: boolean }
  | { readonly kind: "not_created"; readonly issueCode: string }
  | { readonly kind: "review_required"; readonly issueCode: string };

const payoutMetadata = (command: SupportPayoutCommand, transferRef: string) => ({
  source: "niho-experience", purpose: "support_bank_payout", provider_id: command.providerId,
  payout_month: command.payoutMonth, statement_id: command.statementId.toLowerCase(), command_id: command.id.toLowerCase(),
  transfer_id: transferRef,
});

const stripeObjectId = (value: unknown): string | null => typeof value === "string" ? value
  : value !== null && typeof value === "object" && typeof (value as { id?: unknown }).id === "string" ? String((value as { id: string }).id) : null;

function supportBankObservation(
  payout: Stripe.Payout,
  command: SupportPayoutCommand,
  transferRef: string,
  sourceType: "bank_account" | "card" | "fpx",
  observedAtUtc: string,
  mode: SupportStripeMode,
): SupportBankPayoutObservation | null {
  const expectedMetadata = payoutMetadata(command, transferRef);
  const metadata = payout.metadata ?? {};
  const arrivalMs = Number.isSafeInteger(payout.arrival_date) ? payout.arrival_date * 1_000 : Number.NaN;
  const status = String(payout.status).toLowerCase();
  if (!SUPPORT_BANK_PAYOUT_ID.test(payout.id) || payout.amount !== command.amountYen || String(payout.currency).toLowerCase() !== "jpy"
    || payout.livemode !== (mode === "live") || payout.automatic !== false || payout.method !== "standard" || payout.type !== "bank_account"
    || payout.source_type !== sourceType || stripeObjectId(payout.original_payout) !== null || stripeObjectId(payout.reversed_by) !== null
    || !SUPPORT_BANK_PAYOUT_STATUSES.has(status) || !Number.isFinite(arrivalMs)
    || JSON.stringify(Object.keys(metadata).sort()) !== JSON.stringify(Object.keys(expectedMetadata).sort())
    || Object.entries(expectedMetadata).some(([key, value]) => metadata[key] !== value)) return null;
  const failureCode = status === "failed"
    ? (typeof payout.failure_code === "string" && /^[a-z0-9_]{1,120}$/.test(payout.failure_code) ? payout.failure_code : "stripe_payout_failed")
    : null;
  return {
    payoutRef: payout.id,
    status: status.toUpperCase() as SupportBankPayoutObservation["status"],
    expectedArrivalAtUtc: new Date(arrivalMs).toISOString(), failureCode, observedAtUtc,
  };
}

type BankFundingRead = { readonly kind: "ready"; readonly sourceType: "bank_account" | "card" | "fpx" }
  | { readonly kind: "waiting" }
  | { readonly kind: "review_required"; readonly issueCode: string };

async function supportBankFunding(
  stripe: SupportPayoutStripeClient,
  command: SupportPayoutCommand,
  destinationPayment: string,
  sourceType: "bank_account" | "card" | "fpx",
): Promise<BankFundingRead> {
  const options = { stripeAccount: command.destinationAccountRef };
  for (let read = 0; read < 2; read += 1) {
    let balance: Stripe.Balance;
    let sources: Stripe.ApiList<Stripe.BalanceTransaction>;
    try {
      [balance, sources] = await Promise.all([
        stripe.balance.retrieve({}, options),
        stripe.balanceTransactions.list({ currency: "jpy", source: destinationPayment, limit: 100 }, options),
      ]);
    } catch (error) {
      throw new SupportPayoutPreflightError(error);
    }
    if (sources.has_more || !Array.isArray(sources.data) || sources.data.length !== 1) {
      return { kind: "review_required", issueCode: "support_bank_payout_funding_source_ambiguous" };
    }
    const source = sources.data[0]!;
    if ((source.type !== "transfer" && source.type !== "payment") || source.amount !== command.amountYen || source.net !== command.amountYen
      || String(source.currency).toLowerCase() !== "jpy" || stripeObjectId(source.source) !== destinationPayment
      || !["available", "pending"].includes(String(source.status))) {
      return { kind: "review_required", issueCode: "support_bank_payout_funding_source_mismatch" };
    }
    const jpy = balanceOf(balance).find((amount) => amount.currency === "JPY") ?? { currency: "JPY", available: 0, pending: 0 };
    if (jpy.available + jpy.pending !== command.amountYen) {
      return { kind: "review_required", issueCode: "support_bank_payout_balance_unattributed" };
    }
    if (jpy.pending > 0 || source.status === "pending") {
      if (read === 0) continue;
      return { kind: "waiting" };
    }
    if (jpy.available !== command.amountYen || source.status !== "available") {
      return { kind: "review_required", issueCode: "support_bank_payout_balance_unattributed" };
    }
    return { kind: "ready", sourceType };
  }
  return { kind: "waiting" };
}

/**
 * Server-authenticated bank Payout preflight/reconciliation/create. It never changes an account's payout schedule. A manual JP/JPY payout-only
 * Express account, the unreversed immutable Transfer, exact connected-account funding source, and the full JPY available/pending balance must all
 * agree. An uncertain create is never retried.
 */
export async function submitSupportBankPayout(input: SubmitSupportBankPayoutInput): Promise<SupportBankPayoutAnswer> {
  assertSupportPayoutCommand(input.command);
  if (!TRANSFER_ID.test(input.stripeTransferRef) || (input.expectedPayoutRef != null && !SUPPORT_BANK_PAYOUT_ID.test(input.expectedPayoutRef))) {
    throw new ExperiencePaymentsValidationError("The support bank payout identity is malformed.");
  }
  const observedAtUtc = (input.now ?? new Date()).toISOString();
  if (Number.isNaN(Date.parse(observedAtUtc))) throw new ExperiencePaymentsValidationError("The support bank payout read time is invalid.");
  const { stripe, mode } = resolveSupportPayoutClient(input.platformStripeKey, input.stripe, input.stripeMode);
  let account: Stripe.Account;
  let transfer: Stripe.Transfer;
  try {
    [account, transfer] = await Promise.all([
      stripe.accounts.retrieve(input.command.destinationAccountRef),
      stripe.transfers.retrieve(input.stripeTransferRef),
    ]);
  } catch (error) {
    throw new SupportPayoutPreflightError(error);
  }
  const accountFacts = payoutAccountFactsOf(account, input.command.providerId);
  if (account.id !== input.command.destinationAccountRef || accountFacts.mismatch) {
    return { kind: "review_required", issueCode: "support_bank_payout_account_incompatible" };
  }
  const transferEvidence = supportTransferEvidence(transfer, input.command, mode);
  const destinationPayment = stripeObjectId(transfer.destination_payment);
  const sourceType = transfer.source_type;
  if (!transferEvidence || transferEvidence.ref !== input.stripeTransferRef || transfer.source_transaction !== null || destinationPayment === null
    || (sourceType !== "bank_account" && sourceType !== "card" && sourceType !== "fpx")) {
    return { kind: "review_required", issueCode: "support_bank_payout_transfer_mismatch" };
  }

  const options = { stripeAccount: input.command.destinationAccountRef };
  let listed: Stripe.ApiList<Stripe.Payout>;
  try {
    listed = await stripe.payouts.list({ created: { gte: Math.max(0, Math.floor(Date.parse(input.command.createdAtUtc) / 1000) - 300) }, limit: 100 }, options);
  } catch (error) {
    throw new SupportPayoutPreflightError(error);
  }
  if (listed.has_more || !Array.isArray(listed.data)) return { kind: "review_required", issueCode: "support_bank_payout_history_truncated" };
  const candidates = listed.data.filter((payout) => payout.metadata?.source === "niho-experience"
    && payout.metadata?.purpose === "support_bank_payout" && payout.metadata?.command_id === input.command.id.toLowerCase());
  if (candidates.length > 1) return { kind: "review_required", issueCode: "support_bank_payout_duplicate" };
  if (input.expectedPayoutRef && candidates[0]?.id !== input.expectedPayoutRef) {
    return { kind: "review_required", issueCode: "support_bank_payout_identity_mismatch" };
  }
  const candidateRef = input.expectedPayoutRef ?? candidates[0]?.id ?? null;
  if (candidateRef !== null) {
    let retrieved: Stripe.Payout;
    try { retrieved = await stripe.payouts.retrieve(candidateRef, {}, options); }
    catch (error) { throw new SupportPayoutPreflightError(error); }
    const observation = supportBankObservation(retrieved, input.command, input.stripeTransferRef, sourceType, observedAtUtc, mode);
    if (!observation || observation.payoutRef !== candidateRef) {
      return { kind: "review_required", issueCode: "support_bank_payout_mismatch" };
    }
    return { kind: "observed", observation, adopted: input.expectedPayoutRef == null };
  }
  if (input.expectedPayoutRef) return { kind: "review_required", issueCode: "support_bank_payout_identity_missing" };

  if (!supportManualBankAccount(account, accountFacts)) return { kind: "review_required", issueCode: "support_bank_payout_account_incompatible" };
  const funding = await supportBankFunding(stripe, input.command, destinationPayment, sourceType);
  if (funding.kind === "waiting") return { kind: "waiting", reason: "balance_pending" };
  if (funding.kind === "review_required") return funding;
  if (!input.create) return { kind: "ready" };

  let payout: Stripe.Payout;
  try {
    payout = await stripe.payouts.create({
      amount: input.command.amountYen, currency: "jpy", method: "standard", source_type: funding.sourceType,
      metadata: payoutMetadata(input.command, input.stripeTransferRef),
    }, { ...options, idempotencyKey: `experience-support-bank-payout:${input.command.id.toLowerCase()}` });
  } catch (error) {
    const refusal = definitiveRefusal(error);
    if (refusal !== null) return { kind: "not_created", issueCode: `support_bank_payout_${refusal}` };
    throw new SupportBankPayoutCreationUnknownError(error);
  }
  const observation = supportBankObservation(payout, input.command, input.stripeTransferRef, sourceType, observedAtUtc, mode);
  if (!observation) return { kind: "review_required", issueCode: "support_bank_payout_mismatch" };
  return { kind: "observed", observation, adopted: false };
}

export interface FindPayoutAccountInput {
  readonly creationId: string;
  readonly providerId: string;
  /** The row's time: accounts created from a few minutes before to 26 hours after are looked at. */
  readonly rowCreatedAtUtc: string;
  /** Which kind of account the row is (metadata.purpose); `payout` (the Express payout account) when left out. */
  readonly purpose?: "payout" | "direct";
  readonly platformStripeKey?: string;
  readonly stripe?: Pick<Stripe, "accounts">;
  /** The application's canonical mode when recovering a support payout account creation. */
  readonly supportStripeMode?: SupportStripeMode;
}

/**
 * After the idempotency window: the account an earlier, unfinished creation made, found by its metadata.creation_id among the
 * accounts created around the row's time. Null when there is none (the caller asks the office; it never creates another).
 */
export async function findPayoutAccountByCreationId(input: FindPayoutAccountInput): Promise<string | null> {
  if (typeof input.creationId !== "string" || !UUID.test(input.creationId)) throw new ExperiencePaymentsValidationError("creationId must be a UUID.");
  const at = Date.parse(input.rowCreatedAtUtc);
  if (!Number.isFinite(at)) throw new ExperiencePaymentsValidationError("rowCreatedAtUtc must be an instant.");
  if (!input.stripe && input.supportStripeMode) assertSupportStripeKeyMode(input.platformStripeKey, input.supportStripeMode, "support payout onboarding recovery");
  const stripe = accountsClient(input.platformStripeKey, input.stripe as ConnectedAccountStripeClient | undefined);
  const range = { gte: Math.floor(at / 1000) - 300, lte: Math.floor(at / 1000) + 26 * 3600 };
  const found: string[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
    const list = await stripe.accounts.list({ created: range, limit: 100, ...(startingAfter ? { starting_after: startingAfter } : {}) });
    for (const account of list.data) {
      if (account.metadata?.creation_id === input.creationId.toLowerCase() && account.metadata?.provider_id === input.providerId
        && account.metadata?.source === PAYOUT_ACCOUNT_SOURCE && account.metadata?.purpose === (input.purpose === "direct" ? DIRECT_ACCOUNT_PURPOSE : PAYOUT_ACCOUNT_PURPOSE)
        && CONNECTED_ACCOUNT_ID.test(account.id)) found.push(account.id);
    }
    if (!list.has_more || list.data.length === 0) break;
    startingAfter = list.data[list.data.length - 1]!.id;
    if (page === MAX_LIST_PAGES - 1) throw new ExperiencePaymentsValidationError("Too many accounts to look through.");
  }
  if (found.length > 1) throw new ExperiencePaymentsValidationError("More than one account carries this creation id.");
  return found[0] ?? null;
}

/* ---------- the host's own Stripe account (Standard; Epic #700 stage 3c-1, #726, docs/host-payouts.md「3c」) ---------- */

/**
 * The parameters accounts.create is called with for a host's own Stripe account: the host takes the payments (the Direct charge
 * seller). Japan, the full Stripe Dashboard (what "Standard" is), Stripe takes the losses and the host pays Stripe's fees,
 * card payments and transfers (NIHO's make-good Transfer needs it). `business_type` and the payout schedule are the host's own to set.
 */
export interface DirectAccountCreationParams {
  readonly country: "JP";
  readonly controller: {
    readonly losses: { readonly payments: "stripe" };
    readonly fees: { readonly payer: "account" };
    readonly requirement_collection: "stripe";
    readonly stripe_dashboard: { readonly type: "full" };
  };
  readonly capabilities: { readonly card_payments: { readonly requested: true }; readonly transfers: { readonly requested: true } };
  readonly metadata: {
    readonly provider_id: string;
    readonly creation_id: string;
    readonly source: "niho-experience";
    readonly purpose: "direct";
  };
}

export function directAccountCreationParams(input: { readonly providerId: string; readonly creationId: string }): DirectAccountCreationParams {
  if (typeof input.providerId !== "string" || input.providerId.length < 1 || input.providerId.length > 256) {
    throw new ExperiencePaymentsValidationError("providerId must be 1-256 characters.");
  }
  if (typeof input.creationId !== "string" || !UUID.test(input.creationId)) throw new ExperiencePaymentsValidationError("creationId must be a UUID.");
  return {
    country: "JP",
    controller: {
      losses: { payments: "stripe" },
      fees: { payer: "account" },
      requirement_collection: "stripe",
      stripe_dashboard: { type: "full" },
    },
    capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
    metadata: { provider_id: input.providerId, creation_id: input.creationId.toLowerCase(), source: PAYOUT_ACCOUNT_SOURCE, purpose: DIRECT_ACCOUNT_PURPOSE },
  };
}

/** A stored parameter set is sent only if it still says exactly what a host's own account is (it comes out of the database). */
function assertDirectCreationParams(params: DirectAccountCreationParams, creationId: string): void {
  const record = params as unknown as Record<string, unknown>;
  const allowed = ["country", "controller", "capabilities", "metadata"];
  const ok = record !== null && typeof record === "object" && !Array.isArray(record)
    && Object.keys(record).every((key) => allowed.includes(key))
    && params.country === "JP"
    && params.controller?.losses?.payments === "stripe"
    && params.controller?.fees?.payer === "account"
    && params.controller?.requirement_collection === "stripe"
    && params.controller?.stripe_dashboard?.type === "full"
    && isDeepStrictEqual(params.capabilities, { card_payments: { requested: true }, transfers: { requested: true } })
    && params.metadata?.creation_id === creationId.toLowerCase()
    && params.metadata?.source === PAYOUT_ACCOUNT_SOURCE
    && params.metadata?.purpose === DIRECT_ACCOUNT_PURPOSE
    && typeof params.metadata?.provider_id === "string";
  if (!ok) throw new ExperiencePaymentsValidationError("The account parameters are not a host's own account's.");
}

export interface CreateDirectAccountInput {
  readonly creationId: string;
  readonly creationParams: DirectAccountCreationParams;
  readonly platformStripeKey?: string;
  readonly stripe?: PayoutAccountStripeClient;
}

/** accounts.create for a host's own account, with the row's id as the idempotency key (the same 23-hour rule as createPayoutAccount). */
export async function createDirectAccount(input: CreateDirectAccountInput): Promise<{ readonly accountId: string }> {
  if (typeof input.creationId !== "string" || !UUID.test(input.creationId)) throw new ExperiencePaymentsValidationError("creationId must be a UUID.");
  assertDirectCreationParams(input.creationParams, input.creationId);
  const stripe = payoutClient(input.platformStripeKey, input.stripe);
  const account = await stripe.accounts.create(
    input.creationParams as unknown as Stripe.AccountCreateParams,
    { idempotencyKey: `experience-direct-account:${input.creationId.toLowerCase()}` },
  );
  if (typeof account?.id !== "string" || !CONNECTED_ACCOUNT_ID.test(account.id)) throw new ExperiencePaymentsValidationError("Stripe returned an invalid account.");
  if (account.metadata?.creation_id !== input.creationId.toLowerCase() || account.metadata?.provider_id !== input.creationParams.metadata.provider_id) {
    throw new ExperiencePaymentsValidationError("Stripe returned another account.");
  }
  return { accountId: account.id };
}

export interface DirectAccountFacts extends PayoutAccountFacts {
  readonly chargesEnabled: boolean;
  /** card_payments is active (the host can take this site's payments). */
  readonly cardPaymentsActive: boolean;
}

export type DirectAccountStatus = ({ readonly kind: "read" } & DirectAccountFacts) | { readonly kind: "unreachable" };

/**
 * Pure: Stripe's account as the facts of a host's own account. The screen's states are the payout account's (REJECTED for a
 * mismatch or a rejection, IN_PROGRESS until details are submitted, ACTION_REQUIRED for due requirements, READY when nothing is
 * left, VERIFYING otherwise). `payoutReady` here means the account can take payments and receive transfers.
 */
export function directAccountFactsOf(account: Stripe.Account, providerId: string): DirectAccountFacts {
  const requirements = account.requirements;
  const due = codes(requirements?.currently_due);
  const pastDue = codes(requirements?.past_due);
  const pending = codes(requirements?.pending_verification);
  const disabledReason = typeof requirements?.disabled_reason === "string" ? requirements.disabled_reason : "";
  const currency = typeof account.default_currency === "string" ? account.default_currency.toLowerCase() : null;
  const controller = account.controller as { type?: string; losses?: { payments?: string }; fees?: { payer?: string }; requirement_collection?: string; stripe_dashboard?: { type?: string } } | undefined;
  const mismatch = account.country !== "JP"
    || (currency !== null && currency !== "jpy")
    || controller?.losses?.payments !== "stripe"
    || controller?.fees?.payer !== "account"
    || controller?.requirement_collection !== "stripe"
    || controller?.stripe_dashboard?.type !== "full"
    || account.metadata?.provider_id !== providerId
    || account.metadata?.source !== PAYOUT_ACCOUNT_SOURCE
    || account.metadata?.purpose !== DIRECT_ACCOUNT_PURPOSE;
  const detailsSubmitted = account.details_submitted === true;
  const chargesEnabled = account.charges_enabled === true;
  const payoutsEnabled = account.payouts_enabled === true;
  const cardPaymentsActive = account.capabilities?.card_payments === "active";
  const transfersActive = account.capabilities?.transfers === "active";
  const requirementsHash = createHash("sha256").update(JSON.stringify([due, pastDue, disabledReason])).digest("hex");
  const ready = !mismatch && currency === "jpy" && detailsSubmitted && chargesEnabled && payoutsEnabled && cardPaymentsActive && transfersActive
    && due.length === 0 && pastDue.length === 0 && pending.length === 0 && !disabledReason.startsWith("rejected.");
  let state: PayoutAccountState;
  if (mismatch || disabledReason.startsWith("rejected.")) state = "REJECTED";
  else if (!detailsSubmitted) state = "IN_PROGRESS";
  else if (due.length > 0 || pastDue.length > 0) state = "ACTION_REQUIRED";
  else if (ready) state = "READY";
  else state = "VERIFYING";
  return { state, payoutReady: ready, detailsSubmitted, payoutsEnabled, transfersActive, requirementsHash, mismatch, chargesEnabled, cardPaymentsActive };
}

/** Reads a host's own account from Stripe (never from a webhook's payload). */
export async function retrieveDirectAccountStatus(input: RetrievePayoutAccountStatusInput): Promise<DirectAccountStatus> {
  if (typeof input.accountId !== "string" || !CONNECTED_ACCOUNT_ID.test(input.accountId)) throw new ExperiencePaymentsValidationError("accountId must be a Stripe connected account ID.");
  if (typeof input.providerId !== "string" || input.providerId.length < 1) throw new ExperiencePaymentsValidationError("providerId is required.");
  const stripe = accountsClient(input.platformStripeKey, input.stripe as ConnectedAccountStripeClient | undefined);
  let account: Stripe.Account;
  try {
    account = await stripe.accounts.retrieve(input.accountId);
  } catch (error) {
    if (accountOutOfReach(error)) return { kind: "unreachable" };
    throw error;
  }
  if (account?.id !== input.accountId) throw new ExperiencePaymentsValidationError("Stripe returned another account.");
  return { kind: "read", ...directAccountFactsOf(account, input.providerId) };
}

/** An account.updated event of a connected account (the Connect webhook). Only which account: the state is read again. */
export interface VerifiedAccountUpdatedEvent {
  readonly eventId: string;
  readonly eventType: "account.updated";
  readonly connectedAccountId: string;
}

export function isAccountUpdatedEvent(event: VerifiedDirectCheckoutEvent | VerifiedAccountUpdatedEvent): event is VerifiedAccountUpdatedEvent {
  return event.eventType === "account.updated";
}

/**
 * The Connect webhook's verification: `account.updated` of a connected account (which account only), or what
 * verifyDirectCheckoutWebhook accepts. Null for any other event.
 */
export function verifyConnectWebhook(input: VerifyDirectCheckoutWebhookInput): VerifiedDirectCheckoutEvent | VerifiedAccountUpdatedEvent | null {
  if (input.rawBody.byteLength === 0) throw new ExperiencePaymentsValidationError("The raw webhook body is required.");
  if (input.stripeSignature.length === 0 || input.endpointSecret.length === 0) throw new ExperiencePaymentsValidationError("Stripe signature and endpoint secret are required.");
  const stripe = resolveStripeClient(input.platformStripeKey, input.stripe);
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(Buffer.from(input.rawBody), input.stripeSignature, input.endpointSecret);
  } catch (error) {
    throw new ExperiencePaymentsValidationError("Stripe webhook signature verification failed.", { cause: error });
  }
  if (event.type !== "account.updated") return directCheckoutEventOf(event);
  if (!EVENT_ID.test(event.id)) throw new ExperiencePaymentsValidationError("The Stripe event ID is malformed.");
  if (event.account === undefined || !CONNECTED_ACCOUNT_ID.test(event.account)) {
    throw new ExperiencePaymentsValidationError("A valid connected account ID is required on the Stripe event.");
  }
  return { eventId: event.id, eventType: "account.updated", connectedAccountId: event.account };
}
