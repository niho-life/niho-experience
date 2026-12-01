import { describe, expect, it } from "vitest";
import { localReauthHref, markReauth, REAUTH_AFTER, REAUTH_BEFORE, takeReauthMark } from "./host-reauth";

const memory = () => { const map = new Map<string, string>(); return { map, getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value), removeItem: (key: string) => void map.delete(key) }; };

describe("売り方を選ぶときの再ログイン (#891)", () => {
  it("lets only a path of this site through, never another site, a protocol-relative address, a backslash or a control character", () => {
    for (const ok of ["/host/auth/niho-reauth?next=back", "/host/auth/sign-in?reauth=1&next=%2Fhost%2Fexperiences%2Fp1%3Fedit%3Dsales", "/host/experiences/p1?providerId=a&edit=sales"]) expect(localReauthHref(ok), ok).toBe(ok);
    for (const bad of [
      "//evil.example/path", "https://evil.example/", "http://evil.example", "javascript:alert(1)", "data:text/html,x", "/\\evil.example", "\\\\evil.example", "/host/a\\b",
      "/host/a b", "/host/a\nb", "/host/a\u0000b", "evil.example/host", "", " /host", "host/a", `/${"a".repeat(2100)}`, null, undefined, 42, {},
    ]) expect(localReauthHref(bad), String(bad)).toBeNull();
  });

  it("says before leaving that no consent was recorded yet, and again after coming back", () => {
    expect(REAUTH_BEFORE).toContain("まだ同意は記録されていません");
    expect(REAUTH_BEFORE).toContain("もう一度押してください");
    expect(REAUTH_AFTER).toContain("まだ同意は記録されていません。もう一度押してください。");
  });

  it("remembers the mark per experience and only once, and does not fail when storage is not there", () => {
    const storage = memory();
    markReauth(storage, "p1");
    expect(takeReauthMark(storage, "p2")).toBe(false);
    expect(takeReauthMark(storage, "p1")).toBe(true);
    expect(takeReauthMark(storage, "p1")).toBe(false);
    expect(() => markReauth(null, "p1")).not.toThrow();
    expect(takeReauthMark(null, "p1")).toBe(false);
    const broken = { setItem: () => { throw new Error("full"); }, getItem: () => { throw new Error("denied"); }, removeItem: () => undefined };
    expect(() => markReauth(broken, "p1")).not.toThrow();
    expect(takeReauthMark(broken, "p1")).toBe(false);
  });
});
