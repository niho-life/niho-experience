import { describe, expect, it } from "vitest";
import { hostSettingsForwardPath, hostSettingsIndexGroups, hostSettingsSectionFromHash, hostSettingsSectionOrNull, hostSettingsSectionPath } from "./settings-navigation";

describe("host settings navigation", () => {
  it("accepts only the UI sections and maps every legacy settings hash", () => {
    expect(hostSettingsSectionOrNull("notifications")).toBe("notifications");
    expect(hostSettingsSectionOrNull("all")).toBe("all");
    for (const [hash, section] of [
      ["#settings-payout", "payout"], ["settings-calendar", "calendar"], ["#settings-notification", "notifications"],
      ["#settings-team", "team"], ["#settings-support", "support"], ["#settings-account", "account"],
      ["#settings-device", "device"], ["#settings-meeting", "meeting"], ["#settings-advanced", "translation"],
    ] as const) expect(hostSettingsSectionFromHash(hash), hash).toBe(section);
    expect(hostSettingsSectionOrNull(["provider"])).toBeNull();
    expect(hostSettingsSectionOrNull("unknown")).toBeNull();
    expect(hostSettingsSectionFromHash("#settings-unknown")).toBeNull();
  });

  it("builds section URLs without losing the provider", () => {
    expect(hostSettingsSectionPath("provider:one", "calendar")).toBe("/host/settings?providerId=provider%3Aone&section=calendar");
  });

  it("uses the known translation state for the owner card and omits an unknown state", () => {
    const input = { providerId: "provider-one", role: "OWNER", articlesEnabled: false } as const;
    const translationCard = (options: Parameters<typeof hostSettingsIndexGroups>[0]) =>
      hostSettingsIndexGroups(options).find((group) => group.label === "運営")?.items.find((item) => item.label === "同時通訳");
    expect(translationCard({ ...input, standaloneTranslation: { status: "live", enabled: false } })).toMatchObject({
      href: "/host/settings?providerId=provider-one&section=translation",
      status: { label: "オフ" },
    });
    expect(translationCard({ ...input, standaloneTranslation: { status: "live", enabled: true } })?.status?.label).toBe("オン");
    expect(translationCard({ ...input, standaloneTranslation: { status: "error" } })).not.toHaveProperty("status");
    expect(translationCard({ ...input, role: "COHOST", standaloneTranslation: { status: "live", enabled: true } })).toBeUndefined();
  });

  it("groups the rows by what they are for and keeps owner-only rows away from other roles", () => {
    const options = { providerId: "provider-one", articlesEnabled: true };
    const rows = (role: "OWNER" | "EDITOR" | "COHOST" | "VIEWER") => hostSettingsIndexGroups({ ...options, role }).map((group) => [group.label, group.items.map((item) => item.label)]);
    expect(rows("OWNER")).toEqual([
      ["旅行者に見せる", ["プロフィール", "販売者表示"]],
      ["お金", ["受取口座", "売り方"]],
      ["運営", ["メンバー", "カレンダー連携", "通知設定", "記事連携"]],
    ]);
    // 売り方 (and choosing a plan) is the OWNER's: no other role is offered a screen it cannot use (#868, #940).
    expect(rows("EDITOR")).toEqual([
      ["旅行者に見せる", ["プロフィール"]],
      ["運営", ["カレンダー連携", "通知設定"]],
    ]);
    expect(rows("COHOST")).toEqual([
      ["旅行者に見せる", ["プロフィール"]],
      ["運営", ["カレンダー連携", "通知設定"]],
    ]);
    expect(rows("VIEWER")).toEqual([["運営", ["カレンダー連携", "通知設定"]]]);
    // Members are listed only where this environment can manage them.
    const noTeam = hostSettingsIndexGroups({ ...options, role: "OWNER", membersEnabled: false }).flatMap((group) => group.items.map((item) => item.label));
    expect(noTeam).not.toContain("メンバー");
    expect(noTeam).toContain("売り方");
    expect(hostSettingsIndexGroups({ ...options, role: "OWNER", articlesEnabled: false }).flatMap((group) => group.items.map((item) => item.label))).not.toContain("記事連携");
    // The person's own settings and the team are not in the provider's list.
    const all = hostSettingsIndexGroups({ ...options, role: "OWNER" }).flatMap((group) => group.items.map((item) => item.label));
    for (const gone of ["ログイン情報", "この端末", "チーム", "通知"]) expect(all).not.toContain(gone);
    const members = hostSettingsIndexGroups({ ...options, role: "OWNER" }).flatMap((group) => group.items).find((item) => item.label === "メンバー");
    expect(members).toMatchObject({ href: "/host/members?providerId=provider-one" });
  });

  it("forwards old account, device, team and meeting sections to their current screens", () => {
    expect(hostSettingsForwardPath({ section: "account", providerId: "provider-one", niho: "linked" })).toBe("/host/account?providerId=provider-one&niho=linked");
    expect(hostSettingsForwardPath({ section: "account", providerId: ["provider-one", "x"], niho: ["unlinked"], other: "1" })).toBe("/host/account?providerId=provider-one&niho=unlinked");
    expect(hostSettingsForwardPath({ section: "account" })).toBe("/host/account");
    // Unknown outcomes and malformed provider ids are dropped.
    expect(hostSettingsForwardPath({ section: "account", providerId: "a b/c", niho: "evil" })).toBe("/host/account");
    expect(hostSettingsForwardPath({ section: "device", providerId: "provider-one", niho: "linked" })).toBe("/host/account?providerId=provider-one#account-device");
    expect(hostSettingsForwardPath({ section: "device" })).toBe("/host/account#account-device");
    expect(hostSettingsForwardPath({ section: "team", providerId: "provider-one", niho: "linked" })).toBe("/host/members?providerId=provider-one");
    expect(hostSettingsForwardPath({ section: "meeting", providerId: "provider-one" })).toBe("/host/experiences?providerId=provider-one");
    expect(hostSettingsForwardPath({ section: "meeting" })).toBe("/host/experiences");
    for (const section of [undefined, "provider", "notifications", "all", "unknown", ["account"]]) expect(hostSettingsForwardPath({ section, providerId: "provider-one" }), String(section)).toBeNull();
  });

  it("lists 売り方 to the OWNER, always, at its section of 設定 (#940; NIHOサポート was listed for the earlier contract only)", () => {
    const items = (role: "OWNER" | "EDITOR" | "COHOST") => hostSettingsIndexGroups({ providerId: "provider-one", role, articlesEnabled: false }).flatMap((group) => group.items);
    expect(items("OWNER").find((item) => item.label === "売り方")).toMatchObject({ href: "/host/settings?providerId=provider-one&section=sales", icon: "tag" });
    expect(items("OWNER").map((item) => item.label)).not.toContain("NIHOサポート");
    for (const role of ["EDITOR", "COHOST"] as const) expect(items(role).map((item) => item.label)).not.toContain("売り方");
    // The old section and its fragment are still bookmarks: they lead to 売り方 (the page forwards ?section=support).
    expect(hostSettingsSectionOrNull("sales")).toBe("sales");
    expect(hostSettingsSectionFromHash("#settings-sales")).toBe("sales");
    expect(hostSettingsSectionFromHash("#settings-support")).toBe("support");
  });
});
