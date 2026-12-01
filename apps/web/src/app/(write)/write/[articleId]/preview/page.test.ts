import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ article: null as unknown, categories: [] as unknown[] }));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not found"); } }));
vi.mock("@/lib/write/page-access", () => ({
  loadWritePageAccess: async () => ({
    ok: true,
    context: { actorId: "hst_synthetic", repository: {
      getArticle: async () => state.article,
      listReadyMediaAssets: async () => [],
      listActiveCategories: async () => state.categories,
    } },
  }),
}));
vi.mock("@/lib/write/server", () => ({ validArticleId: () => true, writeApiError: () => ({ status: 500 }) }));

import WritePreviewPage from "./page";

const ID = "11111111-1111-4111-8111-111111111111";
const categories = [{ slug: "walks", labelEn: "Walks", labelJa: "散歩", displayOrder: 1 }];
const article = (language: "en" | "ja" | undefined, over: Record<string, unknown> = {}) => ({
  id: ID, slug: "synthetic-guide", title: language === "ja" ? "朝の鎌倉を歩く" : "A morning walk", description: "", categorySlug: "walks",
  content: { markdown: language === "ja" ? "## 歩く\n\n朝は静かです。" : "## Walk\n\nQuiet mornings.", ...(language ? { language } : {}), author: { name: "合成 花", role: "案内人", bio: "鎌倉の人" } },
  cover: null, draftProductLinks: [], status: "DRAFT", revision: 7, ...over,
});
const render = async (value: unknown) => {
  state.article = value;
  const element = await WritePreviewPage({ params: Promise.resolve({ articleId: ID }) });
  return renderToStaticMarkup(createElement("div", null, element));
};

describe("記事を書く画面のプレビューは、記事の言語で見せる（#922）", () => {
  beforeEach(() => { state.categories = categories; });

  it("日本語の記事：カテゴリー名・「この記事を書いた人」・著者の書き方が日本語で、英語の見出し・版の番号は出ない", async () => {
    const html = await render(article("ja"));
    expect(html).toContain("散歩");
    expect(html).toContain("この記事を書いた人");
    expect(html).toContain("合成 花</b>（案内人）");
    expect(html).toContain("・鎌倉の人");
    for (const english of ["Walks", "About the author", "Heads up", "revision", "Draft preview"]) expect(html, english).not.toContain(english);
    expect(html).toContain("ご注意");
    expect(html).toContain('<article lang="ja"');
  });

  it("英語の記事：公開ページと同じ英語（カテゴリー名・About the author.）。画面の注意の言葉は日本語のまま、版の番号は出ない", async () => {
    const html = await render(article("en"));
    expect(html).toContain("Walks");
    expect(html).toContain("About the author.");
    expect(html).toContain("合成 花</b> · 案内人");
    expect(html).not.toContain("revision");
    expect(html).toContain("ご注意");
    expect(html).not.toContain("Heads up");
    expect(html).toContain('<article lang="en"');
  });

  it("カテゴリーが未選択なら、記事の言語の「下書きプレビュー」", async () => {
    expect(await render(article("ja", { categorySlug: undefined }))).toContain("下書きプレビュー");
    expect(await render(article("en", { categorySlug: undefined }))).toContain("Draft preview");
    expect(await render(article(undefined, { categorySlug: undefined }))).toContain("Draft preview");
  });
});
