import { describe, expect, it } from "vitest";
import { hostSettingsDefaultItem, hostSettingsDefaultItemApplies, hostSettingsFrameGroups } from "./settings-frame";
import { hostSettingsIndexGroups } from "./settings-navigation";
import type { HostProviderRole } from "./providers";

const labels = (role: HostProviderRole | null, options: { articlesEnabled?: boolean; translationEntry?: boolean } = {}) =>
  hostSettingsFrameGroups({ providerId: "provider-one", role, articlesEnabled: options.articlesEnabled ?? false, translationEntry: options.translationEntry ?? false })
    .map((group) => [group.label, group.items.map((item) => item.label)]);

describe("設定's left list (#844)", () => {
  it("shows an owner everything the overview shows, in the same groups", () => {
    expect(labels("OWNER", { articlesEnabled: true, translationEntry: true })).toEqual([
      ["旅行者に見せる", ["プロフィール", "販売者表示"]],
      ["お金", ["受取口座", "NIHOサポート"]],
      ["運営", ["メンバー", "カレンダー連携", "通知設定", "記事連携", "同時通訳"]],
    ]);
  });

  it("shows no 記事連携 or 同時通訳 when their environments are off, and none of them to anyone but an owner", () => {
    expect(labels("OWNER")).toEqual([
      ["旅行者に見せる", ["プロフィール", "販売者表示"]],
      ["お金", ["受取口座", "NIHOサポート"]],
      ["運営", ["メンバー", "カレンダー連携", "通知設定"]],
    ]);
    expect(labels("COHOST", { articlesEnabled: true, translationEntry: true }).flatMap(([, items]) => items)).not.toContain("記事連携");
    expect(labels("COHOST", { articlesEnabled: true, translationEntry: true }).flatMap(([, items]) => items)).not.toContain("同時通訳");
  });

  it("gives staff the profile but not the seller disclosure, payout or members; a viewer only calendar and notices (NIHOサポート is the owner's)", () => {
    expect(labels("EDITOR")).toEqual([["旅行者に見せる", ["プロフィール"]], ["運営", ["カレンダー連携", "通知設定"]]]);
    expect(labels("COHOST")).toEqual(labels("EDITOR"));
    expect(labels("VIEWER")).toEqual([["運営", ["カレンダー連携", "通知設定"]]]);
    expect(labels(null)).toEqual(labels("VIEWER"));
  });

  it("goes to the same addresses as the overview cards", () => {
    for (const role of ["OWNER", "COHOST", "EDITOR", "VIEWER"] as const) {
      const overview = hostSettingsIndexGroups({ providerId: "provider-one", role, articlesEnabled: true, standaloneTranslation: { status: "live", enabled: true } })
        .flatMap((group) => group.items.map((item) => [item.label, item.href]));
      const list = hostSettingsFrameGroups({ providerId: "provider-one", role, articlesEnabled: true, translationEntry: true })
        .flatMap((group) => group.items.map((item) => [item.label, item.href]));
      expect(list).toEqual(overview);
    }
  });

  it("leaves メンバー out where members cannot be managed, and nothing else", () => {
    const base = { providerId: "provider-one", role: "OWNER" as const, articlesEnabled: true, translationEntry: true };
    const keys = (membersEnabled?: boolean) => hostSettingsFrameGroups({ ...base, ...(membersEnabled === undefined ? {} : { membersEnabled }) }).flatMap((group) => group.items.map((item) => item.key));
    expect(keys(false)).toEqual(keys().filter((key) => key !== "members"));
    expect(keys(true)).toEqual(keys());
  });

  it("names each item once, so a screen can say which one it is", () => {
    const keys = hostSettingsFrameGroups({ providerId: "provider-one", role: "OWNER", articlesEnabled: true, translationEntry: true }).flatMap((group) => group.items.map((item) => item.key));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(["profile", "seller", "payout", "support", "members", "calendar", "notifications", "articles", "translation"]);
  });
});

describe("the item 設定 opens on from lg (#844)", () => {
  const first = (role: HostProviderRole | null, options: { articlesEnabled?: boolean; translationEntry?: boolean } = {}) =>
    hostSettingsDefaultItem(hostSettingsFrameGroups({ providerId: "provider-one", role, articlesEnabled: options.articlesEnabled ?? true, translationEntry: options.translationEntry ?? true }))?.href;

  it("is プロフィール for the roles that have it", () => {
    for (const role of ["OWNER", "COHOST", "EDITOR"] as const) expect(first(role)).toBe("/host/profile?providerId=provider-one");
  });

  it("is the first item that reads nothing from outside for a role without プロフィール: never 受取口座 or カレンダー連携", () => {
    // A viewer has no プロフィール and no NIHOサポート (the owner's): 通知設定 is what is left that reads nothing from outside.
    expect(first("VIEWER")).toBe("/host/settings?providerId=provider-one&section=notifications");
    expect(first(null)).toBe("/host/settings?providerId=provider-one&section=notifications");
    for (const role of ["OWNER", "COHOST", "EDITOR", "VIEWER", null] as const) {
      const href = first(role) ?? "";
      expect(href).not.toContain("section=payout");
      expect(href).not.toContain("section=calendar");
    }
  });

  it("is none when only Stripe or Google screens are left", () => {
    expect(hostSettingsDefaultItem([{ label: "お金", items: [{ key: "payout", label: "受取口座", href: "/x", icon: "sales" }] }])).toBeNull();
    expect(hostSettingsDefaultItem([])).toBeNull();
  });

  it("moves on only on a wide screen, and leaves an old #settings-* bookmark to the cards", () => {
    expect(hostSettingsDefaultItemApplies({ wide: true, hash: "" })).toBe(true);
    expect(hostSettingsDefaultItemApplies({ wide: false, hash: "" })).toBe(false);
    expect(hostSettingsDefaultItemApplies({ wide: true, hash: "#settings-notification" })).toBe(false);
    expect(hostSettingsDefaultItemApplies({ wide: true, hash: "#something-else" })).toBe(true);
  });
});
