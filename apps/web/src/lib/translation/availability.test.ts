import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: { apiMode: "http", translationEnabled: false } }));

import { translationAvailable } from "./availability";

describe("英訳が使えるか（#912）", () => {
  it("http の接続では、英訳の flag が入っているときだけ使える（鍵が無いと起動しないので、flag だけで分かる）", () => {
    expect(translationAvailable({ apiMode: "http", translationEnabled: false })).toBe(false);
    expect(translationAvailable({ apiMode: "http", translationEnabled: true })).toBe(true);
  });

  it("引数が無ければ、いまの設定を読む", () => {
    expect(translationAvailable()).toBe(false);
  });

  it("mock の接続（開発・ブラウザのテスト）は、画面を今のままにする", () => {
    expect(translationAvailable({ apiMode: "mock", translationEnabled: false })).toBe(true);
  });
});
