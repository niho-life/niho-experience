import { StoreConflictError, StoreValidationError } from "./errors.ts";

/*
 * NIHOサポート 15% の月次の報酬 (#507, docs/experience-sales-plans.md「サポート15%の報酬と月次払い」): the pure rules, with no database and no Stripe.
 *
 *   - A booking belongs to the month of the day the experience was held, in Japan time (`occurrence_snapshot.localDate`, already Asia/Tokyo): an
 *     experience on 11/30 23:30 is November's, one on 12/01 00:00 is December's, whatever time it was booked or paid.
 *   - The month is paid on the 15th of the next month, per host (one statement), with each booking's own breakdown kept.
 *   - A booking's confirmed sale is what was paid minus what was refunded (succeeded refunds) minus what a lost dispute took. NIHO keeps 15% of it,
 *     the cents of the yen rounded down; the rest is the host's. The same yen is never taken off twice (the three sums come from disjoint facts, and
 *     a sum that exceeds the payment is a mismatch for the office, never silently capped).
 *
 * What is not decided is not coded here: a clawback of what a later refund or dispute takes after the payment was sent, a setoff against a later
 * month, an expiry of an unclaimed reward, and a bank-holiday rule for the 15th. `payoutDueOn` is the plain calendar 15th.
 */

export const SUPPORT_SHARE_BASIS_POINTS = 1500;

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])-01$/;
const LOCAL_DATE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function amountOf(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new StoreValidationError(`${name} must be a non-negative integer yen.`);
  return value;
}

/** The confirmed sale of one booking, in yen. Refunds and a lost dispute that together exceed the payment are a mismatch (StoreConflictError). */
export function confirmedSale(capturedYen: number, refundedYen: number, lostDisputeYen: number): number {
  const captured = amountOf(capturedYen, "captured");
  const refunded = amountOf(refundedYen, "refunded");
  const lost = amountOf(lostDisputeYen, "disputed");
  if (refunded + lost > captured) throw new StoreConflictError("Refunds and lost disputes exceed the payment: the same yen would be taken off twice.");
  return captured - refunded - lost;
}

/** NIHO's 15% of a confirmed sale (rounded down) and the host's remainder. 10,000 yen with 2,000 refunded: NIHO 1,200, host 6,800. */
export function supportShare(confirmedYen: number): { readonly niho: number; readonly host: number } {
  const confirmed = amountOf(confirmedYen, "confirmed sale");
  const niho = Math.floor((confirmed * SUPPORT_SHARE_BASIS_POINTS) / 10_000);
  return { niho, host: confirmed - niho };
}

/** The first day of the Japan-time month the experience was held in: `2026-11-30` is `2026-11-01`. */
export function payoutMonthOf(localDate: string): string {
  const match = typeof localDate === "string" ? LOCAL_DATE.exec(localDate) : null;
  if (!match) throw new StoreValidationError("localDate must be a YYYY-MM-DD date.");
  return `${match[1]}-${match[2]}-01`;
}

/** The payment date of a month: the 15th of the next month (the plain calendar date; no bank-holiday rule is decided). */
export function payoutDueOn(payoutMonth: string): string {
  const match = typeof payoutMonth === "string" ? MONTH.exec(payoutMonth) : null;
  if (!match) throw new StoreValidationError("payoutMonth must be the first day of a month (YYYY-MM-01).");
  const year = Number(match[1]);
  const month = Number(match[2]);
  return month === 12 ? `${year + 1}-01-15` : `${match[1]}-${String(month + 1).padStart(2, "0")}-15`;
}

/** The first day of the month after: where a month ends (exclusive). */
export function nextMonth(payoutMonth: string): string {
  return `${payoutDueOn(payoutMonth).slice(0, 7)}-01`;
}

/** The month has ended in Japan time at `nowUtc` (the day after its last day has begun there). Only a closed month is calculated. */
export function monthClosed(payoutMonth: string, nowUtc: Date): boolean {
  if (!(nowUtc instanceof Date) || !Number.isFinite(nowUtc.getTime())) throw new StoreValidationError("nowUtc must be a valid Date.");
  const end = nextMonth(payoutMonth);
  const japanToday = new Date(nowUtc.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return japanToday >= end;
}

/** The most recent Japan-time month that has fully ended at `nowUtc`. */
export function previousClosedPayoutMonth(nowUtc: Date): string {
  if (!(nowUtc instanceof Date) || !Number.isFinite(nowUtc.getTime())) throw new StoreValidationError("nowUtc must be a valid Date.");
  const japanNow = new Date(nowUtc.getTime() + 9 * 60 * 60 * 1000);
  const year = japanNow.getUTCFullYear();
  const month = japanNow.getUTCMonth();
  return month === 0 ? `${year - 1}-12-01` : `${year}-${String(month).padStart(2, "0")}-01`;
}

/** Why a booking, or the host's month, cannot be paid as it stands. The office resolves each; none is guessed. */
export const SUPPORT_PAYOUT_EXCEPTIONS = [
  "NO_PAYOUT_ACCOUNT",
  "PAYOUT_ACCOUNT_NOT_READY",
  "PAYMENT_REVIEW",
  "REFUND_IN_PROGRESS",
  "REFUND_FAILED",
  "DISPUTE_OPEN",
  "AMOUNT_MISMATCH",
  "NO_CAPTURED_PAYMENT",
  "OCCURRENCE_IN_PROGRESS",
  "TRANSFER_RESULT_UNKNOWN",
] as const;
export type SupportPayoutException = (typeof SUPPORT_PAYOUT_EXCEPTIONS)[number];

/** What the database knows of one booking, as plain numbers and flags. */
export interface BookingPayoutFacts {
  readonly bookingId: string;
  readonly status: "CONFIRMED" | "CANCELLED" | "PAYMENT_REVIEW";
  /** The ledger's captured payment for the booking's payment reference; null when there is none. */
  readonly capturedYen: number | null;
  readonly pricedTotalYen: number;
  readonly refundedYen: number;
  readonly lostDisputeYen: number;
  readonly refundInProgress: boolean;
  readonly refundFailedOpen: boolean;
  readonly disputeOpen: boolean;
  /** Immutable booking snapshot. A cross-midnight occurrence still belongs to `localDate`, but cannot settle before this instant. */
  readonly occurrenceEndUtc: string;
}

export interface BookingPayoutLine {
  readonly bookingId: string;
  readonly capturedYen: number;
  readonly refundedYen: number;
  readonly lostDisputeYen: number;
  readonly confirmedYen: number;
  readonly nihoYen: number;
  readonly hostYen: number;
}

/** One booking's line, or the reasons it cannot have one. A booking with an exception contributes nothing to the totals: the month waits for the office. */
export function bookingLine(facts: BookingPayoutFacts, nowUtc: Date = new Date()): { readonly line: BookingPayoutLine | null; readonly exceptions: readonly SupportPayoutException[] } {
  const exceptions: SupportPayoutException[] = [];
  if (!(nowUtc instanceof Date) || !Number.isFinite(nowUtc.getTime())) throw new StoreValidationError("nowUtc must be a valid Date.");
  const occurrenceEnd = Date.parse(facts.occurrenceEndUtc);
  if (!Number.isFinite(occurrenceEnd)) throw new StoreValidationError("occurrenceEndUtc must be an ISO date-time.");
  if (occurrenceEnd > nowUtc.getTime()) exceptions.push("OCCURRENCE_IN_PROGRESS");
  if (facts.status === "PAYMENT_REVIEW") exceptions.push("PAYMENT_REVIEW");
  if (facts.refundInProgress) exceptions.push("REFUND_IN_PROGRESS");
  if (facts.refundFailedOpen) exceptions.push("REFUND_FAILED");
  if (facts.disputeOpen) exceptions.push("DISPUTE_OPEN");
  if (facts.capturedYen === null) {
    // A free booking does not enter the payout ledger. A paid booking still needs a captured payment to reconcile.
    if (facts.pricedTotalYen > 0) exceptions.push("NO_CAPTURED_PAYMENT");
    return { line: null, exceptions };
  }
  if (facts.capturedYen !== facts.pricedTotalYen) exceptions.push("AMOUNT_MISMATCH");
  if (facts.refundedYen + facts.lostDisputeYen > facts.capturedYen) exceptions.push("AMOUNT_MISMATCH");
  if (exceptions.length > 0) return { line: null, exceptions: [...new Set(exceptions)] };
  const confirmedYen = confirmedSale(facts.capturedYen, facts.refundedYen, facts.lostDisputeYen);
  const share = supportShare(confirmedYen);
  return {
    line: { bookingId: facts.bookingId, capturedYen: facts.capturedYen, refundedYen: facts.refundedYen, lostDisputeYen: facts.lostDisputeYen, confirmedYen, nihoYen: share.niho, hostYen: share.host },
    exceptions: [],
  };
}

export interface MonthTotals {
  readonly bookingCount: number;
  readonly capturedYen: number;
  readonly refundedYen: number;
  readonly lostDisputeYen: number;
  readonly confirmedYen: number;
  readonly nihoYen: number;
  readonly hostYen: number;
}

/** The host's month: the sum of the bookings' lines (each rounded on its own, so the statement is exactly its lines), and every exception found. */
export function monthStatement(facts: readonly BookingPayoutFacts[], hostAccount: { readonly exists: boolean; readonly ready: boolean }, nowUtc: Date = new Date()): {
  readonly lines: readonly BookingPayoutLine[];
  readonly totals: MonthTotals;
  readonly exceptions: readonly SupportPayoutException[];
  /** Whether the month can be given a send command: no exception, and something to pay. */
  readonly payable: boolean;
} {
  const lines: BookingPayoutLine[] = [];
  const exceptions = new Set<SupportPayoutException>();
  const seen = new Set<string>();
  for (const booking of facts) {
    // One booking is one line, once: a repeated booking would be paid twice.
    if (seen.has(booking.bookingId)) throw new StoreConflictError("A booking appears twice in one month.");
    seen.add(booking.bookingId);
    const result = bookingLine(booking, nowUtc);
    for (const exception of result.exceptions) exceptions.add(exception);
    if (result.line) lines.push(result.line);
  }
  const sum = (pick: (line: BookingPayoutLine) => number) => lines.reduce((total, line) => total + pick(line), 0);
  const totals: MonthTotals = {
    bookingCount: lines.length, capturedYen: sum((line) => line.capturedYen), refundedYen: sum((line) => line.refundedYen), lostDisputeYen: sum((line) => line.lostDisputeYen),
    confirmedYen: sum((line) => line.confirmedYen), nihoYen: sum((line) => line.nihoYen), hostYen: sum((line) => line.hostYen),
  };
  // A zero-payable month does not need a bank account and must not become a confusing account alert.
  if (totals.hostYen > 0) {
    if (!hostAccount.exists) exceptions.add("NO_PAYOUT_ACCOUNT");
    else if (!hostAccount.ready) exceptions.add("PAYOUT_ACCOUNT_NOT_READY");
  }
  const ordered = SUPPORT_PAYOUT_EXCEPTIONS.filter((exception) => exceptions.has(exception));
  return { lines, totals, exceptions: ordered, payable: ordered.length === 0 && totals.hostYen > 0 };
}
