import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ config: { japaneseSiteEnabled: false } }));
vi.mock("@/lib/config", () => ({ get config() { return state.config; } }));

import { hostIntroPath } from "./intro-path";
import { hostSignedOutPath, setHostSignedOutIntroPath } from "./client-session";

beforeEach(() => { state.config = { japaneseSiteEnabled: false }; });

describe("ホストの紹介のページの行き先（#889）", () => {
  it("日本語サイトが開いていれば /ja/host、閉じていれば /host（行き止まりにしない）", () => {
    expect(hostIntroPath()).toBe("/host");
    state.config = { japaneseSiteEnabled: true };
    expect(hostIntroPath()).toBe("/ja/host");
  });

  it("セッションが終わったブラウザの行き先も、コンソールが決めた紹介のページ。アプリの中は開始画面", () => {
    expect(hostSignedOutPath(false)).toBe("/host");
    setHostSignedOutIntroPath("/ja/host");
    expect(hostSignedOutPath(false)).toBe("/ja/host");
    expect(hostSignedOutPath(true)).toBe("/host/launch");
    setHostSignedOutIntroPath("/host");
  });
});
