import { describe, expect, it } from "vitest";
import { languageButtonTarget, languageSwitchTarget } from "./locale-links";
import { experienceCounterparts, mapJapaneseExperiences, mapPublicationJapaneseExperiences, pairLanguages, SITE_OWNED_PAIRS, siteOwnedPair, staticPair } from "./localized-mapping";
import { sitemapEntries } from "./sitemap-entries";

const catalog = (releaseId: string, ...slugs: string[]) => ({ releaseId, experiences: slugs.map((slug) => ({ slug })) });
const detail = (slug: string, releaseId: string, bookingReady: boolean) => ({
  releaseId,
  experience: { slug },
  localization: { termsFingerprint: `sha256:${"a".repeat(64)}`, bookingReady, unavailableCopyKey: bookingReady ? null : "booking.unavailableJa" as const },
});
const page = (sourcePath: string, path: string, indexable = true, seoIndexable = indexable) => ({ route: { sourcePath, path, indexable }, seo: { indexable: seoIndexable } });

describe("experience mapping (owner decision 2026-10-31)", () => {
  it("pairs each slug of the same release's Japanese catalog with /ja/experiences/{slug}", () => {
    expect([...mapJapaneseExperiences("release-1", catalog("release-1", "tea-ceremony", "zen-walk")).values()]).toEqual([
      { slug: "tea-ceremony", englishPath: "/experiences/tea-ceremony", japanesePath: "/ja/experiences/tea-ceremony", bookingReady: false, japaneseOnly: false },
      { slug: "zen-walk", englishPath: "/experiences/zen-walk", japanesePath: "/ja/experiences/zen-walk", bookingReady: false, japaneseOnly: false },
    ]);
  });

  it("pairs nothing without that release's catalog", () => {
    expect(mapJapaneseExperiences("release-1", null).size).toBe(0);
    expect(mapJapaneseExperiences("release-1", catalog("release-2", "tea-ceremony")).size).toBe(0);
  });

  it("does not guess: a slug outside the catalog, or not a contract slug, stays unpaired", () => {
    const mapping = mapJapaneseExperiences("release-1", catalog("release-1", "tea-ceremony", "../host", "Tea_Ceremony", "a--b"));
    expect([...mapping.keys()]).toEqual(["tea-ceremony"]);
    expect(mapping.get("zen-walk")).toBeUndefined();
  });

  it("drops a slug whose detail is from another release, and ignores details outside the catalog", () => {
    const mapping = mapJapaneseExperiences("release-1", catalog("release-1", "tea-ceremony", "zen-walk"), [detail("tea-ceremony", "release-2", true), detail("english-only", "release-1", true)]);
    expect([...mapping.keys()]).toEqual(["zen-walk"]);
  });

  it("opens the booking pair only when a detail of the release says Japanese booking is ready", () => {
    const mapping = mapJapaneseExperiences("release-1", catalog("release-1", "tea-ceremony", "zen-walk", "pottery"), [detail("tea-ceremony", "release-1", true), detail("zen-walk", "release-1", false)]);
    expect(experienceCounterparts(mapping)).toEqual({
      "/experiences/tea-ceremony": "/ja/experiences/tea-ceremony",
      "/experiences/tea-ceremony/book": "/ja/experiences/tea-ceremony/book",
      "/experiences/zen-walk": "/ja/experiences/zen-walk",
      "/experiences/pottery": "/ja/experiences/pottery",
    });
  });
});

describe("language switch on experience pages", () => {
  const statics = { "/": "/ja", "/experiences": "/ja/experiences", "/host": "/ja/host", "/help": "/ja/help" };
  const counterparts = { ...statics, ...experienceCounterparts(mapJapaneseExperiences("release-1", catalog("release-1", "tea-ceremony"))) };

  it("switches a paired detail both ways, keeping only browse-safe query fields", () => {
    expect(languageSwitchTarget("/experiences/tea-ceremony", "date=2026-11-03&guests=2&token=secret", counterparts)).toBe("/ja/experiences/tea-ceremony?date=2026-11-03&guests=2");
    expect(languageSwitchTarget("/ja/experiences/tea-ceremony", "offer=offer-1&contact=private", counterparts)).toBe("/experiences/tea-ceremony?offer=offer-1");
  });

  it("shows no switch for an unpaired detail or a booking page whose Japanese booking is not known open", () => {
    expect(languageSwitchTarget("/experiences/english-only", "", counterparts)).toBeNull();
    expect(languageSwitchTarget("/experiences/tea-ceremony/book", "date=2026-11-03", counterparts)).toBeNull();
    expect(languageSwitchTarget("/ja/experiences/tea-ceremony/book", "", counterparts)).toBeNull();
  });

  it("shows no experience switch at all without a paired release", () => {
    expect(languageSwitchTarget("/experiences/tea-ceremony", "", { ...statics, ...experienceCounterparts(mapJapaneseExperiences("release-1", catalog("release-2", "tea-ceremony"))) })).toBeNull();
  });
});

describe("static pairs and hreflang", () => {
  it("pairs a static page only when the Japanese page is indexable and the English page is indexed", () => {
    expect(staticPair(page("/", "/ja"))).toEqual({ englishPath: "/", japanesePath: "/ja" });
    expect(staticPair(page("/host", "/ja/host", true, false))).toBeNull();
    expect(staticPair(page("/experiences", "/ja/experiences", false, true))).toBeNull();
    // English /help is noindex, so even an indexable Japanese help page has no pair.
    expect(staticPair(page("/help", "/ja/help"))).toBeNull();
  });

  it("builds the one en/ja/x-default set, x-default being the English original", () => {
    expect(pairLanguages("https://e.example/experiences/tea", "https://e.example/ja/experiences/tea")).toEqual({
      en: "https://e.example/experiences/tea", ja: "https://e.example/ja/experiences/tea", "x-default": "https://e.example/experiences/tea",
    });
  });
});

// 日本語を原文にした商品（#59）：英語のページが無いので、言語切替・hreflang の組にならず、sitemap には日本語の URL だけが載る。
describe("Japanese-only experiences (#59)", () => {
  const sale = { offers: [{}] };
  const items = [
    { publication: { slug: "ja-first", japanese: {}, japaneseOnly: true }, saleTerms: sale },
    { publication: { slug: "ja-first-no-sale", japanese: {}, japaneseOnly: true }, saleTerms: null },
    { publication: { slug: "translated", japanese: {}, japaneseOnly: false }, saleTerms: sale },
  ];
  const mapping = mapPublicationJapaneseExperiences(items, true);

  it("keeps a Japanese-only experience that can be sold, marked, and drops one with no sale", () => {
    expect(mapping.get("ja-first")).toEqual({ slug: "ja-first", englishPath: "/experiences/ja-first", japanesePath: "/ja/experiences/ja-first", bookingReady: true, japaneseOnly: true });
    expect(mapping.has("ja-first-no-sale")).toBe(false);
    expect(mapping.get("translated")?.japaneseOnly).toBe(false);
  });

  it("marks it as having no counterpart (no button at all), while a translated experience keeps its pair", () => {
    const rows = experienceCounterparts(mapping);
    expect(rows["/experiences/ja-first"]).toBe("");
    expect(rows["/experiences/ja-first/book"]).toBe("");
    expect(rows["/experiences/translated"]).toBe("/ja/experiences/translated");
    expect(languageSwitchTarget("/ja/experiences/ja-first", "", rows)).toBeNull();
  });

  it("lists only the Japanese URL in the sitemap, with no hreflang, and never an English URL", () => {
    const entries = sitemapEntries({
      siteUrl: "https://experience.example",
      experiences: [{ slug: "translated", updatedAt: "2026-11-01T00:00:00.000Z" }],
      guides: [],
      japanese: { pages: [], experiences: mapping },
    });
    const urls = entries.map((entry) => entry.url);
    expect(urls).toContain("https://experience.example/ja/experiences/ja-first");
    expect(urls).not.toContain("https://experience.example/experiences/ja-first");
    const own = entries.find((entry) => entry.url === "https://experience.example/ja/experiences/ja-first");
    expect(own?.alternates).toBeUndefined();
    const translated = entries.find((entry) => entry.url === "https://experience.example/experiences/translated");
    expect(translated?.alternates?.languages?.ja).toBe("https://experience.example/ja/experiences/translated");
  });
});

// 言語のボタン（#562）：同じページの相手の言語へ、無ければ相手の言語のトップへ。日本語だけの商品では出さない。
describe("language button target", () => {
  const rows = { "/": "/ja", "/experiences": "/ja/experiences", "/experiences/tea": "/ja/experiences/tea", "/experiences/ja-first": "", "/experiences/ja-first/book": "" };

  it("moves to the same page in the other language, keeping browse-safe query fields", () => {
    expect(languageButtonTarget("/experiences/tea", "date=2026-11-20&token=x", rows)).toBe("/ja/experiences/tea?date=2026-11-20");
    expect(languageButtonTarget("/ja/experiences/tea", "", rows)).toBe("/experiences/tea");
    expect(languageButtonTarget("/ja", "", rows)).toBe("/");
    expect(languageButtonTarget("/", "", rows)).toBe("/ja");
  });

  it("moves between the About pages and between the Privacy pages, which this site writes in both languages (#658, #892)", () => {
    const withOwn = { ...rows, ...Object.fromEntries(SITE_OWNED_PAIRS.map((pair) => [pair.englishPath, pair.japanesePath])) };
    expect(SITE_OWNED_PAIRS).toEqual([
      { englishPath: "/about", japanesePath: "/ja/about" },
      { englishPath: "/privacy", japanesePath: "/ja/privacy" },
    ]);
    expect(languageButtonTarget("/about", "", withOwn)).toBe("/ja/about");
    expect(languageButtonTarget("/ja/about", "", withOwn)).toBe("/about");
    expect(languageButtonTarget("/privacy", "", withOwn)).toBe("/ja/privacy");
    expect(languageButtonTarget("/ja/privacy", "", withOwn)).toBe("/privacy");
    expect(siteOwnedPair("/ja/about")).toEqual(siteOwnedPair("/about"));
    expect(siteOwnedPair("/ja/privacy")).toEqual({ englishPath: "/privacy", japanesePath: "/ja/privacy" });
    expect(siteOwnedPair("/ja/privacy")).toEqual(siteOwnedPair("/privacy"));
  });

  it("goes to the other language's top page where the page has no pair", () => {
    expect(languageButtonTarget("/ja/business", "", rows)).toBe("/");
    expect(languageButtonTarget("/ja/experiences/unlisted", "", rows)).toBe("/");
    expect(languageButtonTarget("/guides/some", "", rows)).toBe("/ja");
  });

  it("is not shown on a Japanese-only experience's pages", () => {
    expect(languageButtonTarget("/ja/experiences/ja-first", "", rows)).toBeNull();
    expect(languageButtonTarget("/ja/experiences/ja-first/book", "", rows)).toBeNull();
  });
});
