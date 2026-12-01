import type { HostIconName } from "@/components/host/HostIcon";
import type { HostProviderRole } from "./providers";
import { hostSettingsIndexGroups, hostSettingsSectionFromHash } from "./settings-navigation";

/** The destinations of 設定's left list (#844). One key per item; a screen names the one it is. */
export type HostSettingsFrameKey = "profile" | "seller" | "payout" | "support" | "members" | "calendar" | "notifications" | "articles" | "translation";

export interface HostSettingsFrameItem {
  readonly key: HostSettingsFrameKey;
  readonly label: string;
  readonly href: string;
  readonly icon: HostIconName;
}

export interface HostSettingsFrameGroup {
  readonly label: string;
  readonly items: readonly HostSettingsFrameItem[];
}

const KEY_BY_LABEL: Readonly<Record<string, HostSettingsFrameKey>> = {
  "プロフィール": "profile",
  "販売者表示": "seller",
  "受取口座": "payout",
  "NIHOサポート": "support",
  "メンバー": "members",
  "カレンダー連携": "calendar",
  "通知設定": "notifications",
  "記事連携": "articles",
  "同時通訳": "translation",
};

/**
 * The left list of the two-pane 設定: the same groups, items and conditions as the overview cards
 * (`hostSettingsIndexGroups`), so a role never sees an item the overview would not show. 同時通訳 is listed from the role and the
 * environment flag alone (`translationEntry`); its on/off state is read only by its own screen, so no page loads it for the list.
 */
export function hostSettingsFrameGroups(input: {
  providerId: string;
  role: HostProviderRole | null;
  articlesEnabled: boolean;
  translationEntry: boolean;
  /** `hostSettingsIndexGroups`' `membersEnabled`. */
  membersEnabled?: boolean;
  /** `hostSettingsIndexGroups`' `supportEntry`. */
  supportEntry?: boolean;
}): readonly HostSettingsFrameGroup[] {
  const groups = hostSettingsIndexGroups({
    providerId: input.providerId,
    role: input.role,
    articlesEnabled: input.articlesEnabled,
    standaloneTranslation: input.translationEntry ? { status: "error" } : null,
    ...(input.membersEnabled === undefined ? {} : { membersEnabled: input.membersEnabled }),
    ...(input.supportEntry === undefined ? {} : { supportEntry: input.supportEntry }),
  });
  return groups.map((group) => ({
    label: group.label,
    items: group.items.flatMap((item) => {
      const key = KEY_BY_LABEL[item.label];
      return key ? [{ key, label: item.label, href: item.href, icon: item.icon }] : [];
    }),
  }));
}

/** Screens that read from Stripe or Google as soon as they open: the overview never opens one of them by itself. */
const READS_OUTSIDE: ReadonlySet<HostSettingsFrameKey> = new Set(["payout", "calendar"]);

/**
 * The item 設定 opens on from `lg` (#844): the first one in the list whose screen does not read from outside. For most roles that is
 * プロフィール; for a role without it, the first of what it has (a viewer: NIHOサポート). Null when there is none.
 */
export function hostSettingsDefaultItem(groups: readonly HostSettingsFrameGroup[]): HostSettingsFrameItem | null {
  for (const group of groups) {
    const item = group.items.find((entry) => !READS_OUTSIDE.has(entry.key));
    if (item) return item;
  }
  return null;
}

/**
 * Whether the overview moves on to its default item: only on a wide screen, and not for an old `#settings-*` bookmark (the overview's cards
 * forward that one to its section; below `lg` the cards are the overview).
 */
export function hostSettingsDefaultItemApplies(input: { wide: boolean; hash: string }): boolean {
  return input.wide && hostSettingsSectionFromHash(input.hash) === null;
}
