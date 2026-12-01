import type { HostProviderRole } from "@/lib/host/providers";
import type { HostNotificationItem, HostNotificationKey, HostNotificationSettings } from "./types";

/*
 * 設定 › 通知 (#109, Epic #103): the notifications a provider gets, in the order of niho-app spec
 * §17.4, what each one is and when it comes, and which the host may turn off. The experience DB
 * keeps the three the OWNER may stop (ADR 0002, migration 0020) and answers every key in this
 * order; the screen still drops a key it does not know and fills in one that is missing. Plain
 * data and rules (no server code), shared by the settings page, its form and its server action.
 */

export interface NotificationDefinition {
  key: HostNotificationKey;
  label: string;
  /** When it comes, in one line. */
  when: string;
  /** The host may turn it off. The others always come. */
  stoppable: boolean;
}

export const NOTIFICATIONS: readonly NotificationDefinition[] = [
  { key: "NEW_BOOKING", label: "新しい予約・申込", when: "承認待ちの申込と予約の確定 · すぐに", stoppable: false },
  { key: "CANCELLATION", label: "予約の取消", when: "予約者の取消・取消の依頼・期限切れ", stoppable: false },
  { key: "GUEST_MESSAGE", label: "予約前の質問・予約者からの連絡", when: "日本語訳つきで届きます", stoppable: true },
  { key: "DAY_BEFORE_SUMMARY", label: "前日の参加者のまとめ", when: "毎日 18:00 · 翌日に確定の予約があるときだけ", stoppable: true },
  { key: "NEW_REVIEW", label: "新しいレビュー", when: "投稿されたとき · すぐに", stoppable: true },
  { key: "EMAIL_DELIVERY_FAILED", label: "予約者へのメールの不達", when: "相手のメールサーバーが不達を返したとき", stoppable: false },
  { key: "LISTING_SUSPENSION", label: "掲載の運営停止・解除", when: "運営が掲載を止めたとき・止めた掲載を戻せるようになったとき", stoppable: false },
];

/** The only keys 保存 changes (booleans). */
export const STOPPABLE_NOTIFICATION_KEYS = ["GUEST_MESSAGE", "DAY_BEFORE_SUMMARY", "NEW_REVIEW"] as const satisfies readonly HostNotificationKey[];
export type StoppableNotificationKey = (typeof STOPPABLE_NOTIFICATION_KEYS)[number];

export const NOTIFICATION_LOCKED_TEXT = "止められません";
export const NOTIFICATION_SETTINGS_TITLE = "通知設定";
export const NOTIFICATION_TYPES_LABEL = "通知の種類";
export const NOTIFICATION_EMAIL_LABEL = "通知メールの宛先";
export const NOTIFICATION_PUSH_LABEL = "この端末のプッシュ通知";
export const NOTIFICATION_OWNER_ONLY_TEXT = "通知の設定はオーナーが変えられます";
export const NOTIFICATION_ADDRESS_CHANGE_TEXT = "宛先の変更は準備中です";
export const NOTIFICATION_LOAD_FAILED_TEXT = "通知の設定を読み込めませんでした。時間をおいて、ページを読み込み直してください。";
export const NOTIFICATION_SAVE_FAILED_TEXT = "通知の設定を保存できませんでした。時間をおいて、もう一度お試しください。";
/** A switch that could not be saved was put back as it was: which one, and why (#868). */
export const notificationSwitchFailedText = (label: string, reason: string) => `「${label}」を変えられませんでした。元に戻しました。${reason}`;
/** The answer to a save was lost and asking again did not settle it: the screen cannot say which way it went, so it says so (not "元に戻しました"). */
export const notificationSwitchUnknownText = (label: string) => `「${label}」が保存できたか確認できませんでした。ページを読み込み直して、いまの設定を確かめてください。`;

/** One row of 通知: the words, and whether it is on and may be changed. */
export interface NotificationRow {
  key: HostNotificationKey;
  label: string;
  when: string;
  enabled: boolean;
  locked: boolean;
}

function isStoppable(key: HostNotificationKey): key is StoppableNotificationKey {
  return (STOPPABLE_NOTIFICATION_KEYS as readonly HostNotificationKey[]).includes(key);
}

/**
 * NIHO's items as the screen's rows, always the seven in NIHO's order: a key the console does not
 * know is dropped, a missing one comes as NIHO starts it (on). NIHO may lock a notification the host
 * could otherwise turn off; one the host can never turn off is always on and locked, whatever came.
 */
export function notificationRows(items: readonly HostNotificationItem[]): NotificationRow[] {
  return NOTIFICATIONS.map(({ key, label, when, stoppable }) => {
    const item = items.find((candidate) => candidate.key === key);
    if (!stoppable) return { key, label, when, enabled: true, locked: true };
    return { key, label, when, enabled: item?.enabled ?? true, locked: item?.locked ?? false };
  });
}

/** Turns one notification on or off; a locked one stays as it is. */
export function toggleNotification(rows: readonly NotificationRow[], key: HostNotificationKey, enabled: boolean): NotificationRow[] {
  return rows.map((row) => (row.key === key && !row.locked ? { ...row, enabled } : row));
}

/**
 * Rows as the server answered, with the switches the person has pressed since and not yet saved kept as pressed (#868): each switch saves at once,
 * so another press can come while an earlier one is on its way, and the answer to the earlier one must not turn the later one back.
 * Everything else is the server's (what another device changed shows as it is; a press never rolls back a notification it did not touch).
 */
export function notificationRowsWithPending(server: readonly NotificationRow[], pending: ReadonlyMap<HostNotificationKey, boolean>): NotificationRow[] {
  return server.map((row) => {
    const enabled = pending.get(row.key);
    return enabled !== undefined && !row.locked ? { ...row, enabled } : row;
  });
}

/** What 保存 sends: only the notifications the host may change, and only those that changed. */
export function notificationChanges(saved: readonly NotificationRow[], now: readonly NotificationRow[]): Partial<Record<StoppableNotificationKey, boolean>> {
  const changes: Partial<Record<StoppableNotificationKey, boolean>> = {};
  for (const row of now) {
    if (!isStoppable(row.key) || row.locked) continue;
    const before = saved.find((candidate) => candidate.key === row.key);
    if (before && before.enabled !== row.enabled) changes[row.key] = row.enabled;
  }
  return changes;
}

/**
 * Where 通知 is kept for this page: the preview (mock mode: on screen only), the experience DB
 * (保存 sends the changes), not here yet (準備中: the flag is off or the provider's OWNER is not in
 * the experience DB), or the experience DB could not be read.
 */
export type NotificationSource = "preview" | "live" | "disabled" | "unavailable" | "forbidden" | "expired" | "error" | "preparing";

/** 設定 › 通知 for this person. */
export type NotificationPanelView =
  /** Anyone but the owner: the settings are the owner's only. */
  | { kind: "owner-only"; text: string; preparing: boolean }
  | { kind: "error"; text: string; preparing: false }
  | {
      kind: "owner";
      /** Nothing can be changed here yet (準備中). */
      preparing: boolean;
      /** The verified addresses the notifications go to, shown as they are (changed outside this screen). */
      addresses: readonly string[];
      addressText: string;
      rows: NotificationRow[];
    };

/** 通知 as the settings page opens it: the owner changes it in the preview and once the experience DB keeps it. */
export function notificationPanelView(settings: HostNotificationSettings | null, role: HostProviderRole | null, source: NotificationSource): NotificationPanelView {
  const preparing = source === "disabled" || source === "unavailable" || source === "preparing";
  // Do not disclose whether an owner's settings are present or readable to another role.
  if (role !== "OWNER" || source === "forbidden") return { kind: "owner-only", text: NOTIFICATION_OWNER_ONLY_TEXT, preparing: source === "preparing" };
  if (source === "error") return { kind: "error", text: NOTIFICATION_LOAD_FAILED_TEXT, preparing: false };
  if (source === "expired") return { kind: "error", text: "ログインの有効期限が切れたため、通知設定を表示できません。", preparing: false };
  if (source === "disabled") return { kind: "owner-only", text: "通知設定は準備中です。", preparing: true };
  if (source === "unavailable") return { kind: "error", text: "通知設定をいま読み込めません。時間をおいて、ページを読み込み直してください。", preparing: false };
  if (!settings && source === "preview") return { kind: "owner-only", text: NOTIFICATION_OWNER_ONLY_TEXT, preparing: false };
  if (!settings) return { kind: "error", text: NOTIFICATION_LOAD_FAILED_TEXT, preparing: false };
  const addresses = settings.email.addresses.filter((address) => address.trim() !== "");
  const addressText =
    addresses.length === 0 ? "NIHO からの通知は、ログインで確認したメールアドレスに届きます" : addresses.length === 1 ? "NIHO からの通知はこのメールに届きます" : "NIHO からの通知はこれらのメールに届きます";
  return { kind: "owner", preparing, addresses, addressText, rows: notificationRows(settings.items) };
}

/** The changes a browser sent to 保存, or null unless they are one or more stoppable keys with booleans. */
export function notificationChangesInput(value: unknown): Partial<Record<StoppableNotificationKey, boolean>> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length === 0 || entries.length > STOPPABLE_NOTIFICATION_KEYS.length) return null;
  const changes: Partial<Record<StoppableNotificationKey, boolean>> = {};
  for (const [key, enabled] of entries) {
    if (!(STOPPABLE_NOTIFICATION_KEYS as readonly string[]).includes(key) || typeof enabled !== "boolean") return null;
    changes[key as StoppableNotificationKey] = enabled;
  }
  return changes;
}
