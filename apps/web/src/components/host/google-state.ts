import type { HostCalendarData } from "@/experience/calendar-contract";
import { GOOGLE_SYNC_FAILING_TEXT } from "@/host/calendar";

/**
 * What the calendar says about Google, decided in one place (#860). The header's button, the line under the day, the band
 * above the calendar and the Google sheet all read this, so they can never disagree about the same row. It says three
 * things every time: what is happening, what that does to bookings, and what (if anything) the host can do about it.
 */
export type GoogleKind =
  /** Not connected: the way in is the sheet. */
  | "none"
  /** Connected and the busy read is current. */
  | "ok"
  /** Connected, the read is older than it should be, and the screen is already reading it again. */
  | "checking"
  /** The last read failed; new bookings wait for one that works. */
  | "failed"
  /** Google took the permission back, or the connection can no longer be read at all. */
  | "reconnect"
  /** Current, but the view reaches past the last day that has been read. */
  | "partial";

export interface GoogleState {
  readonly kind: GoogleKind;
  /** The one word that follows 「Google カレンダー、」: the header button's name and the sheet's pill. */
  readonly word: string;
  /** The sentence for the line under the day, and for the sheet. */
  readonly line: string;
  /** The header button's dot: nothing, the connected green, or the attention colour. Waiting is never the attention colour. */
  readonly dot: "none" | "ok" | "warn";
  /** The sheet's pill. */
  readonly pill: "ok" | "wait" | "draft";
  /** A band above the calendar, or null: its strength follows what it does to bookings. */
  readonly band: { readonly tone: "stop" | "warn" | "quiet"; readonly text: string } | null;
  /** 「いま確認する」 is useful and the viewer may press it. */
  readonly canSync: boolean;
  /** 「つなぎ直す」 is the way out and the viewer may press it. */
  readonly canReconnect: boolean;
  /** Something needs doing and the viewer is not the OWNER. */
  readonly askOwner: boolean;
}

export const ASK_OWNER_TEXT = "オーナーに確認を頼んでください";

/** "12月5日" in this year, "2027年1月5日" in another. */
export function googleDateLabel(date: string, today: string): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return `${year === Number(today.slice(0, 4)) ? "" : `${year}年`}${month}月${day}日`;
}

/** "12月1日 18:25" in Japan time. */
export function googleCheckedLabel(utc: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(utc));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${Number(part("month"))}月${Number(part("day"))}日 ${part("hour")}:${part("minute")}`;
}

export interface GoogleStateOptions {
  /** Some occurrence in view is closed only because Google has not been confirmed (確認待ち). */
  readonly salesStopped?: boolean;
  /** The screen has read again a few times and the read is still not current. */
  readonly stalled?: boolean;
  /** Today in Japan, for the year of a date. */
  readonly today: string;
}

export function googleState(google: HostCalendarData["google"], { salesStopped = false, stalled = false, today }: GoogleStateOptions): GoogleState {
  const owner = google.canManage;
  const blocking = google.blockingEnabled;
  if (!google.connected) {
    return { kind: "none", word: "未接続", line: owner ? "Google カレンダーとつなぐ" : "Google カレンダーは未接続です", dot: "none", pill: "draft", band: null, canSync: false, canReconnect: false, askOwner: false };
  }
  if (google.needsReconnect) {
    const line = `Google との接続が切れました。${blocking ? "新しい予約を止めています。" : ""}いまの予約はそのままです`;
    return { kind: "reconnect", word: "接続が切れています", line, dot: "warn", pill: "wait", band: blocking ? { tone: "stop", text: line } : null, canSync: false, canReconnect: owner, askOwner: !owner };
  }
  if (google.syncStatus === "FAILED") {
    const line = blocking ? GOOGLE_SYNC_FAILING_TEXT : "Google の予定を読めていません";
    return { kind: "failed", word: "読めません", line, dot: "warn", pill: "wait", band: blocking ? { tone: "stop", text: line } : null, canSync: owner, canReconnect: owner, askOwner: !owner };
  }
  if (google.syncStatus === "STALE") {
    // First the screen is reading again by itself and there is nothing to do; only when that has not helped does it say so.
    if (!stalled) {
      const line = "Google の予定を確認しています";
      return { kind: "checking", word: "確認中", line, dot: "none", pill: "draft", band: blocking ? { tone: "quiet", text: line } : null, canSync: false, canReconnect: false, askOwner: false };
    }
    // A late read closes every occurrence that needs Google (googleBusyStatusForSpan gives all of them STALE), so no "some": salesStopped only decides how strong the band is.
    const line = blocking
      ? "Google の予定をまだ確認できていません。確認できるまで、新しい予約を止めています"
      : "Google の予定をまだ確認できていません";
    return { kind: "checking", word: "未確認", line, dot: "warn", pill: "wait", band: blocking ? { tone: salesStopped ? "warn" : "quiet", text: line } : null, canSync: owner, canReconnect: false, askOwner: !owner };
  }
  if (blocking && google.coveredThrough !== undefined) {
    const line = `${googleDateLabel(google.coveredThrough, today)}より先は、Google の予定をまだ読んでいません`;
    return { kind: "partial", word: "接続中", line, dot: "ok", pill: "ok", band: { tone: salesStopped ? "warn" : "quiet", text: line }, canSync: false, canReconnect: false, askOwner: false };
  }
  return { kind: "ok", word: "接続中", line: "Google カレンダーと接続中", dot: "ok", pill: "ok", band: null, canSync: false, canReconnect: false, askOwner: false };
}

/**
 * What a quiet re-read (while Google's read is late) may change of the data on screen: Google's state, the busy times, and each
 * occurrence's `availabilityReason` (a 確認待ち turning into 受付中). Nothing else. Above all not `overrideVersion` and
 * `salesStateVersion`: a form opened before the re-read is saved against the version it was opened on, so a change made on
 * another screen in the meantime is refused as a conflict rather than overwritten.
 */
export function mergeGoogleRead(current: HostCalendarData, result: HostCalendarData): HostCalendarData {
  if (current.scope !== "MEMBER" || result.scope !== "MEMBER") return current;
  const reasons = new Map(result.occurrences.map((item) => [item.id, item.availabilityReason]));
  return {
    ...current,
    google: result.google,
    busyIntervals: result.busyIntervals,
    occurrences: current.occurrences.map((item) => { const reason = reasons.get(item.id); return reason === undefined ? item : { ...item, availabilityReason: reason }; }),
  };
}
