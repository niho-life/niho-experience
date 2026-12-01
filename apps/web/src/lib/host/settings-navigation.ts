import type { HostIconName } from "@/components/host/HostIcon";
import { NOTIFICATION_SETTINGS_TITLE } from "@/host/notifications";
import type { StandaloneTranslationSettingsLoad } from "@/host/standalone-translation-settings-server";
import type { StatusLabel } from "@/host/status";
import { nihoIdentityOutcomeOrNull } from "./niho-identity";
import { nihoIdOrNull, type HostProviderRole } from "./providers";
import { HOST_ACCOUNT_PATH, HOST_MEMBERS_PATH, HOST_PROFILE_PATH, HOST_SELLER_PATH, HOST_SETTINGS_PATH, hostSupportPath, withProvider, withQuery } from "./routes";

/** `meeting`, `team`, `device` and `account` are legacy URLs that forward to their current destination. */
export const HOST_SETTINGS_SECTIONS = [
  "provider",
  "payout",
  "calendar",
  "meeting",
  "notifications",
  "team",
  "support",
  "device",
  "account",
  "articles",
  "translation",
  "all",
] as const;

export type HostSettingsSection = (typeof HOST_SETTINGS_SECTIONS)[number];

export const HOST_SETTINGS_SECTION_TITLES: Readonly<Record<HostSettingsSection, string>> = {
  provider: "プロフィール",
  payout: "受取口座",
  calendar: "カレンダー連携",
  meeting: "集合案内",
  notifications: NOTIFICATION_SETTINGS_TITLE,
  team: "メンバー",
  support: "NIHOサポート",
  device: "この端末",
  account: "あなたのアカウント",
  articles: "記事連携",
  translation: "同時通訳",
  all: "設定",
};

const HASH_SECTIONS: Readonly<Record<string, HostSettingsSection>> = {
  "#settings-provider": "provider",
  "#settings-payout": "payout",
  "#settings-calendar": "calendar",
  "#settings-meeting": "meeting",
  "#settings-notification": "notifications",
  "#settings-team": "team",
  "#settings-support": "support",
  "#settings-device": "device",
  "#settings-account": "account",
  "#settings-article-links": "articles",
  "#settings-advanced": "translation",
};

export function hostSettingsSectionOrNull(value: unknown): HostSettingsSection | null {
  return typeof value === "string" && (HOST_SETTINGS_SECTIONS as readonly string[]).includes(value) ? value as HostSettingsSection : null;
}

/** Old settings fragments remain bookmarks; the client adds the matching UI-only section query. */
export function hostSettingsSectionFromHash(value: unknown): HostSettingsSection | null {
  if (typeof value !== "string") return null;
  const hash = value.startsWith("#") ? value : `#${value}`;
  return HASH_SECTIONS[hash] ?? null;
}

export function hostSettingsSectionPath(providerId: string, section: HostSettingsSection): string {
  return withQuery(HOST_SETTINGS_PATH, { providerId, section });
}

export interface HostSettingsIndexItem {
  readonly label: string;
  readonly description: string;
  readonly href: string;
  readonly icon: HostIconName;
  readonly status?: StatusLabel;
}

export interface HostSettingsIndexGroup {
  readonly label: "旅行者に見せる" | "お金" | "運営";
  readonly items: readonly HostSettingsIndexItem[];
}

/** Sections that moved out of 設定: the old `?section=` values only forward to the new screen. */
const FORWARDED_SECTIONS: readonly HostSettingsSection[] = ["account", "device", "team", "meeting"];

const firstValue = (value: unknown): unknown => Array.isArray(value) ? value[0] : value;

/**
 * Where an old settings URL now lives: `section=account|device` → あなたのアカウント (`device` at its #account-device),
 * `section=team` → メンバー. Only `providerId` (and `niho` for the account, the sign-in outcome) are carried; null for
 * every other section.
 */
export function hostSettingsForwardPath(query: Readonly<Record<string, unknown>>): string | null {
  const section = hostSettingsSectionOrNull(query.section);
  if (!section || !FORWARDED_SECTIONS.includes(section)) return null;
  const providerId = nihoIdOrNull(firstValue(query.providerId));
  if (section === "team") return withProvider(HOST_MEMBERS_PATH, providerId);
  if (section === "meeting") return withProvider("/host/experiences", providerId);
  if (section === "device") return `${withProvider(HOST_ACCOUNT_PATH, providerId)}#account-device`;
  return withQuery(HOST_ACCOUNT_PATH, { providerId, niho: nihoIdentityOutcomeOrNull(firstValue(query.niho)) });
}

/**
 * The overview exposes settings for the current provider and role. Every destination keeps its own checks.
 */
export function hostSettingsIndexGroups(input: {
  providerId: string;
  role: HostProviderRole | null;
  articlesEnabled: boolean;
  standaloneTranslation?: StandaloneTranslationSettingsLoad | null;
  /** False while this environment has no way to manage members at all (the members screen would only say so): the entry is not offered (#868). */
  membersEnabled?: boolean;
  /**
   * False when the server's facts say this host has no earlier-contract sale: NIHOサポート is an agreement only that contract asks for, so a host on
   * the two current plans is not offered it (#891 10). Not known (undefined) keeps the entry: a host that may still need it is never shut out.
   */
  supportEntry?: boolean;
}): readonly HostSettingsIndexGroup[] {
  const { providerId, role } = input;
  const section = (value: HostSettingsSection) => hostSettingsSectionPath(providerId, value);
  const listing: HostSettingsIndexItem[] = [];
  const selling: HostSettingsIndexItem[] = [];
  const operations: HostSettingsIndexItem[] = [];

  if (role === "OWNER" || role === "COHOST" || role === "EDITOR") {
    listing.push({ label: "プロフィール", description: "体験ページの「ホスト」欄に出る紹介と写真", href: withProvider(HOST_PROFILE_PATH, providerId), icon: "providers" });
  }
  if (role === "OWNER") {
    listing.push({ label: "販売者表示", description: "特定商取引法にもとづく表示", href: withProvider(HOST_SELLER_PATH, providerId), icon: "article" });
    selling.push({ label: "受取口座", description: "売上を受け取る口座", href: section("payout"), icon: "sales" });
    // The terms and the fee are the OWNER's to agree to: only the OWNER's list has the entry (#868; the others opened it to a screen they could not use).
    if (input.supportEntry !== false) selling.push({ label: "NIHOサポート", description: "サポートの利用条件・手数料", href: hostSupportPath("EXPERIENCE_PROVIDER", providerId), icon: "messages" });
    if (input.membersEnabled !== false) operations.push({ label: "メンバー", description: "一緒に運営する人と、その役割・担当", href: withProvider(HOST_MEMBERS_PATH, providerId), icon: "members" });
  }
  operations.push({ label: "カレンダー連携", description: "Google の予定を空き状況に反映", href: section("calendar"), icon: "calendar" });
  // Every signed-in provider role gets the notification switches; the panel keeps provider-wide ones permissioned.
  operations.push({ label: HOST_SETTINGS_SECTION_TITLES.notifications, description: "予約・メッセージ・レビューの通知", href: section("notifications"), icon: "bell" });
  if (role === "OWNER" && input.articlesEnabled) operations.push({ label: "記事連携", description: "記事ライターとつながり、このホストの体験を記事で紹介", href: section("articles"), icon: "article" });
  if (role === "OWNER" && input.standaloneTranslation) {
    const translation = input.standaloneTranslation;
    operations.push({
      label: HOST_SETTINGS_SECTION_TITLES.translation,
      description: "予約なしで、日英の対面通訳を使う",
      href: section("translation"),
      icon: "messages",
      ...(translation.status === "live" ? { status: translation.enabled ? { label: "オン", tone: "ok" } : { label: "オフ", tone: "draft" } } : {}),
    });
  }

  return [
    ...(listing.length ? [{ label: "旅行者に見せる" as const, items: listing }] : []),
    ...(selling.length ? [{ label: "お金" as const, items: selling }] : []),
    ...(operations.length ? [{ label: "運営" as const, items: operations }] : []),
  ];
}
