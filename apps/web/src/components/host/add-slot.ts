import type { HostCalendarData } from "@/experience/calendar-contract";

/**
 * 開催日を追加するときの「いつ」の決め方（#866）。開始がもう過ぎている日時、受付の締切がもう過ぎている日時は作らせず、
 * 初めに出す日時は「受付の締切前の、次の空いている枠」にする。日付は日本時間。サーバーは過去の開始だけを断る（route）ので、
 * 締切と重なりは画面で止める。
 */
const MINUTE = 60_000;
const STEP = 30;
const SEARCH_DAYS = 60;

type Occurrence = HostCalendarData["occurrences"][number];
export type Interval = { readonly startMs: number; readonly endMs: number };

/** "now" for the sheet, read in one place so a test can pass its own. */
export const nowMs = (): number => Date.now();

export function startMs(day: string, time: string): number {
  return Date.parse(`${day}T${time}:00+09:00`);
}

/** 開始の時刻から受付の締切の分を引いた時刻。 */
export function deadlineMs(day: string, time: string, cutoffMinutes: number): number {
  return startMs(day, time) - cutoffMinutes * MINUTE;
}

/** ok：まだ作れる。past：開始がもう過ぎている。closed：開始はまだだが、受付の締切が過ぎている。 */
export type SlotStatus = "ok" | "past" | "closed";
export function slotStatus(day: string, time: string, cutoffMinutes: number, now: number): SlotStatus {
  const start = startMs(day, time);
  if (!Number.isFinite(start)) return "ok";
  if (start <= now) return "past";
  return start - cutoffMinutes * MINUTE <= now ? "closed" : "ok";
}

/** "12/5 16:00"（日本時間）。受付は ここまで。 */
export function monthDayTimeLabel(ms: number): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${Number(part("month"))}/${Number(part("day"))} ${part("hour")}:${part("minute")}`;
}

/** "受付は 12/5 16:00 まで"の日時。開催の開始から、その回の受付の締切の分を引く。 */
export function bookingDeadlineLabel(item: Pick<Occurrence, "startUtc" | "bookingCutoffMinutes">): string {
  return monthDayTimeLabel(Date.parse(item.startUtc) - item.bookingCutoffMinutes * MINUTE);
}

/** "2時間"・"30分"・"1時間30分"。受付の締切（開始の何時間前か）の言い方。 */
export function minutesPhrase(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours ? `${hours}時間` : ""}${rest || !hours ? `${rest}分` : ""}`;
}

const timeAt = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const addDay = (day: string, count: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);

/** "18:00–20:00"。 */
export function windowLabel(localStartTime: string, durationMinutes: number): string {
  const [hour, minute] = localStartTime.split(":").map(Number) as [number, number];
  const end = hour * 60 + minute + durationMinutes;
  return `${localStartTime}–${timeAt(Math.floor(end / 60) % 24 * 60 + end % 60)}`;
}

/** その日に、受付の締切前に始められる時刻がひとつでもあるか。今日より前は無い、今日より後は必ずある。 */
export function canAddOnDay(day: string, today: string, cutoffMinutes: number, now: number): boolean {
  if (day < today) return false;
  if (day > today) return true;
  for (let minutes = 0; minutes < 24 * 60; minutes += STEP) if (slotStatus(day, timeAt(minutes), cutoffMinutes, now) === "ok") return true;
  return false;
}

/** 同じ体験の、受付中の開催（休止中は重ならない。サーバーの検査と同じ）。 */
export function openIntervals(occurrences: readonly Occurrence[], experienceId: string): Interval[] {
  return occurrences.filter((item) => item.experienceId === experienceId && item.status === "OPEN")
    .map((item) => ({ startMs: Date.parse(item.startUtc), endMs: Date.parse(item.endUtc) }));
}

export function overlapping(day: string, time: string, durationMinutes: number, intervals: readonly Interval[]): Interval | null {
  const start = startMs(day, time);
  const end = start + durationMinutes * MINUTE;
  return intervals.filter((item) => item.startMs < end && item.endMs > start).sort((a, b) => a.startMs - b.startMs)[0] ?? null;
}

/** 同じ体験の受付中の開催と重なるなら、その開催（日付・開始・長さ）。 */
export function occurrenceInTheWay(day: string, time: string, durationMinutes: number, occurrences: readonly Occurrence[], experienceId: string): Occurrence | null {
  const start = startMs(day, time);
  const end = start + durationMinutes * MINUTE;
  return occurrences.filter((item) => item.experienceId === experienceId && item.status === "OPEN" && Date.parse(item.startUtc) < end && Date.parse(item.endUtc) > start)
    .sort((a, b) => a.startUtc.localeCompare(b.startUtc))[0] ?? null;
}


export type RepeatKind = "ONCE" | "WEEKLY" | "DAILY" | "WEEKENDS" | "SELECTED_WEEKDAYS";
const WEEKDAY_IDS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"] as const;

/**
 * 追加しようとしている繰り返しの、最初の開催日（今日から14日のあいだ）。開始日（`day`）そのものではなく、規則に当てはまる日だけ：
 * 「土日」を火曜から始めれば最初は土曜、「毎週」なら開始日の曜日（#866）。
 */
export function occurrenceDates(day: string, repeat: RepeatKind, weekdays: readonly string[], limit = 14): string[] {
  if (repeat === "ONCE") return [day];
  const startWeekday = WEEKDAY_IDS[new Date(`${day}T00:00:00Z`).getUTCDay()]!;
  const dates: string[] = [];
  for (let offset = 0; offset <= limit; offset += 1) {
    const date = addDay(day, offset);
    const weekday = WEEKDAY_IDS[new Date(`${date}T00:00:00Z`).getUTCDay()]!;
    const matches = repeat === "DAILY" || (repeat === "WEEKLY" && weekday === startWeekday) || (repeat === "WEEKENDS" && (weekday === "SATURDAY" || weekday === "SUNDAY"))
      || (repeat === "SELECTED_WEEKDAYS" && weekdays.includes(weekday));
    if (matches) dates.push(date);
  }
  return dates;
}

/**
 * その繰り返しがまだ作れるか：まだ受付できる開催が1回でもあれば ok。なければ、締切だけが過ぎている（closed）か、どれも始まっている（past）か。
 * 開催日が無い（曜日を選んでいない）ときは、ほかの検査に任せて ok。
 */
export function ruleSlotStatus(dates: readonly string[], time: string, cutoffMinutes: number, now: number): SlotStatus {
  if (dates.length === 0) return "ok";
  const statuses = dates.map((date) => slotStatus(date, time, cutoffMinutes, now));
  return statuses.includes("ok") ? "ok" : statuses.includes("closed") ? "closed" : "past";
}

/** 開催日のどれかが、同じ体験の受付中の開催と重なるなら、その開催。 */
export function occurrenceInTheWayOnDates(dates: readonly string[], time: string, durationMinutes: number, occurrences: readonly Occurrence[], experienceId: string): Occurrence | null {
  for (const date of dates) {
    const found = occurrenceInTheWay(date, time, durationMinutes, occurrences, experienceId);
    if (found) return found;
  }
  return null;
}

/**
 * 初めに出す日時：選んだ日時から、受付の締切前で、同じ体験の受付中の開催と重ならない、次の枠。同じ日の30分刻みで進み、
 * その日に無ければ翌日以降の同じ時刻で探す。選んだ日時がそのまま使えるときは動かさない（`moved` が偽）。
 */
export function nextOpenSlot(input: {
  day: string; time: string; cutoffMinutes: number; durationMinutes: number; now: number; occupied: readonly Interval[];
}): { day: string; time: string; moved: boolean } {
  const { cutoffMinutes, durationMinutes, now, occupied } = input;
  const usable = (day: string, time: string) => slotStatus(day, time, cutoffMinutes, now) === "ok" && overlapping(day, time, durationMinutes, occupied) === null;
  if (usable(input.day, input.time)) return { day: input.day, time: input.time, moved: false };
  const [hour, minute] = input.time.split(":").map(Number) as [number, number];
  const original = hour * 60 + minute;
  for (let offset = 0; offset < SEARCH_DAYS; offset += 1) {
    const day = addDay(input.day, offset);
    // The chosen day: later times the same day. Other days: the time that was asked for, then later ones.
    for (let minutes = Math.ceil((offset === 0 ? original + 1 : original) / STEP) * STEP; minutes < 24 * 60; minutes += STEP) {
      if (usable(day, timeAt(minutes))) return { day, time: timeAt(minutes), moved: true };
    }
  }
  return { day: input.day, time: input.time, moved: false };
}
