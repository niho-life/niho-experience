import { describe, expect, it } from "vitest";
import { hostBioCount, hostBioFieldError, hostBioSaveBody, parseHostBioLoad, parseHostBioState, savedMatchesDraft, type HostBioState } from "./host-bio-form-model";

const CONSENT = "host-bio-save-publishes-v2";
const empty: HostBioState = { version: 0, bioJa: null, bioEn: null, englishConfirmed: false, consentVersion: null, updatedAtUtc: null };
const saved: HostBioState = { version: 3, bioJa: "鎌倉で茶道を教えています。", bioEn: "I teach tea ceremony in Kamakura.", englishConfirmed: true, consentVersion: CONSENT, updatedAtUtc: "2026-11-06T00:00:00.000Z" };

describe("host bio form model", () => {
  it("parses exact server states only", () => {
    expect(parseHostBioState(empty)).toEqual(empty);
    expect(parseHostBioState(saved)).toEqual(saved);
    expect(parseHostBioState({ ...saved, providerId: "x" })).toBeNull();
    expect(parseHostBioState({ ...empty, bioJa: "x" })).toBeNull();
    expect(parseHostBioState({ ...saved, englishConfirmed: true, bioEn: null })).toBeNull();
    expect(parseHostBioState({ ...saved, updatedAtUtc: "yesterday" })).toBeNull();
    expect(parseHostBioLoad({ hostBio: empty, consentVersion: CONSENT })).toEqual({ hostBio: empty, consentVersion: CONSENT });
    expect(parseHostBioLoad({ hostBio: empty })).toBeNull();
  });

  it("sends the current Japanese and English when Save is pressed; an empty English is null", () => {
    expect(hostBioSaveBody({ bioJa: "鎌倉で茶道を20年教えています。", bioEn: saved.bioEn! }, saved, CONSENT))
      .toEqual({ bioJa: "鎌倉で茶道を20年教えています。", bioEn: saved.bioEn, expectedVersion: 3, consentVersion: CONSENT });
    expect(hostBioSaveBody({ bioJa: "紹介", bioEn: "" }, empty, CONSENT)).toEqual({ bioJa: "紹介", bioEn: null, expectedVersion: null, consentVersion: CONSENT });
    expect(hostBioSaveBody({ bioJa: "紹介", bioEn: "  \r\n" }, saved, CONSENT).bioEn).toBeNull();
  });

  it("counts saved characters and explains over-long or controlled text", () => {
    expect(hostBioCount("  𠮷野家\r\n", "ja")).toEqual({ length: 3, limit: 600, remaining: 597, over: false });
    expect(hostBioCount("あ".repeat(601), "ja").over).toBe(true);
    expect(hostBioFieldError("あ".repeat(601), "ja")).toMatch(/600文字以内/);
    expect(hostBioFieldError("タ\tブ", "ja")).toMatch(/制御文字/);
    expect(hostBioFieldError("", "ja")).toBeNull();
    expect(hostBioFieldError("a".repeat(1501), "en")).toMatch(/1500文字以内/);
  });

  it("tells after an unknown result whether the host's text was saved", () => {
    expect(savedMatchesDraft(saved, { bioJa: ` ${saved.bioJa}\r\n`, bioEn: saved.bioEn! })).toBe(true);
    expect(savedMatchesDraft(saved, { bioJa: saved.bioJa!, bioEn: saved.bioEn! })).toBe(true);
    expect(savedMatchesDraft({ ...saved, bioEn: null, englishConfirmed: false }, { bioJa: saved.bioJa!, bioEn: "x" })).toBe(false);
    expect(savedMatchesDraft(empty, { bioJa: "紹介", bioEn: "" })).toBe(false);
  });
});
