import { describe, expect, it } from "vitest";
import { guidePairLinksOf } from "./guide-pairs";

describe("the language switch's table of paired articles (#928)", () => {
  it("leads both ways by full path, whatever the two slugs are, from the English list or from the Japanese one, and is empty without a pair", () => {
    const english = guidePairLinksOf([
      { slug: "rainy-kamakura", pair: { slug: "amenohi-no-kamakura", language: "ja" } },
      { slug: "tea", pair: { slug: "tea-ja", language: "ja" } },
      { slug: "unpaired" },
    ]);
    expect(english).toEqual({
      "/guides/rainy-kamakura": "/ja/guides/amenohi-no-kamakura", "/ja/guides/amenohi-no-kamakura": "/guides/rainy-kamakura",
      "/guides/tea": "/ja/guides/tea-ja", "/ja/guides/tea-ja": "/guides/tea",
    });
    expect(Object.isFrozen(english)).toBe(true);
    expect(guidePairLinksOf([{ slug: "amenohi-no-kamakura", pair: { slug: "rainy-kamakura", language: "en" } }])).toEqual({
      "/ja/guides/amenohi-no-kamakura": "/guides/rainy-kamakura", "/guides/rainy-kamakura": "/ja/guides/amenohi-no-kamakura",
    });
    expect(guidePairLinksOf([])).toEqual({});
    expect(guidePairLinksOf([{ slug: "unpaired" }])).toEqual({});
  });
});
