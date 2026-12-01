import type { HostIconName } from "@/components/host/HostIcon";
import type { HostProviderRole } from "./providers";
import { hostSettingsIndexGroups } from "./settings-navigation";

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
}): readonly HostSettingsFrameGroup[] {
  const groups = hostSettingsIndexGroups({
    providerId: input.providerId,
    role: input.role,
    articlesEnabled: input.articlesEnabled,
    standaloneTranslation: input.translationEntry ? { status: "error" } : null,
  });
  return groups.map((group) => ({
    label: group.label,
    items: group.items.flatMap((item) => {
      const key = KEY_BY_LABEL[item.label];
      return key ? [{ key, label: item.label, href: item.href, icon: item.icon }] : [];
    }),
  }));
}
