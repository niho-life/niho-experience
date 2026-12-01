import { describe, expect, it } from "vitest";
import { accountLabel, accountNameOrEmpty, NIHO_ACCOUNT_NAME, ownProfileDisplay, photoMayExpire, resolveAccountDisplay, sessionHasNameAndPhoto } from "./account-display";

const PHOTO = "https://images.example.test/niho.png";
const OWN_PHOTO = "/host/api/member-profiles/provider-a/photo?assetId=asset-1";
const SIGNED = "https://storage.example.test/icon.webp?X-Goog-Expires=900&X-Goog-Signature=abc";

describe("the name and photo every host screen shows (#859)", () => {
  it("uses what NIHO gave at sign-in first, name and photo each on its own", () => {
    // NIHO's photo first, the person's own one behind it for when NIHO's cannot be read any more.
    expect(resolveAccountDisplay({ displayName: "Aki Mori", iconUrl: PHOTO }, [{ name: "Own Name", photoUrl: OWN_PHOTO }])).toEqual({ displayName: "Aki Mori", iconUrl: PHOTO, fallbackIconUrl: OWN_PHOTO });
    // A session with a name but no photo takes the photo from the person's profile, and keeps NIHO's name.
    expect(resolveAccountDisplay({ displayName: "Aki Mori", iconUrl: null }, [{ name: "Own Name", photoUrl: OWN_PHOTO }])).toEqual({ displayName: "Aki Mori", iconUrl: OWN_PHOTO });
    expect(resolveAccountDisplay({ displayName: "", iconUrl: PHOTO }, [{ name: "Own Name", photoUrl: null }])).toEqual({ displayName: "Own Name", iconUrl: PHOTO });
  });

  it("falls to the person's own profile when the session has neither (a session that began before NIHO's profile was kept, or at /write)", () => {
    expect(resolveAccountDisplay({ displayName: "", iconUrl: null }, [{ name: "Own Name", photoUrl: OWN_PHOTO }])).toEqual({ displayName: "Own Name", iconUrl: OWN_PHOTO });
  });

  it("keeps the person's own photo behind a NIHO photo, so an expired one gives way to it (#859)", () => {
    const shown = resolveAccountDisplay({ displayName: "Aki", iconUrl: SIGNED }, [{ name: null, photoUrl: OWN_PHOTO }]);
    expect(shown).toEqual({ displayName: "Aki", iconUrl: SIGNED, fallbackIconUrl: OWN_PHOTO });
    // Without a profile photo there is nothing behind it (the screen then falls to the initial).
    expect(resolveAccountDisplay({ displayName: "Aki", iconUrl: SIGNED }, [{ name: "Own", photoUrl: null }])).toEqual({ displayName: "Aki", iconUrl: SIGNED });
    // With no NIHO photo, the profile's is the photo and nothing is behind it.
    expect(resolveAccountDisplay({ displayName: "Aki", iconUrl: null }, [{ name: null, photoUrl: OWN_PHOTO }])).toEqual({ displayName: "Aki", iconUrl: OWN_PHOTO });
  });

  it("knows a photo URL that goes stale by itself (a signed URL) from a plain one", () => {
    for (const url of [
      "https://storage.example.test/icon.webp?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Expires=900&X-Goog-Signature=abc",
      "https://cdn.example.test/icon.webp?Expires=1790000000&Signature=abc&Key-Pair-Id=K1",
      "https://bucket.example.test/icon.webp?X-Amz-Credential=x&X-Amz-Signature=y",
      "https://blob.example.test/icon.webp?sv=2024&se=2026-12-01T00%3A00%3A00Z&sig=abc",
      "https://images.example.test/icon.webp?token=abc",
    ]) expect(photoMayExpire(url), url).toBe(true);
    for (const url of ["https://images.example.test/icon.webp", "https://images.example.test/icon.webp?v=3&w=256", "not a url", null, undefined, 7]) expect(photoMayExpire(url), String(url)).toBe(false);
  });

  it("takes the first host's profile that has the value, in the order of the list", () => {
    expect(resolveAccountDisplay({ displayName: "", iconUrl: null }, [
      { name: null, photoUrl: null },
      { name: "Second Host Name", photoUrl: null },
      { name: "Third Host Name", photoUrl: OWN_PHOTO },
    ])).toEqual({ displayName: "Second Host Name", iconUrl: OWN_PHOTO });
  });

  it("has no name and no photo when nothing has one: the screens write NIHO アカウント and a person's glyph, never アカウント as a name", () => {
    const none = resolveAccountDisplay({ displayName: "", iconUrl: null }, []);
    expect(none).toEqual({ displayName: "", iconUrl: null });
    expect(accountLabel(none)).toBe(NIHO_ACCOUNT_NAME);
    expect(accountLabel({ displayName: "Aki Mori" })).toBe("Aki Mori");
  });

  it("never shows an email address as a name, from the session or the profile", () => {
    expect(accountNameOrEmpty("someone@example.test")).toBe("");
    expect(accountNameOrEmpty("  Aki  Mori ")).toBe("Aki Mori");
    expect(accountNameOrEmpty(null)).toBe("");
    expect(accountNameOrEmpty(42)).toBe("");
    expect(resolveAccountDisplay({ displayName: "someone@example.test", iconUrl: null }, [{ name: "someone@example.test", photoUrl: null }])).toEqual({ displayName: "", iconUrl: null });
  });

  it("keeps only a plain HTTPS photo from the session and this site's own photo path from a profile", () => {
    for (const iconUrl of ["http://images.example.test/a.png", "https://user:pass@images.example.test/a.png", "javascript:alert(1)", "/host/api/member-profiles/x/photo?assetId=y", 7, null, undefined]) {
      expect(resolveAccountDisplay({ displayName: "Aki", iconUrl }, []).iconUrl, String(iconUrl)).toBeNull();
    }
    for (const photoUrl of ["https://images.example.test/a.png", "//evil.example.test/a.png", "/other/path", "/host/api/member-profiles/../x/photo?assetId=y"]) {
      expect(resolveAccountDisplay({ displayName: "Aki", iconUrl: null }, [{ name: null, photoUrl }]).iconUrl, photoUrl).toBeNull();
    }
  });

  it("says whether the session alone settles both, so nothing else needs reading: a photo that expires does not", () => {
    expect(sessionHasNameAndPhoto({ displayName: "Aki", iconUrl: PHOTO })).toBe(true);
    expect(sessionHasNameAndPhoto({ displayName: "Aki", iconUrl: SIGNED })).toBe(false);
    expect(sessionHasNameAndPhoto({ displayName: "Aki", iconUrl: null })).toBe(false);
    expect(sessionHasNameAndPhoto({ displayName: "", iconUrl: PHOTO })).toBe(false);
  });

  it("reads the draft's name and, only when its photo is ready, the member-only photo path of that host", () => {
    expect(ownProfileDisplay("provider-a", { name: "Own Name", photoReady: true, photo: { assetId: "asset-1" } })).toEqual({ name: "Own Name", photoUrl: OWN_PHOTO });
    expect(ownProfileDisplay("provider-a", { name: "Own Name", photoReady: false, photo: { assetId: "asset-1" } })).toEqual({ name: "Own Name", photoUrl: null });
    expect(ownProfileDisplay("provider-a", null)).toEqual({ name: null, photoUrl: null });
  });
});
