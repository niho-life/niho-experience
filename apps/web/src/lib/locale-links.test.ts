import { expect, it } from "vitest";
import { languageButtonTarget, languageSwitchTarget } from "./locale-links";

it("一覧の言語切り替えで category を保つ（秘密の値は保たない）", () => {
  const counterparts = { "/experiences": "/ja/experiences" };
  expect(languageSwitchTarget("/experiences", "category=sea&q=tea&token=x", counterparts)).toBe("/ja/experiences?category=sea&q=tea");
  expect(languageSwitchTarget("/ja/experiences", "category=zen&date=2026-11-30", counterparts)).toBe("/experiences?category=zen&date=2026-11-30");
});

it("記事の対（#928）：対のある記事は、スラッグが違っても、もう一方の記事へ行く。対の無い記事は、今までどおり", () => {
  const counterparts = { "/": "/ja" };
  const pairs = { "/guides/rainy-kamakura": "/ja/guides/amenohi-no-kamakura", "/ja/guides/amenohi-no-kamakura": "/guides/rainy-kamakura" };
  expect(languageButtonTarget("/guides/rainy-kamakura", "", counterparts, pairs)).toBe("/ja/guides/amenohi-no-kamakura");
  expect(languageButtonTarget("/ja/guides/amenohi-no-kamakura", "", counterparts, pairs)).toBe("/guides/rainy-kamakura");
  // An article with no public counterpart goes to the other language's top page, as before; so does one asked with no pairs at all.
  expect(languageButtonTarget("/guides/unpaired", "", counterparts, pairs)).toBe("/ja");
  expect(languageButtonTarget("/ja/guides/unpaired", "", counterparts, pairs)).toBe("/");
  expect(languageButtonTarget("/guides/rainy-kamakura", "", counterparts)).toBe("/ja");
  // A path that merely looks like a property of Object is not a pair.
  expect(languageButtonTarget("/constructor", "", counterparts, pairs)).toBe("/ja");
});
