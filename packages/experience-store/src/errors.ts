export class StoreError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "StoreError";
  }
}

export class StoreAccessDeniedError extends StoreError {
  constructor() {
    super("The active provider membership required for this operation was not found.");
    this.name = "StoreAccessDeniedError";
  }
}

/** The caller owns the resource, but a current external permission was explicitly revoked. */
export class StorePermissionDeniedError extends StoreError {
  constructor() {
    super("The current permission required for this operation was revoked.");
    this.name = "StorePermissionDeniedError";
  }
}

export class StoreGuideProductLinkUnavailableError extends StoreError {
  constructor() {
    super("The current relationship or product status no longer allows this guide link.");
    this.name = "StoreGuideProductLinkUnavailableError";
  }
}

export class StoreNotFoundError extends StoreError {
  constructor(resource: string) {
    super(`${resource} was not found in the requested provider scope.`);
    this.name = "StoreNotFoundError";
  }
}

/**
 * Why a change was refused (the calendar's #866, a guide's language #927), so the screen can say what to fix instead of one line for everything. The message stays
 * for logs; this carries nothing about other people or other products.
 */
export type StoreConflictDetail =
  /** Another open occurrence of the same product is in the way (`with`), or the repeat overlaps itself. */
  | { readonly reason: "OVERLAP"; readonly with: { readonly localDate: string; readonly localStartTime: string; readonly durationMinutes: number; readonly sameRule: boolean } }
  /** A booking or a hold sits on the rule (`RULE`) or on the occurrence (`OCCURRENCE`), so its time cannot change. */
  | { readonly reason: "HAS_RESERVATIONS"; readonly scope: "RULE" | "OCCURRENCE" }
  /** Ending the repeat on a day would cut off a booking or a hold after it: the first such day (null when it is a reservation that has to be looked at first). */
  | { readonly reason: "HAS_RESERVATIONS"; readonly scope: "AFTER_END"; readonly firstLocalDate: string | null }
  /** Someone else saved first: the version the form was opened on is no longer the current one. */
  | { readonly reason: "VERSION" }
  /**
   * A guide that has been published even once keeps its language (#927): its public address moves between the English site's `/guides` and
   * the Japanese site's `/ja/guides` with the language, so the address it was published at would stop answering.
   */
  | { readonly reason: "GUIDE_LANGUAGE_LOCKED" }
  /**
   * Another guide already has this address (#927). A slug is global (one address, one guide), so the editor can tell a taken address from a
   * save that lost to another screen, and try a different one instead of freezing the draft.
   */
  | { readonly reason: "GUIDE_SLUG_TAKEN" };

export class StoreConflictError extends StoreError {
  readonly detail: StoreConflictDetail | undefined;

  constructor(message: string, detail?: StoreConflictDetail) {
    super(message);
    this.name = "StoreConflictError";
    this.detail = detail;
  }
}

export class StoreValidationError extends StoreError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "StoreValidationError";
  }
}

/** Too many requests in a window; the caller may try again after `retryAfterSeconds`. */
export class StoreRateLimitedError extends StoreError {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super("Too many requests were made in the current window.");
    this.name = "StoreRateLimitedError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * A booking's messages (#285 slice 6b) take no new message: the booking is no longer confirmed or under payment review
 * (cancelled), or its experience ended more than 30 days ago. The history stays readable.
 */
export class BookingMessagesClosedError extends StoreError {
  constructor() {
    super("This booking no longer takes messages.");
    this.name = "BookingMessagesClosedError";
  }
}

/** The store's subset of NIHO's PublicExperienceCheckoutErrorCode (VALIDATION_ERROR and CHECKOUT_UNAVAILABLE belong to the route). */
export type GuestCheckoutErrorCode =
  | "INPUT_INVALID"
  | "CONSENT_OUTDATED"
  | "OCCURRENCE_INVALID"
  | "ANSWERS_INVALID"
  | "UNAVAILABLE"
  | "FULL"
  | "HOLD_LIMIT"
  | "REQUEST_MISMATCH"
  | "QUESTIONS_CHANGED"
  | "PRICE_CHANGED"
  | "RATE_LIMITED";

export type GuestCheckoutOccurrenceReason = "NOT_SCHEDULED" | "CUTOFF" | "UNAVAILABLE";

export interface GuestCheckoutErrorDetails {
  readonly field?: string;
  readonly questionId?: string;
  readonly seatsLeft?: number;
  readonly currentTotalYen?: number;
  readonly occurrenceReason?: GuestCheckoutOccurrenceReason;
  readonly retryAfterSeconds?: number;
  /** Internal telemetry only; the public checkout error shape never contains this field. */
  readonly rateLimitReason?: "checkout-ip-10m" | "booking-email-60m";
}

/**
 * A refused guest checkout, carrying the fields of NIHO's PublicExperienceCheckoutError so the public
 * route can answer with the same body. The message names the code and field only, never what the
 * guest entered. `retryAfterSeconds` is for the route's Retry-After header (RATE_LIMITED).
 */
export class GuestCheckoutError extends StoreError {
  readonly code: GuestCheckoutErrorCode;
  readonly field: string | null;
  readonly questionId: string | null;
  readonly seatsLeft: number | null;
  readonly currentTotalYen: number | null;
  readonly occurrenceReason: GuestCheckoutOccurrenceReason | null;
  readonly retryable: boolean;
  readonly retryAfterSeconds: number | null;
  readonly rateLimitReason: "checkout-ip-10m" | "booking-email-60m" | null;

  constructor(code: GuestCheckoutErrorCode, details: GuestCheckoutErrorDetails = {}) {
    super(`Guest checkout was refused: ${code}${details.field === undefined ? "" : ` (${details.field})`}.`);
    this.name = "GuestCheckoutError";
    this.code = code;
    this.field = details.field ?? null;
    this.questionId = details.questionId ?? null;
    this.seatsLeft = details.seatsLeft ?? null;
    this.currentTotalYen = details.currentTotalYen ?? null;
    this.occurrenceReason = details.occurrenceReason ?? null;
    // As NIHO: only RATE_LIMITED may be sent again with the same key and content.
    this.retryable = code === "RATE_LIMITED";
    this.retryAfterSeconds = details.retryAfterSeconds ?? null;
    this.rateLimitReason = details.rateLimitReason ?? null;
  }
}

export class BookingUnavailableError extends StoreError {
  readonly reason: string;
  readonly availableSeats: number;

  constructor(reason: string, availableSeats: number) {
    super(`The requested occurrence is not bookable: ${reason}.`);
    this.name = "BookingUnavailableError";
    this.reason = reason;
    this.availableSeats = availableSeats;
  }
}
