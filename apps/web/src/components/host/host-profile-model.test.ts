import { describe, expect, it } from "vitest";
import type { MemberProfileState } from "@niho-experience/experience-store";
import {
  hostImage, hostImageAlt, memberEnglishBody, memberMatches, memberMissing, memberRemovePhotoBody, memberSaveBody, missingEnglish, needsEnglish,
  parseMediaCollection, parsePublicName, placementFor, publicNameBody, publicNameIssue, publicNameMatches, publishBar, publishesOnSave, remainingLabel,
  renamedMediaBody, savedToast, type MediaCollection,
} from "./host-profile-model";

const draft = (over: Record<string, unknown> = {}) => ({
  name: "合成 花", ja: { role: "料理家", area: "鎌倉", quote: "ひとこと", intro: "紹介" }, en: { role: "Cook", area: "Kamakura", quote: "Quote", intro: "Intro" },
  photo: { assetId: "asset-1", alt: "合成 花の写真", credit: "撮影者" }, photoReady: true, version: 4,
  updatedBy: { kind: "MEMBER", id: "m", at: "2026-12-01T00:00:00.000Z" }, pendingConsent: null, ...over,
});
const state = (over: Partial<MemberProfileState> = {}, draftOver: Record<string, unknown> | null = {}): MemberProfileState => ({
  draft: draftOver === null ? null : draft(draftOver), publication: null, proxyPermission: null, ...over,
}) as unknown as MemberProfileState;
const publication = (version: number, visible = true) => ({ id: "pub-1", version, visible, name: "合成 花", english: true });

describe("host name and kind", () => {
  it("parses the server's public name, version 0 included", () => {
    expect(parsePublicName({ publicName: { version: 0, publicDisplayName: null, publicDisplayNameEn: null, providerKind: null }, consentVersion: "v1" }))
      .toMatchObject({ version: 0, consentVersion: "v1" });
    expect(parsePublicName({ publicName: { version: 2, publicDisplayName: "名", publicDisplayNameEn: null, providerKind: "PERSON" }, consentVersion: "v1" }))
      .toMatchObject({ providerKind: "PERSON" });
    expect(parsePublicName({ publicName: { version: 0, publicDisplayName: "x" }, consentVersion: "v1" })).toBeNull();
    expect(parsePublicName(null)).toBeNull();
  });

  it("sends the same consent values as before, and the kind only when there is one", () => {
    const current = { publicDisplayName: "名", publicDisplayNameEn: null, providerKind: null, version: 0, consentVersion: "v1" } as const;
    expect(publicNameBody(current, { ja: " 名 ", en: " ", kind: "BUSINESS" })).toEqual({
      publicDisplayName: "名", publicDisplayNameEn: null, providerKind: "BUSINESS", expectedVersion: 0, consentVersion: "v1", consentConfirmed: true,
    });
    expect(publicNameBody({ ...current, version: 3 }, { ja: "名", en: "Name", kind: null })).not.toHaveProperty("providerKind");
  });

  it("validates the name and tells whether a re-read holds the intended save", () => {
    expect(publicNameIssue("", "")).toMatch(/名前を入れて/);
    expect(publicNameIssue("あ".repeat(301), "")).toMatch(/300/);
    expect(publicNameIssue("名\u0007", "")).toMatch(/使えない/);
    expect(publicNameIssue("名", "Name")).toBeNull();
    const held = { publicDisplayName: "名", publicDisplayNameEn: null, providerKind: "PERSON", version: 2, consentVersion: "v1" } as const;
    expect(publicNameMatches(held, { ja: "名", en: "", kind: "PERSON" })).toBe(true);
    expect(publicNameMatches(held, { ja: "名", en: "", kind: "BUSINESS" })).toBe(false);
    expect(publicNameMatches(held, { ja: "別", en: "", kind: null })).toBe(false);
  });
});

describe("the host's one image", () => {
  const asset = (placement: "PROVIDER_PHOTO" | "BUSINESS_LOGO", id: string) => ({ id, placement, altText: "a", altTextJa: "あ", publicCredit: null, previewUrl: `/host/api/provider-media/${id}` });
  const both: MediaCollection = { version: 2, assets: [asset("PROVIDER_PHOTO", "p"), asset("BUSINESS_LOGO", "l")] };

  it("shows the logo for a business and the photo for a person, by the public pages' rule", () => {
    expect(hostImage(both, "BUSINESS")?.id).toBe("l");
    expect(hostImage(both, "PERSON")?.id).toBe("p");
    expect(hostImage(both, null)?.id).toBe("l");
    expect(hostImage({ version: 2, assets: [asset("PROVIDER_PHOTO", "p")] }, "BUSINESS")?.id).toBe("p");
    expect(hostImage({ version: 1, assets: [] }, "PERSON")).toBeNull();
  });

  it("uploads to the placement the kind implies and writes the read-aloud text itself", () => {
    expect(placementFor("PERSON")).toBe("PROVIDER_PHOTO");
    expect(placementFor("BUSINESS")).toBe("BUSINESS_LOGO");
    expect(placementFor(null)).toBe("BUSINESS_LOGO");
    expect(hostImageAlt("BUSINESS_LOGO", "みどり谷", "Midoridani")).toEqual({ altTextJa: "みどり谷のロゴ", altText: "Logo of Midoridani" });
    expect(hostImageAlt("PROVIDER_PHOTO", "谷口", null)).toEqual({ altTextJa: "谷口の写真", altText: "Photo of 谷口" });
  });

  it("renames the read-aloud text it made, and leaves a text a person wrote and the credit", () => {
    const made = { ...asset("BUSINESS_LOGO", "l"), altText: "Logo of Old", altTextJa: "旧のロゴ", publicCredit: "撮影者" };
    const before = { name: "旧", nameEn: "Old" };
    expect(renamedMediaBody({ version: 3, assets: [made] }, before, { name: "新", nameEn: null })).toEqual({
      version: 3, media: [{ id: "l", placement: "BUSINESS_LOGO", altText: "Logo of 新", altTextJa: "新のロゴ", publicCredit: "撮影者" }],
    });
    expect(renamedMediaBody({ version: 3, assets: [asset("BUSINESS_LOGO", "l")] }, before, { name: "新", nameEn: null })).toBeNull();
    expect(renamedMediaBody({ version: 3, assets: [made] }, before, before)).toBeNull();
  });

  it("reads only well-formed collections", () => {
    expect(parseMediaCollection({ providerMedia: { version: 1, assets: [] } })).toEqual({ version: 1, assets: [] });
    expect(parseMediaCollection({ providerMedia: { version: 0, assets: [] } })).toBeNull();
    expect(parseMediaCollection({ providerMedia: { version: 1, assets: [{ ...asset("BUSINESS_LOGO", "l"), previewUrl: "https://elsewhere" }] } })).toBeNull();
  });
});

describe("the member's save", () => {
  it("sends everything as saved except the edited field, keeping area, quote and credit", () => {
    const body = memberSaveBody(draft() as never, { field: "role", ja: "染め物職人", en: "Dyer" }, false);
    expect(body).toMatchObject({
      name: "合成 花", expectedVersion: 4,
      ja: { role: "染め物職人", area: "鎌倉", quote: "ひとこと", intro: "紹介" },
      en: { role: "Dyer", area: "Kamakura", quote: "Quote", intro: "Intro" },
      photo: { assetId: "asset-1", alt: "合成 花の写真", credit: "撮影者" },
    });
    expect(body).not.toHaveProperty("publish");
  });

  it("adds publish for a published profile and rebuilds the photo's text when the name changes", () => {
    const body = memberSaveBody(draft() as never, { field: "name", value: "青葉 南" }, true);
    expect(body).toMatchObject({ publish: true, name: "青葉 南", photo: { alt: "青葉 南の写真", credit: "撮影者" } });
  });

  it("drops the English of a Japanese field that was emptied, and sends no English at all when none is left", () => {
    const only = draft({ en: null, ja: { role: null, area: null, quote: null, intro: "紹介" } });
    expect(memberSaveBody(only as never, { field: "intro", ja: "", en: "Intro" }, false).en).toBeNull();
    const first = memberSaveBody(null, { field: "name", value: "青葉 南" }, false);
    expect(first).toMatchObject({ name: "青葉 南", expectedVersion: null, photo: null, en: null });
  });

  it("adds only the missing English before the first publication", () => {
    const half = draft({ en: { role: "Cook", area: "Kamakura", quote: "Quote", intro: null } });
    expect(missingEnglish(half as never)).toEqual(["intro"]);
    expect(missingEnglish(draft() as never)).toEqual([]);
    expect(missingEnglish(draft({ en: null, ja: { role: null, area: "鎌倉", quote: null, intro: "紹介" } }) as never)).toEqual(["intro"]);
    expect(memberEnglishBody(half as never, { intro: "Intro" })).toMatchObject({
      en: { role: "Cook", area: "Kamakura", quote: "Quote", intro: "Intro" }, photo: { credit: "撮影者" }, expectedVersion: 4,
    });
    expect(memberEnglishBody(half as never, { intro: "Intro" })).not.toHaveProperty("publish");
  });

  it("takes the photo off without touching the text", () => {
    expect(memberRemovePhotoBody(draft() as never)).toMatchObject({ photo: null, expectedVersion: 4, name: "合成 花" });
  });

  it("judges a re-read against the intended edit", () => {
    expect(memberMatches(state(), { field: "role", ja: "料理家", en: "Cook" })).toBe(true);
    expect(memberMatches(state(), { field: "role", ja: "料理家", en: "" })).toBe(false);
    expect(memberMatches(state(), { field: "name", value: " 合成 花 " })).toBe(true);
    expect(memberMatches(state({}, null), { field: "name", value: "合成 花" })).toBe(false);
  });
});

describe("publishing", () => {
  it("lists what is missing, in the screen's order", () => {
    expect(memberMissing(state({}, null))).toEqual(["写真", "名前", "紹介文"]);
    expect(memberMissing(state({}, { photo: null, ja: { role: null, area: null, quote: null, intro: null } }))).toEqual(["写真", "紹介文"]);
    expect(memberMissing(state())).toEqual([]);
  });

  it("publishes on save only while the page shows this draft, so one field never publishes an office change unseen", () => {
    expect(publishesOnSave(state())).toBe(false);
    expect(publishesOnSave(state({ publication: publication(4) } as never))).toBe(true);
    expect(publishesOnSave(state({ publication: publication(3) } as never))).toBe(false);
  });

  it("shows the bar before the first publication, and when the draft differs from what is published", () => {
    expect(publishBar(state({}, null))).toMatchObject({ kind: "missing" });
    expect(publishBar(state())).toEqual({ kind: "ready" });
    expect(publishBar(state({ publication: publication(4) } as never))).toEqual({ kind: "none" });
    expect(publishBar(state({ publication: publication(3) } as never))).toEqual({ kind: "updated", by: "MEMBER", missing: [] });
    expect(publishBar(state({ publication: publication(3) } as never, { updatedBy: { kind: "ADMIN", id: "a", at: "2026-12-01T00:00:00.000Z" }, photo: null })))
      .toEqual({ kind: "updated", by: "ADMIN", missing: ["写真"] });
  });
});

describe("toasts and English", () => {
  it("says what was saved and where it shows", () => {
    expect(savedToast({ live: true, englishMade: false, englishFailed: false })).toBe("保存しました。体験ページに反映されました");
    expect(savedToast({ live: true, englishMade: true, englishFailed: false })).toBe("保存しました。英語も作り、体験ページに反映しました");
    expect(savedToast({ live: false, englishMade: false, englishFailed: false })).toBe("保存しました");
    expect(savedToast({ live: false, englishMade: true, englishFailed: false })).toBe("保存しました。英語も作りました");
    expect(savedToast({ live: true, englishMade: false, englishFailed: true })).toBe("保存しました。英語は作れませんでした");
  });

  it("makes English only when there is Japanese and no English", () => {
    expect(needsEnglish("紹介", "")).toBe(true);
    expect(needsEnglish("紹介", " \n")).toBe(true);
    expect(needsEnglish("紹介", "Intro")).toBe(false);
    expect(needsEnglish("", "")).toBe(false);
  });

  it("counts what is left", () => {
    expect(remainingLabel("あいう", 40)).toEqual({ text: "あと37文字", over: false });
    expect(remainingLabel("あ".repeat(42), 40)).toEqual({ text: "2文字超えています", over: true });
  });
});
