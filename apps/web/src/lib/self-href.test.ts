import { describe, expect, it } from "vitest";
import { selfHref } from "./self-href";

describe("失敗した一覧の「もう一度試す」（#886）", () => {
  it("日付・人数・分類・検索語を残した、自分のアドレスへ", () => {
    expect(selfHref("/ja/experiences", { date: "2026-12-05", guests: "2", category: "food", q: "お茶" })).toBe("/ja/experiences?date=2026-12-05&guests=2&category=food&q=%E3%81%8A%E8%8C%B6");
  });

  it("絞り込みが無ければ、パスだけ。関係の無い値は持ち越さない", () => {
    expect(selfHref("/experiences", {})).toBe("/experiences");
    expect(selfHref("/experiences", { token: "secret", q: undefined })).toBe("/experiences");
  });
});
