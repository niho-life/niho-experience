import type { GuestCancellationPolicy } from "@niho-experience/experience-store";
import { formatClock } from "./schedule";

/*
 * How a guest booking made on this site reads in English (#285): the confirmation email and the guest's booking
 * page (slice 6) say the date, the party, the price and the cancellation policy in the same words.
 */

export const DATE_LONG = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
/** "Sat 5 Dec": the day without its year, where the year is plain (the booking page's one line). */
export const DAY_SHORT = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
export const DATE_SHORT = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" });

/** A calendar date (YYYY-MM-DD) in words; the date itself, whatever the server's zone. */
export function calendarDate(localDate: string, format: Intl.DateTimeFormat = DATE_LONG): string {
  const [year, month, day] = localDate.split("-").map(Number);
  return format.format(new Date(Date.UTC(year!, month! - 1, day!))).replace(",", "");
}

export const zoneName = (timeZone: string) => (timeZone === "Asia/Tokyo" ? "Japan time" : timeZone);

/** "Fri 13 Nov, 10:00" for an instant in the experience's time zone. */
export function zonedMoment(instant: number, timeZone: string): string {
  const date = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short" }).format(instant).replace(",", "");
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(instant);
  // The clock as the pages before booking write it ("7:00 AM", #885), so a time reads the same before and after booking.
  return `${date}, ${formatClock(clock)}`;
}

export function money(amount: number, currency: string): string {
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 0;
  return format.format(amount / 10 ** digits);
}

export function party(adults: number, children: number): string {
  const parts = [
    ...(adults ? [`${adults} adult${adults === 1 ? "" : "s"}`] : []),
    ...(children ? [`${children} child${children === 1 ? "" : "ren"}`] : []),
  ];
  return parts.join(", ");
}

/** "50%", "12.5%": a refund rate in words. */
export function percentWords(basisPoints: number): string {
  return basisPoints % 100 === 0 ? `${basisPoints / 100}%` : `${(basisPoints / 100).toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}%`;
}

/** What cancelling now returns, in the currency's smallest unit: the rate in force applied to what was paid (the store's own rule, rounded down). */
export function refundNowAmount(totalAmount: number, basisPoints: number): number {
  return Math.floor((totalAmount * basisPoints) / 10_000);
}

/**
 * The terms the booking page words (#885), taken from the booking's view so the page and the confirmation email say the same
 * thing from the same facts. The view keeps the deadline, not the window: the window is the start less the deadline. The
 * policy code reads NONE for a booking made on the owner's own terms (期限と返金割合), so it is the window that says whether
 * anything is refundable, never the code.
 */
export function bookingTermsOf(booking: {
  readonly cancellationPolicy: GuestCancellationPolicy | null;
  readonly cancellationRefundBasisPoints: number;
  readonly freeCancellationUntilUtc: string | null;
  readonly startUtc: string;
  readonly timeZone: string;
}) {
  const deadline = booking.freeCancellationUntilUtc === null ? Number.NaN : Date.parse(booking.freeCancellationUntilUtc);
  return {
    cancellationPolicy: booking.cancellationPolicy ?? ("NONE" as const),
    cancellationWindowMinutesBeforeStart: Number.isFinite(deadline) ? Math.round((Date.parse(booking.startUtc) - deadline) / 60_000) : null,
    cancellationRefundBasisPoints: booking.cancellationRefundBasisPoints,
    startUtc: booking.startUtc,
    timeZone: booking.timeZone,
  };
}

/**
 * Exact configurable refund rule: the confirmation email's words and, with `where: "page"`, the booking page's (the closing
 * clauses point to the page's own "ask to cancel" instead of to a reply to the email). `where: "plain"` is for where there is no button
 * and no booking page yet (the email before approval, a page with no cancel button): the terms alone, pointing nowhere.
 * Custom values come from the booking snapshot.
 */
export function cancellationTermsWords(
  booking: {
    readonly cancellationPolicy: GuestCancellationPolicy | null;
    readonly cancellationWindowMinutesBeforeStart: number | null;
    readonly cancellationRefundBasisPoints: number;
    readonly startUtc: string;
    readonly timeZone: string;
  },
  now: Date,
  where: "email" | "page" | "plain" = "email",
): string | null {
  if (booking.cancellationPolicy === null) return null;
  const page = where === "page";
  const plain = where === "plain";
  const window = booking.cancellationWindowMinutesBeforeStart;
  const refundBasisPoints = booking.cancellationRefundBasisPoints;
  if (window === null) return "This booking is non-refundable.";
  const deadline = Date.parse(booking.startUtc) - window * 60_000;
  if (!Number.isFinite(deadline)) return plain ? "This booking's cancellation refund terms are unavailable." : page ? "This booking's cancellation refund terms are unavailable. You can ask to cancel below and NIHO support will help." : "This booking's cancellation refund terms are unavailable. Open your booking page to ask to cancel, and NIHO support will help.";
  const period = window % 1_440 === 0 ? `${window / 1_440} day${window / 1_440 === 1 ? "" : "s"}`
    : window % 60 === 0 ? `${window / 60} hour${window / 60 === 1 ? "" : "s"}`
      : `${window} minute${window === 1 ? "" : "s"}`;
  const percent = percentWords(refundBasisPoints);
  if (deadline <= now.getTime()) {
    const label = refundBasisPoints === 10_000 ? "Free cancellation" : `${percent} cancellation refund`;
    if (plain) return `${label} ended ${period} before the start.`;
    return page
      ? `${label} ended ${period} before the start. You can still ask to cancel below.`
      : `${label} ended ${period} before the start. You can still ask to cancel from your booking page.`;
  }
  const moment = `${zonedMoment(deadline, booking.timeZone)} ${zoneName(booking.timeZone)}`;
  if (refundBasisPoints === 10_000) {
    return `Free cancellation until ${moment} (${period} before the start). After that, the booking is non-refundable.`;
  }
  // `plain` points at nothing (no button, no booking page): the sentence about where to ask is left out.
  const after = plain ? "" : page ? " After that, you can ask to cancel below." : " After that, you can ask to cancel from your booking page.";
  if (refundBasisPoints === 0) return `You may cancel without a refund until ${moment} (${period} before the start).${after}`;
  return `You can cancel for a ${percent} refund until ${moment} (${period} before the start).${after}`;
}

/** How long a card refund takes to show, as Stripe tells cardholders. */
export const REFUND_TIMING = "Banks usually take 5–10 business days to show a refund on your statement.";

/**
 * Why a booking was cancelled, as the guest reads it (#285 slice 7): the fixed reason the host or support chose,
 * never their own note. An empty string for a reason without words.
 */
export function cancelledBecause(reason: string | null): string {
  switch (reason) {
    case "WEATHER":
      return " because of the weather";
    case "ILLNESS":
      return " because the host is ill or injured";
    case "HOST_UNAVAILABLE":
      return " because the host can't run it on this date";
    default:
      return "";
  }
}

/** "{Host} cancelled this booking because of the weather." and the like; the first words of a notice. */
export function cancelledBy(
  booking: { readonly cancelledBy: "GUEST" | "HOST" | "SUPPORT" | null; readonly cancellationReason: string | null; readonly hostDisplayName: string },
): string {
  if (booking.cancellationReason === "LATE_PAYMENT") {
    return "Your payment reached us after your hold on the place ended, so the booking couldn't be confirmed.";
  }
  if (booking.cancelledBy === "GUEST") return "You cancelled this booking.";
  if (booking.cancelledBy === "HOST") return `${booking.hostDisplayName} cancelled this booking${cancelledBecause(booking.cancellationReason)}. We're very sorry.`;
  if (booking.cancelledBy === "SUPPORT") {
    return booking.cancellationReason === "GUEST_REQUEST"
      ? "NIHO support cancelled this booking, as you asked."
      : `NIHO support cancelled this booking${cancelledBecause(booking.cancellationReason)}.`;
  }
  return "This booking was cancelled.";
}
