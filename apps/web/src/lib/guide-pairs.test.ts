import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { guidePairLinksOf } from "./guide-pairs";

describe("the language switch's table of paired articles (#928)", () => {
  it("leads both ways by full path, whatever the two slugs are, and is empty without a pair", () => {
    const links = guidePairLinksOf([{ enSlug: "rainy-kamakura", jaSlug: "amenohi-no-kamakura" }, { enSlug: "tea", jaSlug: "tea-ja" }]);
    expect(links).toEqual({
      "/guides/rainy-kamakura": "/ja/guides/amenohi-no-kamakura", "/ja/guides/amenohi-no-kamakura": "/guides/rainy-kamakura",
      "/guides/tea": "/ja/guides/tea-ja", "/ja/guides/tea-ja": "/guides/tea",
    });
    expect(Object.isFrozen(links)).toBe(true);
    expect(guidePairLinksOf([])).toEqual({});
  });
});
