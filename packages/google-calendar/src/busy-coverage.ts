import { GoogleCalendarError } from "./http.ts";
import { queryGoogleBusyByCalendar, type GoogleBusyCalendar, type GoogleBusyInterval, type GoogleConfig } from "./index.ts";

const DAY_MS = 86_400_000;
/** The longest span one freeBusy request asks for: the length production has always read with. Google refuses much longer ones. */
export const GOOGLE_BUSY_SPAN_DAYS = 91;
/** The spans outside the core stop being asked for after this long, so a slow Google never holds the host's screen. */
const EXTENSION_BUDGET_MS = 15_000;
const MAX_INTERVALS = 10_000;

/** `coreFromUtc`–`coreToUtc` must be read; the rest of `fromUtc`–`toUtc` is read when it can be. */
export interface GoogleBusyWindow {
  fromUtc: string;
  coreFromUtc: string;
  coreToUtc: string;
  toUtc: string;
}

/** What was read: one unbroken range with the core inside it, and the busy time of every calendar in it. */
export interface GoogleBusyCoverage {
  fromUtc: string;
  toUtc: string;
  calendars: readonly GoogleBusyCalendar[];
}

/** Why the range came back shorter than asked. Carries no calendar, account or event. */
export interface GoogleBusyShortfall {
  direction: "past" | "future";
  reason: GoogleCalendarError["reason"] | "TIMEOUT" | "TOO_MANY";
  status?: number;
}

/** A busy time that crosses two spans is in both answers: kept once, joined. */
function merged(intervals: readonly GoogleBusyInterval[]): GoogleBusyInterval[] {
  const result: GoogleBusyInterval[] = [];
  for (const interval of [...intervals].sort((a, b) => a.startUtc.localeCompare(b.startUtc) || a.endUtc.localeCompare(b.endUtc))) {
    const last = result.at(-1);
    if (last && interval.startUtc <= last.endUtc) {
      if (interval.endUtc > last.endUtc) last.endUtc = interval.endUtc;
    } else result.push({ ...interval });
  }
  return result;
}

function spans(fromMs: number, toMs: number): { from: number; to: number }[] {
  const result: { from: number; to: number }[] = [];
  for (let from = fromMs; from < toMs; from += GOOGLE_BUSY_SPAN_DAYS * DAY_MS) result.push({ from, to: Math.min(from + GOOGLE_BUSY_SPAN_DAYS * DAY_MS, toMs) });
  return result;
}

/**
 * The core is all or nothing: any failure in it throws, and the caller closes new bookings (#238). Outside the core a failed span ends
 * that direction only. What was read is returned as the range it is, so availability stays closed beyond it and open inside it.
 */
export async function queryGoogleBusyCoverage(
  config: GoogleConfig,
  accessToken: string,
  calendarIds: readonly string[],
  window: GoogleBusyWindow,
  onShortfall: (shortfall: GoogleBusyShortfall) => void = () => {},
): Promise<GoogleBusyCoverage> {
  const [from, coreFrom, coreTo, to] = [window.fromUtc, window.coreFromUtc, window.coreToUtc, window.toUtc].map(Date.parse) as [number, number, number, number];
  if (![from, coreFrom, coreTo, to].every(Number.isFinite) || from > coreFrom || coreFrom >= coreTo || coreTo > to) throw new TypeError("Invalid busy window");
  const iso = (ms: number) => new Date(ms).toISOString();
  const read = (span: { from: number; to: number }) => queryGoogleBusyByCalendar(config, accessToken, calendarIds, iso(span.from), iso(span.to));
  const answers: (readonly GoogleBusyCalendar[])[] = [];
  let total = 0;
  const keep = (calendars: readonly GoogleBusyCalendar[]) => {
    const count = calendars.reduce((sum, calendar) => sum + calendar.busyIntervals.length, 0);
    if (total + count > MAX_INTERVALS) return false;
    total += count;
    answers.push(calendars);
    return true;
  };

  for (const span of spans(coreFrom, coreTo)) if (!keep(await read(span))) throw new GoogleCalendarError("INVALID_RESPONSE");

  const deadline = Date.now() + EXTENSION_BUDGET_MS;
  const extend = async (direction: GoogleBusyShortfall["direction"], ordered: readonly { from: number; to: number }[], reached: (span: { from: number; to: number }) => void) => {
    for (const span of ordered) {
      if (Date.now() >= deadline) return onShortfall({ direction, reason: "TIMEOUT" });
      let calendars: readonly GoogleBusyCalendar[];
      try {
        calendars = await read(span);
      } catch (error) {
        if (!(error instanceof GoogleCalendarError)) throw error;
        return onShortfall({ direction, reason: error.reason, ...(error.status === undefined ? {} : { status: error.status }) });
      }
      if (!keep(calendars)) return onShortfall({ direction, reason: "TOO_MANY" });
      reached(span);
    }
  };
  let covered = { from: coreFrom, to: coreTo };
  // The past is read backwards, so that a failed span leaves one unbroken range.
  const past: { from: number; to: number }[] = [];
  for (let end = coreFrom; end > from; end -= GOOGLE_BUSY_SPAN_DAYS * DAY_MS) past.push({ from: Math.max(end - GOOGLE_BUSY_SPAN_DAYS * DAY_MS, from), to: end });
  await Promise.all([
    extend("past", past, (span) => { covered = { ...covered, from: span.from }; }),
    extend("future", spans(coreTo, to), (span) => { covered = { ...covered, to: span.to }; }),
  ]);

  return {
    fromUtc: iso(covered.from),
    toUtc: iso(covered.to),
    calendars: calendarIds.map((id) => ({ id, busyIntervals: merged(answers.flatMap((answer) => answer.find((calendar) => calendar.id === id)?.busyIntervals ?? [])) })),
  };
}
