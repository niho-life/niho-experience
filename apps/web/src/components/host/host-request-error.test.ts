import { describe, expect, it } from "vitest";
import { hostErrorText } from "./host-request-error";

const FALLBACK = "メンバーを読み込めませんでした。もう一度お試しください。";

describe("hostErrorText", () => {
  it("自分たちが投げた日本語の Error は、その文を出す", () => {
    expect(hostErrorText(new Error("ログインの有効期限が切れました。"), FALLBACK)).toBe("ログインの有効期限が切れました。");
    expect(hostErrorText(new Error("  確認回数の上限に達しました。  "), FALLBACK)).toBe("確認回数の上限に達しました。");
  });

  it("通信の失敗は、ブラウザの英語を出さず fallback にする", () => {
    for (const reason of [
      new TypeError("Failed to fetch"),
      new TypeError("Load failed"),
      new TypeError("NetworkError when attempting to fetch resource."),
      new DOMException("signal is aborted without reason", "AbortError"),
      new DOMException("The operation timed out.", "TimeoutError"),
    ]) {
      const text = hostErrorText(reason, FALLBACK);
      expect(text, String(reason)).toBe(FALLBACK);
      expect(text).not.toMatch(/Failed to fetch|Load failed|NetworkError|aborted|timed out/);
    }
  });

  it("名前が Error でも、英語の文は出さない", () => {
    expect(hostErrorText(new Error("status unavailable"), FALLBACK)).toBe(FALLBACK);
    expect(hostErrorText(new Error("invalid status"), FALLBACK)).toBe(FALLBACK);
    expect(hostErrorText(new Error(""), FALLBACK)).toBe(FALLBACK);
    expect(hostErrorText(new Error("   "), FALLBACK)).toBe(FALLBACK);
  });

  it("Error のサブクラスと、Error でない値は fallback にする", () => {
    class SessionError extends Error {}
    const subclass = new SessionError("ログインの有効期限が切れました。");
    subclass.name = "SessionError";
    expect(hostErrorText(subclass, FALLBACK)).toBe(FALLBACK);
    expect(hostErrorText("Failed to fetch", FALLBACK)).toBe(FALLBACK);
    expect(hostErrorText({ message: "ログインの有効期限が切れました。" }, FALLBACK)).toBe(FALLBACK);
    expect(hostErrorText(null, FALLBACK)).toBe(FALLBACK);
    expect(hostErrorText(undefined, FALLBACK)).toBe(FALLBACK);
  });
});
