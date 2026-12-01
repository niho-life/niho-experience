import { describe, expect, it } from "vitest";
import { guidePublicPath } from "./public-path";

describe("記事の公開ページの場所（#922）", () => {
  it("英語の記事（と、言語が書かれていない記事）は /guides/<slug>、日本語の記事は /ja/guides/<slug>", () => {
    expect(guidePublicPath("slow-kamakura-morning", "en")).toBe("/guides/slow-kamakura-morning");
    expect(guidePublicPath("slow-kamakura-morning", undefined)).toBe("/guides/slow-kamakura-morning");
    expect(guidePublicPath("kamakura-calligraphy-first-time-ja", "ja")).toBe("/ja/guides/kamakura-calligraphy-first-time-ja");
  });

  it("slug は URL に使える形にして置く", () => {
    expect(guidePublicPath("a b/c", "ja")).toBe("/ja/guides/a%20b%2Fc");
  });
});
