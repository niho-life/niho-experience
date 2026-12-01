import { describe, expect, it } from "vitest";
import { accountLabel, accountNameOrEmpty, NIHO_ACCOUNT_NAME, ownProfileDisplay, resolveAccountDisplay, sessionHasNameAndPhoto } from "./account-display";

const PHOTO = "https://images.example.test/niho.png";
const OWN_PHOTO = "/host/api/member-profiles/provider-a/photo?assetId=asset-1";

describe("the name and photo every host screen shows (#859)", () => {
  it("uses what NIHO gave at sign-in first, name and photo each on its own", () => {
    expect(resolveAccountDisplay({ displayName: "Aki Mori", iconUrl: PHOTO }, [{ name: "Own Name", photoUrl: OWN_PHOTO }])).toEqual({ displayName: "Aki Mori", iconUrl: PHOTO });
    // A session with a name but no photo takes the photo from the person's profile, and keeps NIHO's name.
    expect(resolveAccountDisplay({ displayName: "Aki Mori", iconUrl: null }, [{ name: "Own Name", photoUrl: OWN_PHOTO }])).toEqual({ displayName: "Aki Mori", iconUrl: OWN_PHOTO });
    expect(resolveAccountDisplay({ displayName: "", iconUrl: PHOTO }, [{ name: "Own Name", photoUrl: null }])).toEqual({ displayName: "Own Name", iconUrl: PHOTO });
  });

  it("falls to the person's own profile when the session has neither (a session that began before NIHO's profile was kept, or at /write)", () => {
    expect(resolveAccountDisplay({ displayName: "", iconUrl: null }, [{ name: "Own Name", photoUrl: OWN_PHOTO }])).toEqual({ displayName: "Own Name", iconUrl: OWN_PHOTO });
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

  it("says whether the session has both, so nothing else needs reading", () => {
    expect(sessionHasNameAndPhoto({ displayName: "Aki", iconUrl: PHOTO })).toBe(true);
    expect(sessionHasNameAndPhoto({ displayName: "Aki", iconUrl: null })).toBe(false);
    expect(sessionHasNameAndPhoto({ displayName: "", iconUrl: PHOTO })).toBe(false);
  });

  it("reads the draft's name and, only when its photo is ready, the member-only photo path of that host", () => {
    expect(ownProfileDisplay("provider-a", { name: "Own Name", photoReady: true, photo: { assetId: "asset-1" } })).toEqual({ name: "Own Name", photoUrl: OWN_PHOTO });
    expect(ownProfileDisplay("provider-a", { name: "Own Name", photoReady: false, photo: { assetId: "asset-1" } })).toEqual({ name: "Own Name", photoUrl: null });
    expect(ownProfileDisplay("provider-a", null)).toEqual({ name: null, photoUrl: null });
  });
});
