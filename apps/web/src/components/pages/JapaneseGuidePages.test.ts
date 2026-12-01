import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Guide } from "@/content/guides";
import type { CardModel } from "@/lib/card-model";

const state = vi.hoisted(() => ({ config: { groupInquiryEnabled: true, siteUrl: "https://experience.example" } as Record<string, unknown> }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ get config() { return state.config; }, isPreview: false }));
vi.mock("@/components/CardDates", () => ({ CardDates: () => null }));

import { GuideArticle } from "./GuideArticle";
import { GuidesListPage, japaneseGuideCatalog } from "./GuidesListPage";

const guide = (slug: string, over: Partial<Guide> = {}): Guide => ({
  slug, language: "ja", title: "雨の日の鎌倉", description: "雨の日の過ごし方。", category: { slug: "walks", label: "Walks", labelJa: "歩く", displayOrder: 1 },
  author: { name: "合成 花子", role: "合成のホスト", bio: "使い捨ての紹介です。" }, publishedAt: "2026-11-14", updatedAt: "2026-11-15",
  relatedExperienceSlugs: ["tea"], relatedGuideSlugs: ["other"], faq: [{ question: "雨の日でも歩けますか", answer: "天気に合わせて過ごし方を選べます。" }],
  body: "## 屋根の下で\n\n雨の日は、手を動かす体験がいいです。\n\n## 器を繕う\n\n欠けた器をひとつ持って行きます。", ...over,
});
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]!.replaceAll("&amp;", "&"));
const card = {
  slug: "tea", title: "器を繕う二時間", lead: "器を直します。", cover: null, withLabel: "合成ホストが案内", face: { name: "合成ホスト", initial: "合", image: null },
  groupLabel: "1名", durationLabel: "2時間", language: null, scheduleLabel: "土曜日", priceLabel: "¥4,000", priceIsFrom: false, offers: [],
} as unknown as CardModel;

beforeEach(() => { state.config = { groupInquiryEnabled: true, siteUrl: "https://experience.example" }; });

describe("shared guide listing", () => {
  it("shows Japanese category labels and Japanese article URLs", () => {
    const html = renderToStaticMarkup(createElement(GuidesListPage, { catalog: japaneseGuideCatalog([guide("rainy-kamakura")]), locale: "ja" }));
    expect(hrefs(html)).toContain("/ja/guides/rainy-kamakura");
    expect(text(html)).toContain("読みもの");
    expect(text(html)).toContain("歩く");
    expect(text(html)).toContain("雨の日の鎌倉");
    expect(text(html)).toContain("合成 花子");
  });
});

describe("shared Japanese guide article", () => {
  it("uses the update date rather than the content check date", async () => {
    const article = await GuideArticle({
      guide: guide("rainy-kamakura", { updatedAt: "2026-11-15", checkedAt: "2026-11-16", relatedExperienceSlugs: [], faq: [] }),
      variant: "published", query: {}, locale: "ja", japaneseGuides: [], experienceCards: [], experienceCardDates: { kind: "given", occurrences: null },
    });
    const html = renderToStaticMarkup(article);
    expect(html.match(/更新[\s\S]*?<time dateTime="([^"]+)"/)?.[1]).toBe("2026-11-15");
  });

  it("shows the outline, native experience CTA, FAQ, consultation, related guide and author in Japanese", async () => {
    const article = await GuideArticle({
      guide: guide("rainy-kamakura"), variant: "published", query: {}, locale: "ja", japaneseGuides: [guide("other", { title: "鎌倉の朝", relatedGuideSlugs: [], relatedExperienceSlugs: [] })],
      experienceCards: [card], experienceCardDates: { kind: "given", occurrences: null },
    });
    const html = renderToStaticMarkup(article);
    const words = text(html);
    expect(words).toContain("読みもの / 歩く");
    expect(words).toContain("この記事の内容1. 屋根の下で2. 器を繕う");
    expect(words).toContain("欠けた器をひとつ持って行きます。");
    expect(words).toContain("この記事に出てくる体験器を繕う二時間");
    expect(words).toContain("¥4,000 / 人 · 2時間");
    expect(words).toContain("よくある質問雨の日でも歩けますか");
    expect(words).toContain("この記事のことで、相談したいときは");
    expect(words).toContain("次に読む鎌倉の朝");
    expect(words).toContain("この記事を書いた人合成 花子・使い捨ての紹介です。");
    expect(hrefs(html)).toEqual(expect.arrayContaining(["/ja/guides", "/ja/experiences/tea", "/ja/inquiry", "/ja/guides/other"]));
    expect(html).toContain("https://experience.example/ja/guides/rainy-kamakura");
  });

  it("omits absent experiences and inquiry, and omits a duplicate update date", async () => {
    state.config = { groupInquiryEnabled: false, siteUrl: "https://experience.example" };
    const article = await GuideArticle({
      guide: guide("rainy-kamakura", { updatedAt: "2026-11-14", relatedExperienceSlugs: [], faq: [] }),
      variant: "published", query: {}, locale: "ja", japaneseGuides: [], experienceCards: [], experienceCardDates: { kind: "given", occurrences: null },
    });
    const words = text(renderToStaticMarkup(article));
    expect(words).not.toContain("この記事に出てくる体験");
    expect(words).not.toContain("更新");
    expect(words).not.toContain("相談したいときは");
  });
});

describe("a written guide's photos show no credit (#926)", () => {
  const FIGURE = "00000000-0000-4000-8000-000000000102";
  const written = (language: "ja" | "en"): Guide => guide("written", {
    language,
    title: language === "ja" ? "書いた記事" : "A written guide",
    // 以前は、記事の写真のクレジットが、カバーの下と本文の写真の下に出ていた。データにも渡さない。
    hero: { src: "/api/public/guides/media/00000000-0000-4000-8000-000000000101", alt: language === "ja" ? "表紙の説明" : "The cover", width: 1200, height: 800, licensed: false },
    body: language === "ja"
      ? `## 屋根の下で\n\n本文です。\n\n![図の説明](niho-guide-asset:${FIGURE})\n\n![門](/guides/gate.jpg "雨の門")`
      : `## Under a roof\n\nBody.\n\n![The figure](niho-guide-asset:${FIGURE})\n\n![Gate](/guides/gate.jpg "A rainy gate")`,
    publicFigures: [{ assetId: FIGURE, src: `/api/public/guides/media/${FIGURE}` }],
    relatedExperienceSlugs: [], faq: [],
  });
  const render = async (language: "ja" | "en") => renderToStaticMarkup(await GuideArticle({
    guide: written(language), variant: "published", query: {}, locale: language, japaneseGuides: [], experienceCards: [], experienceCardDates: { kind: "given", occurrences: null },
  }));

  it("Japanese and English pages draw the cover and the body photo, with no credit text, and the body photo's own caption stays", async () => {
    for (const language of ["ja", "en"] as const) {
      const html = await render(language);
      expect(html, language).toContain("/api/public/guides/media/00000000-0000-4000-8000-000000000101");
      expect(html, language).toContain(`/api/public/guides/media/${FIGURE}`);
      // The cover and the asset photo have no figcaption at all; only the photo that has a caption of its own does.
      expect(html.match(/<figcaption/g) ?? [], language).toHaveLength(1);
      expect(text(html), language).toContain(language === "ja" ? "雨の門" : "A rainy gate");
      expect(html, language).not.toMatch(/Photo:|写真：|クレジット/);
    }
  });
});

