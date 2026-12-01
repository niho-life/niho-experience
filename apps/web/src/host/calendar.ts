import { monthDayJa } from "./format";
import type { StatusLabel } from "./status";
import type { HostBusyCalendar, HostCalendarSettings, HostGoogleCalendar, HostGoogleCalendarStatus, HostGoogleConnection } from "./types";

/*
 * 設定 › カレンダー (#109, Epic #103) as the screens show it: the Google Calendar's three states,
 * what each change does and says, the bookings feed's address, and ホーム's card while Google is
 * not connected. Plain data and rules (no server code), shared by the settings and home pages.
 */

export const GOOGLE_CALENDAR_STATUS: Record<HostGoogleCalendarStatus, StatusLabel> = {
  // Connecting is the host's choice, not something missing: the quiet tone.
  disconnected: { label: "未接続", tone: "draft" },
  connected: { label: "接続中", tone: "ok" },
  revoked: { label: "接続が切れました", tone: "wait" },
};

export const CALENDAR_BLOCK_LABEL = "予定がある時間は予約を受け付けない";
export const CALENDAR_BLOCK_DETAIL = "選んだカレンダーの予定と重なる回は、体験サイトで満席と同じ扱いになります（理由は予約者に出しません）";
export const CALENDAR_WRITE_LABEL = "確定した予約をカレンダーに書き込む";
export const CALENDAR_WRITE_DETAIL = "人数と食べものの希望を予定のメモに入れます。予約者の連絡先は入れません";
export const CALENDAR_ICS_TEXT = "Apple・Outlook などに予約の一覧を表示します";

export const CALENDAR_LOAD_FAILED_TEXT = "カレンダーの設定を読み込めませんでした。時間をおいて、もう一度お試しください。";
export const GOOGLE_DISCONNECTED_TEXT = "Google カレンダーの接続を切りました。予約はそのままです";
export const GOOGLE_DISCONNECT_FAILED_TEXT = "接続を切れませんでした。時間をおいて、もう一度お試しください。";
/** 空きの確認 while the busy reads fail: the experience site closes new bookings until one succeeds (#238). */
export const GOOGLE_SYNC_FAILING_TEXT = "Google の予定を読めないため、新しい予約を止めています";
/**
 * Google との接続が切れた（Google が許可を取り消した・接続を読める人がいない）とき、いま受付がどうなっているか（#866）。
 * カレンダー・設定・ホームが同じ文を使う。`blocking` は「予定がある時間は予約を受け付けない」設定のとき。
 */
export function googleLostText(blocking: boolean): string {
  return `Google との接続が切れました。${blocking ? "新しい予約を止めています。" : ""}いまの予約はそのままです`;
}
/** ...のあと、あなたがすること。 */
export const GOOGLE_RECONNECT_ACTION_TEXT = "もう一度つなぐと、Google の予定を確かめて受付を再開します";
/**
 * 接続を切る前の確認：切ったあと、受付と予約がどうなるか。カレンダーの Google の画面と設定が同じ文を使う。会場・講師の Google を使っている
 * ときは、その確認が保留になり、その体験の新しい予約が止まる（`RESOURCE_GOOGLE_UNAVAILABLE`）ことも言う。
 */
export function googleDisconnectEffectText(resourceBlocking: boolean): string {
  return resourceBlocking
    ? "予約は消えません。会場・講師の Google を使っている体験は、つなぎ直すか「使わない」に変えるまで、新しい予約を止めます。ほかの体験は、Google に予定がある時間にも予約が入るようになります。"
    : "予約は消えません。書き込んだ予定は残ります。Google に予定がある時間にも、予約が入るようになります。";
}
export const CALENDAR_FEED_ISSUED_TEXT = "URL を作りました";
export const CALENDAR_FEED_RENEWED_TEXT = "URL を作り直しました。登録したカレンダーで、新しい URL を登録し直してください";
export const CALENDAR_FEED_REVOKED_TEXT = "URL を止めました。登録したカレンダーには予約が届かなくなります";
export const CALENDAR_FEED_ISSUE_FAILED_TEXT = "URL を作れませんでした。時間をおいて、もう一度お試しください。";
export const CALENDAR_FEED_REVOKE_FAILED_TEXT = "URL を止められませんでした。時間をおいて、もう一度お試しください。";
export const CALENDAR_FEED_OWNER_ONLY_TEXT = "カレンダーの URL はオーナーが作れます";

/** A Google sign-in that has not happened: nothing chosen, NIHO's defaults for when it does. */
export const GOOGLE_NOT_CONNECTED: HostGoogleCalendar = { status: "disconnected", account: null, busyCalendars: [], blockBusy: true, writeBookings: true, writeCalendarId: null };

/** The Google row: its pill, one sentence, and the button that (re)connects; null while connected. */
export interface GoogleCalendarView {
  status: StatusLabel;
  text: string;
  connect: "つなぐ" | "もう一度つなぐ" | null;
  /** The switches, the calendars and 接続を切る (connected only). */
  settings: boolean;
}

export function googleCalendarView(google: HostGoogleCalendar): GoogleCalendarView {
  const status = GOOGLE_CALENDAR_STATUS[google.status];
  if (google.status === "connected") return { status, text: google.account ?? "Google アカウント", connect: null, settings: true };
  if (google.status === "revoked") return { status, text: `${googleLostText(google.blockBusy)}。${GOOGLE_RECONNECT_ACTION_TEXT}`, connect: "もう一度つなぐ", settings: false };
  return { status, text: "つなぐと、予定がある時間は予約を受け付けません", connect: "つなぐ", settings: false };
}

/** What the preview's カレンダー lets the host press. */
export interface CalendarPanelControls {
  /** つなぐ / もう一度つなぐ. */
  connect: boolean;
  /** The switches, the calendars, 接続を切る and URL を作り直す. */
  change: boolean;
  /** URL をコピー: whenever there is an address to copy. */
  copy: boolean;
}

/**
 * Everything works in the preview (on screen only, with its synthetic Google account). http mode has its own panel
 * (HostLiveCalendarPanel: the experience DB's Google connection and bookings feed, HostCalendarLoad).
 */
export function calendarPanelControls(calendar: HostCalendarSettings, preview: boolean, connection: HostGoogleConnection | null): CalendarPanelControls {
  return { connect: preview && connection !== null, change: preview, copy: calendar.icsUrl !== null };
}

/** The calendars bookings can be written to (Google's own subscriptions, such as holidays, cannot). */
export function writableCalendars(google: HostGoogleCalendar): HostBusyCalendar[] {
  return google.busyCalendars.filter((calendar) => calendar.writable);
}

/** A hint under the calendars when blocking is on but no calendar is chosen; null otherwise. */
export function busyCalendarsHint(google: HostGoogleCalendar): string | null {
  if (google.status !== "connected" || !google.blockBusy) return null;
  return google.busyCalendars.some((calendar) => calendar.checked) ? null : "カレンダーを 1 つ以上選ぶと、予定がある時間の予約を止めます";
}

/** A color Google gave, or none: only #rrggbb is drawn (it never reaches CSS as anything else). */
export function calendarColor(color: string): string | null {
  return /^#[0-9a-f]{6}$/i.test(color) ? color : null;
}

/** What the host does in カレンダー. Each one shows at once and says what changed. */
export type CalendarChange =
  /** つなぐ / もう一度つなぐ: Google's sign-in brought this account (a revoked one keeps its own and its choices). */
  | { kind: "connect"; connection: HostGoogleConnection }
  | { kind: "disconnect" }
  | { kind: "block"; on: boolean }
  | { kind: "busy"; id: string; checked: boolean }
  | { kind: "write"; on: boolean }
  | { kind: "write-to"; id: string }
  /** URL を作り直す: the old address stops working. */
  | { kind: "new-ics"; url: string };

export interface CalendarChangeResult {
  calendar: HostCalendarSettings;
  /** Said in the panel's role=status; null when nothing changed. */
  message: string | null;
}

const unchanged = (calendar: HostCalendarSettings): CalendarChangeResult => ({ calendar, message: null });

function nameOf(google: HostGoogleCalendar, id: string | null): string {
  return google.busyCalendars.find((calendar) => calendar.id === id)?.name ?? "カレンダー";
}

/** The first calendar bookings can go to, when none is chosen (or the chosen one cannot take them). */
function writeTarget(google: HostGoogleCalendar): string | null {
  const writable = writableCalendars(google);
  return writable.some((calendar) => calendar.id === google.writeCalendarId) ? google.writeCalendarId : (writable[0]?.id ?? null);
}

/**
 * One change to カレンダー, and what to say about it. The switches and the calendars only change a
 * connected calendar; connecting a revoked one brings back its account and its choices.
 */
export function applyCalendarChange(calendar: HostCalendarSettings, change: CalendarChange): CalendarChangeResult {
  const { google } = calendar;
  const connected = google.status === "connected";
  const withGoogle = (next: HostGoogleCalendar, message: string): CalendarChangeResult => ({ calendar: { ...calendar, google: next }, message });

  switch (change.kind) {
    case "connect": {
      if (connected) return unchanged(calendar);
      if (google.status === "revoked" && google.account) return withGoogle({ ...google, status: "connected" }, `Google カレンダーにもう一度つなぎました（${google.account}）`);
      const fresh: HostGoogleCalendar = { ...GOOGLE_NOT_CONNECTED, status: "connected", account: change.connection.account, busyCalendars: change.connection.calendars };
      return withGoogle({ ...fresh, writeCalendarId: writeTarget(fresh) }, `Google カレンダーをつなぎました（${change.connection.account}）`);
    }
    case "disconnect":
      if (google.status === "disconnected") return unchanged(calendar);
      return withGoogle(GOOGLE_NOT_CONNECTED, GOOGLE_DISCONNECTED_TEXT);
    case "new-ics":
      return { calendar: { ...calendar, icsUrl: change.url }, message: CALENDAR_FEED_RENEWED_TEXT };
    case "block":
      if (!connected) return unchanged(calendar);
      return withGoogle({ ...google, blockBusy: change.on }, change.on ? "予定がある時間は予約を受け付けません" : "予定がある時間も予約を受け付けます");
    case "busy": {
      if (!connected || !google.busyCalendars.some((entry) => entry.id === change.id)) return unchanged(calendar);
      const busyCalendars = google.busyCalendars.map((entry) => (entry.id === change.id ? { ...entry, checked: change.checked } : entry));
      const name = nameOf(google, change.id);
      return withGoogle({ ...google, busyCalendars }, change.checked ? `「${name}」の予定がある時間は予約を受け付けません` : `「${name}」の予定は見ません`);
    }
    case "write": {
      if (!connected) return unchanged(calendar);
      if (!change.on) return withGoogle({ ...google, writeBookings: false }, "予約をカレンダーに書き込みません");
      const writeCalendarId = writeTarget(google);
      return withGoogle({ ...google, writeBookings: true, writeCalendarId }, `確定した予約を「${nameOf(google, writeCalendarId)}」に書き込みます`);
    }
    case "write-to":
      if (!connected || !writableCalendars(google).some((entry) => entry.id === change.id)) return unchanged(calendar);
      return withGoogle({ ...google, writeCalendarId: change.id }, `確定した予約を「${nameOf(google, change.id)}」に書き込みます`);
  }
}

/**
 * The bookings feed at a new address (the preview's URL を作り直す): the same address with `token`
 * in place of the secret part before `bookings.ics`. http mode's is made on the server (calendar-server.ts).
 */
export function renewIcsUrl(url: string, token: string): string {
  return url.replace(/\/[^/]+\/bookings\.ics$/, `/${token}/bookings.ics`);
}

/** ホーム's card while Google Calendar is not connected (or lost its access). */
export interface HomeCalendarPrompt {
  title: string;
  text: string;
  action: string;
}

/**
 * The card on ホーム, or null: only while the calendar is not connected (or lost its access), and only where the
 * host can connect it. `google` is null where it cannot: http mode for anyone but the OWNER, or without Google's
 * sign-in configured (HostCalendarLoad).
 */
export function homeCalendarPrompt(google: HostGoogleCalendar | null): HomeCalendarPrompt | null {
  if (google?.status === "revoked") return { title: "Google カレンダーの接続が切れました", text: `${googleLostText(google.blockBusy).replace("Google との接続が切れました。", "")}。${GOOGLE_RECONNECT_ACTION_TEXT}`, action: "もう一度つなぐ" };
  if (google?.status === "disconnected") return { title: "Google カレンダーをつなぐ", text: "予定がある時間は予約を受け付けません", action: "つなぐ" };
  return null;
}

/** 空きの確認 in http mode: when Google's busy times were last read, and whether reading them keeps failing. */
export interface HostGoogleSync {
  /** YYYY-MM-DDTHH:MM in Japan; null before the first read. */
  lastCheckedAt: string | null;
  /** The reads fail (not because Google refused the connection: that is `revoked`). */
  failing: boolean;
}

/**
 * 設定 › カレンダー and ホーム's card in http mode (#109), from the experience DB for the provider's OWNER (NIHO's role and
 * the DB's own membership). Closed keeps today's link to the calendar: the preview, anyone else, or no experience DB.
 */
export type HostCalendarLoad =
  | {
      status: "live";
      /** null where Google's sign-in is not configured: nothing to connect, so neither the row nor ホーム's card. */
      google: HostGoogleCalendar | null;
      /** While connected only. */
      googleSync: HostGoogleSync | null;
      /** ほかのカレンダーで見る: its address (null until the OWNER makes one); null while the feed's flag is off. */
      feed: { url: string | null } | null;
    }
  | { status: "closed" }
  | { status: "error" };

/** The Google row's sentence in http mode: what a connection does, or what it does now. */
export function liveGoogleText(google: HostGoogleCalendar): string {
  if (google.status === "connected") return google.blockBusy ? "予定がある時間は予約を受け付けません" : "予定がある時間も予約を受け付けます";
  return googleCalendarView(google).text;
}

/**
 * 空きの確認's lines in http mode (connected and checking busy times only; none otherwise): what the busy times do, and
 * when they were last read or that reading them fails.
 */
export function liveGoogleSyncLines(google: HostGoogleCalendar, sync: HostGoogleSync | null): { text: string; tone: "muted" | "warn" }[] {
  if (google.status !== "connected" || !google.blockBusy) return [];
  const detail = { text: "選択したカレンダーの予定と重なる回は、体験サイトで満席と同じ扱いになります（理由は予約者に出しません）", tone: "muted" as const };
  if (sync?.failing) return [detail, { text: GOOGLE_SYNC_FAILING_TEXT, tone: "warn" }];
  const checked = sync?.lastCheckedAt ? `最後に確かめた時刻 ${monthDayJa(sync.lastCheckedAt.slice(0, 10))} ${sync.lastCheckedAt.slice(11, 16)}` : "まだ Google の予定を確かめていません";
  return [detail, { text: checked, tone: "muted" }];
}
