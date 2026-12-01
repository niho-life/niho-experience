import { describe, expect, it } from "vitest";
import { mapJapaneseExperiences } from "./localized-mapping";
import { sitemapEntries, type JapaneseSitemapRelease } from "./sitemap-entries";

const SITE = "https://experience.example.com";
const experiences = [
  { slug: "tea-ceremony", updatedAt: "2026-10-20T00:00:00Z" },
  { slug: "zen-walk", updatedAt: "2026-10-21T00:00:00Z" },
];
const guides = [
  { slug: "rainy-day", updatedAt: "2026-10-25" },
  { slug: "first-visit", updatedAt: "2026-10-01" },
];
const page = (sourcePath: string, path: string, indexable: boolean) => ({ route: { sourcePath, path, indexable }, seo: { indexable } });
const pages = [page("/", "/ja", true), page("/experiences", "/ja/experiences", true), page("/host", "/ja/host", true), page("/help", "/ja/help", false)];
const release = (catalogRelease: string, ...slugs: string[]): JapaneseSitemapRelease => ({
  pages,
  experiences: mapJapaneseExperiences("release-1", { releaseId: catalogRelease, experiences: slugs.map((slug) => ({ slug })) }),
});
const languages = (english: string, japanese: string) => ({ languages: { en: `${SITE}${english}`, ja: `${SITE}${japanese}`, "x-default": `${SITE}${english}` } });

describe("sitemap entries", () => {
  it("is exactly the English-and-guides sitemap while no Japanese release is prepared", () => {
    expect(sitemapEntries({ siteUrl: SITE, experiences, guides, japanese: null })).toStrictEqual([
      { url: `${SITE}/` },
      { url: `${SITE}/experiences` },
      { url: `${SITE}/host` },
      { url: `${SITE}/about` },
      { url: `${SITE}/privacy` },
      { url: `${SITE}/experiences/tea-ceremony`, lastModified: "2026-10-20T00:00:00Z" },
      { url: `${SITE}/experiences/zen-walk`, lastModified: "2026-10-21T00:00:00Z" },
      { url: `${SITE}/guides`, lastModified: "2026-10-25" },
      { url: `${SITE}/guides/rainy-day`, lastModified: "2026-10-25" },
      { url: `${SITE}/guides/first-visit`, lastModified: "2026-10-01" },
    ]);
    expect(sitemapEntries({ siteUrl: SITE, experiences: [], guides: [], japanese: null })).toStrictEqual([
      { url: `${SITE}/` }, { url: `${SITE}/experiences` }, { url: `${SITE}/host` }, { url: `${SITE}/about` }, { url: `${SITE}/privacy` },
    ]);
  });

  it("pairs static pages and paired details with en/ja/x-default, and lists the indexable Japanese pages", () => {
    expect(sitemapEntries({ siteUrl: SITE, experiences, guides: [], japanese: release("release-1", "tea-ceremony") })).toStrictEqual([
      { url: `${SITE}/`, alternates: languages("/", "/ja") },
      { url: `${SITE}/experiences`, alternates: languages("/experiences", "/ja/experiences") },
      { url: `${SITE}/host`, alternates: languages("/host", "/ja/host") },
      // About and Privacy are written here in both languages (#658, #892): each page carries the same hreflang pair as its twin.
      { url: `${SITE}/about`, alternates: languages("/about", "/ja/about") },
      { url: `${SITE}/privacy`, alternates: languages("/privacy", "/ja/privacy") },
      { url: `${SITE}/experiences/tea-ceremony`, lastModified: "2026-10-20T00:00:00Z", alternates: languages("/experiences/tea-ceremony", "/ja/experiences/tea-ceremony") },
      { url: `${SITE}/experiences/zen-walk`, lastModified: "2026-10-21T00:00:00Z" },
      { url: `${SITE}/ja`, alternates: languages("/", "/ja") },
      { url: `${SITE}/ja/experiences`, alternates: languages("/experiences", "/ja/experiences") },
      { url: `${SITE}/ja/host`, alternates: languages("/host", "/ja/host") },
      { url: `${SITE}/ja/about`, alternates: languages("/about", "/ja/about") },
      { url: `${SITE}/ja/privacy`, alternates: languages("/privacy", "/ja/privacy") },
      { url: `${SITE}/ja/experiences/tea-ceremony`, alternates: languages("/experiences/tea-ceremony", "/ja/experiences/tea-ceremony") },
    ]);
  });

  it("pairs About and Privacy only while the Japanese site is on (#658, #892)", () => {
    const entries = sitemapEntries({ siteUrl: SITE, experiences: [], guides: [], japanese: null });
    expect(entries.find((entry) => entry.url === `${SITE}/about`)).toStrictEqual({ url: `${SITE}/about` });
    expect(entries.find((entry) => entry.url === `${SITE}/privacy`)).toStrictEqual({ url: `${SITE}/privacy` });
    expect(entries.some((entry) => entry.url === `${SITE}/ja/about` || entry.url === `${SITE}/ja/privacy`)).toBe(false);
  });

  it("never lists a Japanese detail without its English page, nor one from another release", () => {
    const urls = (japanese: JapaneseSitemapRelease) => sitemapEntries({ siteUrl: SITE, experiences, guides: [], japanese }).map((entry) => entry.url);
    expect(urls(release("release-1", "japanese-only"))).not.toContain(`${SITE}/ja/experiences/japanese-only`);
    expect(urls(release("release-2", "tea-ceremony"))).not.toContain(`${SITE}/ja/experiences/tea-ceremony`);
  });

  it("leaves out Japanese static pages that are not indexable, and pairs a page only when both sides are indexed", () => {
    const japanese: JapaneseSitemapRelease = { pages: [page("/", "/ja", true), page("/experiences", "/ja/experiences", false), page("/host", "/ja/host", true), page("/help", "/ja/help", true)], experiences: new Map() };
    const entries = sitemapEntries({ siteUrl: SITE, experiences: [], guides: [], japanese });
    expect(entries.map((entry) => entry.url)).toEqual([`${SITE}/`, `${SITE}/experiences`, `${SITE}/host`, `${SITE}/about`, `${SITE}/privacy`, `${SITE}/ja`, `${SITE}/ja/host`, `${SITE}/ja/help`, `${SITE}/ja/about`, `${SITE}/ja/privacy`]);
    expect(entries.find((entry) => entry.url === `${SITE}/experiences`)).toStrictEqual({ url: `${SITE}/experiences` });
    // English /help is noindex and not in the sitemap, so the Japanese help page points nowhere.
    expect(entries.find((entry) => entry.url === `${SITE}/ja/help`)).toStrictEqual({ url: `${SITE}/ja/help` });
  });

  it("adds the Japanese service pages, 街の人, 読みもの and the categories that have experiences, only with a Japanese release (#561)", () => {
    const own = { people: [{ slug: "masato" }, { slug: "haruka" }], guides: [{ slug: "rain-walk", updatedAt: "2026-11-10" }, { slug: "old", updatedAt: "2026-10-01" }], categories: ["zen", "food"] };
    const entries = sitemapEntries({ siteUrl: SITE, experiences: [], guides: [], japanese: release("release-1"), japaneseOwn: own });
    const urls = entries.map((entry) => entry.url);
    for (const path of ["/ja/usage", "/ja/business", "/ja/schools", "/ja/people", "/ja/people/masato", "/ja/people/haruka", "/ja/guides", "/ja/guides/rain-walk", "/ja/guides/old", "/ja/experiences?category=zen", "/ja/experiences?category=food"]) expect(urls).toContain(`${SITE}${path}`);
    expect(entries.find((entry) => entry.url === `${SITE}/ja/guides`)?.lastModified).toBe("2026-11-10");
    // Never twice, and the noindex pages stay out.
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).not.toContain(`${SITE}/ja/inquiry`);
    // Without a Japanese release none of it is listed.
    expect(sitemapEntries({ siteUrl: SITE, experiences: [], guides: [], japanese: null, japaneseOwn: own }).some((entry) => entry.url.includes("/ja/"))).toBe(false);
  });

  it("does not list an empty 街の人, 読みもの or category (no empty page in search)", () => {
    const urls = sitemapEntries({ siteUrl: SITE, experiences: [], guides: [], japanese: release("release-1"), japaneseOwn: { people: [], guides: [], categories: [] } }).map((entry) => entry.url);
    expect(urls).toContain(`${SITE}/ja/usage`);
    for (const path of ["/ja/people", "/ja/guides"]) expect(urls).not.toContain(`${SITE}${path}`);
    expect(urls.some((url) => url.includes("category="))).toBe(false);
  });
});
