import { calendarDayLabel } from "@/lib/experience/booking-calendar";

/*
 * 予約入力の日時の書き方 (#884)。予約の前（日時と人数・予約入力）も、席の確保の知らせも、同じ形で書く。
 * 日本時間（Asia/Tokyo）で、日本語は「12月5日（土）18:00–20:00」、英語は「Sat 5 Dec, 6–8 PM Japan time」。
 * 日本語の読者（日本にいる人）には時差の名前を付けない。英語には、日本の時刻であることを言う。
 */

type Locale = "en" | "ja";
const ZONE = "Asia/Tokyo";

function parts(ms: number, locale: Locale) {
  const formatter = new Intl.DateTimeFormat(locale === "ja" ? "ja-JP-u-hc-h23" : "en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit", ...(locale === "ja" ? { hourCycle: "h23" as const } : { hour12: true }) });
  const found: Record<string, string> = {};
  for (const part of formatter.formatToParts(ms)) found[part.type] = part.value;
  return { hour: found.hour ?? "", minute: found.minute ?? "00", period: found.dayPeriod ?? "" };
}

/** "18:00" / "6 PM" (":30" only when there are minutes). */
function clock(ms: number, locale: Locale): string {
  const { hour, minute, period } = parts(ms, locale);
  if (locale === "ja") return `${hour.padStart(2, "0")}:${minute}`;
  return `${hour}${minute === "00" ? "" : `:${minute}`} ${period}`;
}

/** "18:00–20:00" / "6–8 PM" / "11 AM–1 PM": the start, and the end when it is known. */
export function japanTimeRange(startAt: string, endAt: string | null | undefined, locale: Locale): string {
  const start = Date.parse(startAt);
  if (!Number.isFinite(start)) return "";
  const end = endAt ? Date.parse(endAt) : Number.NaN;
  if (!Number.isFinite(end) || end <= start) return clock(start, locale);
  if (locale === "ja") return `${clock(start, "ja")}–${clock(end, "ja")}`;
  const a = parts(start, "en");
  const b = parts(end, "en");
  const left = `${a.hour}${a.minute === "00" ? "" : `:${a.minute}`}`;
  // "6–8 PM" when both are in the same half of the day, else "11 AM–1 PM".
  return a.period === b.period ? `${left}–${clock(end, "en")}` : `${left} ${a.period}–${clock(end, "en")}`;
}

/** "18:00–20:00" / "6–8 PM Japan time": the time of a start, with the zone said for English readers. */
export function japanTimeLabel(startAt: string, endAt: string | null | undefined, locale: Locale): string {
  const range = japanTimeRange(startAt, endAt, locale);
  return locale === "en" && range ? `${range} Japan time` : range;
}

/** "12月5日(土) 18:00–20:00" / "Sat 5 Dec, 6–8 PM Japan time". `date` is the Tokyo day of the start (`YYYY-MM-DD`). */
export function bookingWhenLabel(when: { date: string; startAt: string; endAt?: string | null }, locale: Locale, options: { zone?: boolean } = {}): string {
  const time = options.zone === false ? japanTimeRange(when.startAt, when.endAt, locale) : japanTimeLabel(when.startAt, when.endAt, locale);
  const day = calendarDayLabel(when.date, locale);
  if (!time) return day;
  return locale === "ja" ? `${day} ${time}` : `${day}, ${time}`;
}

/** The Tokyo day (`YYYY-MM-DD`) of an instant. */
export function japanDayKey(ms: number): string {
  const found: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(ms)) found[part.type] = part.value;
  return `${found.year}-${found.month}-${found.day}`;
}

/** "12月4日（金）18:00" / "Fri 4 Dec, 6 PM": a moment in Japan time, for a deadline. */
export function japanMomentLabel(ms: number, locale: Locale): string {
  const day = calendarDayLabel(japanDayKey(ms), locale);
  return locale === "ja" ? `${day} ${clock(ms, "ja")}` : `${day}, ${clock(ms, "en")}`;
}

/** "20:40（日本時間）" / "8:40 PM (Japan time)": when held seats are let go. `zone: false` leaves the zone out ("20:40" / "8:40 PM"). */
export function japanClockLabel(ms: number, locale: Locale, options: { zone?: boolean } = {}): string {
  if (options.zone === false) return clock(ms, locale);
  return locale === "ja" ? `${clock(ms, "ja")}（日本時間）` : `${clock(ms, "en")} (Japan time)`;
}
