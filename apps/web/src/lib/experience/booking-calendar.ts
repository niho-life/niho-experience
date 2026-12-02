import type { Occurrence } from "@niho-experience/api-client";

/*
 * The booking form's month calendar (#638, docs/embed.md「旅行者の流れ」). Pure: the occurrences of every offer in, the
 * months, their week rows and each day's state out. An offer is one 開催枠 of the experience (a schedule rule with its own
 * start time), so a day can hold more than one occurrence. A date is the Tokyo calendar day the availability read gives
 * (`YYYY-MM-DD`); every calculation is on that string and on UTC dates at noon, so the browser's time zone never moves a day.
 */

export type CalendarOccurrence = Pick<Occurrence, "date" | "bookable" | "seatsLeft" | "startAt">;
/** `bookable`: can be chosen. `unavailable`: there is an occurrence, but it cannot be booked. `none`: nothing that day. */
export type CalendarDayState = "bookable" | "unavailable" | "none";
export type CalendarDay<T extends CalendarOccurrence = CalendarOccurrence> = {
  readonly date: string;
  readonly day: number;
  readonly state: CalendarDayState;
  readonly occurrence: T | null;
};
/** A week row, Sunday first; the days before the 1st and after the last day are null. */
export type CalendarWeek<T extends CalendarOccurrence = CalendarOccurrence> = readonly (CalendarDay<T> | null)[];

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `YYYY-MM` of a `YYYY-MM-DD` date, or null for anything else. */
export function monthOf(date: string): string | null {
  const match = DATE.exec(date);
  if (!match) return null;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(Number(match[1]), month)) return null;
  return `${match[1]}-${match[2]}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0, 12)).getUTCDate();
}

function nextMonth(key: string): string {
  const [year, month] = key.split("-").map(Number) as [number, number];
  return month === 12 ? `${String(year + 1).padStart(4, "0")}-01` : `${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}`;
}

/**
 * The months from the first occurrence's month to the last one's, in order. Empty without occurrences. With `days` (the days an
 * availability read speaks for, #965), every month of those days too: a month with nothing on can still be opened and its days pressed.
 */
export function calendarMonths(occurrences: readonly CalendarOccurrence[], days: { readonly first: string; readonly last: string } | null = null): string[] {
  const keys = [...occurrences.map((occurrence) => occurrence.date), ...(days ? [days.first, days.last] : [])]
    .map((date) => monthOf(date)).filter((key): key is string => key !== null).sort();
  if (keys.length === 0) return [];
  const last = keys[keys.length - 1]!;
  const months: string[] = [];
  for (let key = keys[0]!; key <= last; key = nextMonth(key)) months.push(key);
  return months;
}

/** The occurrences of a date, earliest start first: one for each offer held that day. */
export function occurrencesOn<T extends CalendarOccurrence>(occurrences: readonly T[], date: string): T[] {
  return occurrences.filter((occurrence) => occurrence.date === date).sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
}

/** The occurrence a date stands for: its earliest bookable one, else its earliest. */
export function occurrenceOn<T extends CalendarOccurrence>(occurrences: readonly T[], date: string): T | null {
  const same = occurrencesOn(occurrences, date);
  return same.find((occurrence) => occurrence.bookable) ?? same[0] ?? null;
}

export function dayState(occurrences: readonly CalendarOccurrence[], date: string): CalendarDayState {
  const occurrence = occurrenceOn(occurrences, date);
  return occurrence === null ? "none" : occurrence.bookable ? "bookable" : "unavailable";
}

/** One month as week rows, Sunday first. */
export function monthWeeks<T extends CalendarOccurrence>(month: string, occurrences: readonly T[]): CalendarWeek<T>[] {
  if (monthOf(`${month}-01`) === null) return [];
  const [year, monthNumber] = month.split("-").map(Number) as [number, number];
  const leading = new Date(`${month}-01T12:00:00Z`).getUTCDay();
  const days = daysInMonth(year, monthNumber);
  const cells: (CalendarDay<T> | null)[] = Array.from({ length: leading }, () => null);
  for (let day = 1; day <= days; day += 1) {
    const date = `${month}-${String(day).padStart(2, "0")}`;
    const occurrence = occurrenceOn(occurrences, date);
    cells.push({ date, day, state: occurrence === null ? "none" : occurrence.bookable ? "bookable" : "unavailable", occurrence });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: CalendarWeek<T>[] = [];
  for (let start = 0; start < cells.length; start += 7) weeks.push(cells.slice(start, start + 7));
  return weeks;
}

/** The month to open first: the first bookable occurrence's, else the first month; null without occurrences. */
export function initialCalendarMonth(occurrences: readonly CalendarOccurrence[]): string | null {
  const bookable = occurrences.filter((occurrence) => occurrence.bookable).map((occurrence) => monthOf(occurrence.date)).filter((key): key is string => key !== null).sort();
  return bookable[0] ?? calendarMonths(occurrences)[0] ?? null;
}

/**
 * The bookable days nearest a day with nothing on (#965), before or after it: at most `limit`, each the day's earliest
 * bookable start, in date order. The nearer day wins; between two as near, the earlier one.
 */
export function nearestBookableDays<T extends CalendarOccurrence>(occurrences: readonly T[], date: string, limit = 3): T[] {
  const at = calendarDayDate(date).getTime();
  const days = [...new Set(occurrences.filter((occurrence) => occurrence.bookable).map((occurrence) => occurrence.date))]
    .filter((day) => day !== date && monthOf(day) !== null);
  return days
    .map((day) => ({ day, distance: Math.abs(calendarDayDate(day).getTime() - at) }))
    .sort((a, b) => a.distance - b.distance || a.day.localeCompare(b.day))
    .slice(0, limit)
    .sort((a, b) => a.day.localeCompare(b.day))
    .map(({ day }) => occurrenceOn(occurrences.filter((occurrence) => occurrence.bookable), day)!);
}

/** `date` moved by `days` calendar days (`YYYY-MM-DD`). */
export function shiftDay(date: string, days: number): string {
  return new Date(calendarDayDate(date).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

/** `date` moved by `months` months, on the same day or the month's last day when it has fewer (`YYYY-MM-DD`). */
export function shiftMonth(date: string, months: number): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const first = new Date(Date.UTC(year, month - 1 + months, 1, 12));
  const last = daysInMonth(first.getUTCFullYear(), first.getUTCMonth() + 1);
  return `${String(first.getUTCFullYear()).padStart(4, "0")}-${String(first.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

/**
 * The days an availability read speaks for (#965): from the Tokyo day it was counted (`generatedAt`) through `windowDays` days.
 * Outside them, a day with no occurrence is not known to have nothing on. Null when the read does not say.
 */
export function availabilityDays(generatedAt: string | undefined, windowDays: number | undefined): { readonly first: string; readonly last: string } | null {
  const at = generatedAt ? Date.parse(generatedAt) : Number.NaN;
  if (Number.isNaN(at) || !Number.isSafeInteger(windowDays) || windowDays! < 1) return null;
  const first = new Date(at + 9 * 3_600_000).toISOString().slice(0, 10);
  return { first, last: shiftDay(first, windowDays! - 1) };
}

/** The `Date` of a calendar day for formatting with `timeZone: "UTC"` (noon, so no time zone moves it). */
export function calendarDayDate(date: string): Date {
  return new Date(`${date}T12:00:00Z`);
}

/** "Sat 5 Dec" / "12月5日(土)": a calendar day, whatever the browser's time zone. */
export function calendarDayLabel(date: string, locale: "en" | "ja" = "en"): string {
  const day = calendarDayDate(date);
  const formatter = new Intl.DateTimeFormat(locale === "ja" ? "ja-JP" : "en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
  if (locale === "ja") return formatter.format(day);
  return formatter.formatToParts(day).filter((part) => part.type === "weekday" || part.type === "day" || part.type === "month").map((part) => part.value).join(" ");
}

/** "6:00 PM" / "18:00": the start time in Tokyo, as the date options always showed it. */
export function occurrenceStartTime(startAt: string, locale: "en" | "ja" = "en"): string {
  return new Intl.DateTimeFormat(locale === "ja" ? "ja-JP" : "en-US", { timeZone: "Asia/Tokyo", hour: "numeric", minute: "2-digit" }).format(new Date(startAt));
}

/** "6 places left" / "残り6席". */
export function placesLeftLabel(seats: number, locale: "en" | "ja" = "en"): string {
  return locale === "ja" ? `残り${seats}席` : `${seats} ${seats === 1 ? "place" : "places"} left`;
}
