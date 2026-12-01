import type { GoogleSyncStatus } from "@niho-experience/experience-domain";
import type { GoogleCalendarConfiguration } from "./types.ts";
import { effectiveGoogleSyncStatus } from "./validation.ts";

/**
 * How much of the provider-wide Google busy read can be trusted (#860). One rule for both readers of the one
 * `provider_google_calendars` row: a booking's inventory (per occurrence) and the host calendar screen (per view). They
 * used to compare different things — an occurrence's own span against the read window, and a whole week or month,
 * past days included — so a screen could say "not confirmed" while every upcoming occurrence was open.
 */

/** The last read spans [startUtc, endUtc]. A read with no recorded window covers nothing. */
export function googleBusyCovers(google: GoogleCalendarConfiguration | undefined, startUtc: string, endUtc: string): boolean {
  return google?.coverageStartUtc !== undefined && google.coverageEndUtc !== undefined
    && google.coverageStartUtc <= startUtc && google.coverageEndUtc >= endUtc;
}

/**
 * What a booking needs to know about an occurrence's span (with its busy buffers): FRESH only when the read is recent
 * and its window holds the span. Anything else, a failed read included, is not usable for this span. Closing is the
 * safe side, so the booking path keeps this as strict as it was.
 */
export function googleBusyStatusForSpan(
  google: GoogleCalendarConfiguration | undefined,
  startUtc: string,
  endUtc: string,
  nowUtc: string,
): GoogleSyncStatus {
  if (google === undefined || !googleBusyCovers(google, startUtc, endUtc)) return "STALE";
  return effectiveGoogleSyncStatus(google.syncStatus, google.freshUntilUtc, nowUtc);
}

export interface GoogleBusyScreenState {
  /**
   * The read as of now, whatever week or month is on screen: FAILED when the last read failed; FRESH when it is recent
   * and its window holds this moment; STALE otherwise (never read, or older than the freshness).
   */
  readonly status: GoogleSyncStatus;
  /**
   * Only while FRESH and only when the view reaches past what is read: the end of the window. Days after it cannot be
   * booked yet (their occurrences are 確認待ち). Days before the window need no word: they are in the past.
   */
  readonly coveredThroughUtc?: string;
}

/** The host calendar's reading of the same row for a view that ends at `untilUtc`. Agrees with `googleBusyStatusForSpan` on every span that starts now or later. */
export function googleBusyScreenState(
  google: GoogleCalendarConfiguration,
  untilUtc: string,
  nowUtc: string,
): GoogleBusyScreenState {
  if (google.syncStatus === "FAILED") return { status: "FAILED" };
  // "Now" is the one moment every bookable span starts at or after, so the read must hold it to be called current.
  const status = googleBusyStatusForSpan(google, nowUtc, nowUtc, nowUtc);
  if (status !== "FRESH") return { status };
  return google.coverageEndUtc !== undefined && untilUtc > google.coverageEndUtc
    ? { status, coveredThroughUtc: google.coverageEndUtc }
    : { status };
}
