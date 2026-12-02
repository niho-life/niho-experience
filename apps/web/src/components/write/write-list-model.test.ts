import { describe, expect, it } from "vitest";
import type { WriteGuide } from "@/lib/write/client-types";
import { ARTICLE_FILTERS, articleCardModel, articleFilterCounts, articleStatus, articleUpdatedLabel, filterArticles, noMatchCopy, showArticleHosts } from "./write-list-model";

const base: WriteGuide = {
  id: "00000000-0000-4000-8000-000000000478", slug: "slow-kamakura-morning", subject: { kind: "PROVIDER", providerId: "provider-a" },
  title: "A slow Kamakura morning", description: "", categorySlug: "local-life",
  content: { markdown: "", language: "en" }, draftProductLinks: [], status: "DRAFT", revision: 1,
  createdAtUtc: "2026-11-08T00:00:00.000Z", updatedAtUtc: "2026-11-27T01:00:00.000Z",
};
const published = (revision: number, sourceRevision: number, visibility: "PUBLIC" | "UNLISTED" = "PUBLIC"): WriteGuide => ({
  ...base, status: "PUBLISHED", revision, currentPublication: { id: 1, number: 1, sourceRevision, visibility, publishedAtUtc: "2026-11-08T00:00:00.000Z" },
});
const NOW = new Date("2026-12-01T03:00:00.000Z");
const providers = [{ id: "provider-a", displayName: "NIHO kamakura" }, { id: "provider-b", displayName: "Second Owner" }];
const categories = [{ slug: "local-life", labelEn: "Local life", labelJa: "暮らし", displayOrder: 1 }];

describe("記事の状態は、写真を見なくても取り違えない文字で出す（#845）", () => {
  it("公開中・下書き・停止中・運営により停止・URL を知っている人だけを、それぞれ別の文字にする（編集画面の帯と同じ言葉、#922）", () => {
    expect(articleStatus(published(3, 2))).toEqual({ text: "公開中", tone: "live" });
    expect(articleStatus(base)).toEqual({ text: "下書き", tone: "draft" });
    expect(articleStatus({ ...base, status: "STOPPED" })).toEqual({ text: "停止中", tone: "stopped" });
    expect(articleStatus({ ...base, status: "OPS_STOPPED" })).toEqual({ text: "運営により停止", tone: "ops" });
    expect(articleStatus(published(3, 2, "UNLISTED"))).toEqual({ text: "URL を知っている人だけ", tone: "live" });
  });

  it("公開後に保存した変更があるときは、公開中のまま「まだ公開していない変更があります」を足す（公開版の確定は revision +1）", () => {
    expect(articleStatus(published(3, 2))).toEqual({ text: "公開中", tone: "live" });
    expect(articleStatus(published(4, 2))).toEqual({ text: "公開中・まだ公開していない変更があります", tone: "changed" });
    expect(articleStatus(published(9, 2, "UNLISTED"))).toEqual({ text: "URL を知っている人だけ・まだ公開していない変更があります", tone: "changed" });
  });

  it("下書きや停止中の記事には、公開していない変更の文字を付けない", () => {
    expect(articleStatus({ ...base, revision: 9 }).text).toBe("下書き");
    expect(articleStatus({ ...base, status: "STOPPED", revision: 9 }).text).toBe("停止中");
  });
});

describe("絞り込みと検索", () => {
  const articles: WriteGuide[] = [
    { ...base, id: "a", slug: "draft-one", title: "Draft one" },
    { ...published(3, 2), id: "b", slug: "live-one", title: "Live one" },
    { ...published(3, 2), id: "c", slug: "live-two", title: "鎌倉の朝" },
    { ...base, id: "d", slug: "stopped-one", title: "Stopped one", status: "STOPPED" },
    { ...base, id: "e", slug: "ops-one", title: "Ops one", status: "OPS_STOPPED" },
  ];

  it("見出しの順は すべて・公開中・下書き・停止中", () => {
    expect(ARTICLE_FILTERS.map((item) => item.label)).toEqual(["すべて", "公開中", "下書き", "停止中"]);
  });

  it("停止中の件数は、自分で止めた記事と運営により止められた記事の合計", () => {
    expect(articleFilterCounts(articles)).toEqual({ ALL: 5, PUBLISHED: 2, DRAFT: 1, STOPPED: 2 });
    expect(filterArticles(articles, "STOPPED", "").map((guide) => guide.id)).toEqual(["d", "e"]);
  });

  it("題名とURLで探す。大文字小文字と前後の空白は見ない", () => {
    expect(filterArticles(articles, "ALL", "  LIVE ").map((guide) => guide.id)).toEqual(["b", "c"]);
    expect(filterArticles(articles, "ALL", "live-two").map((guide) => guide.id)).toEqual(["c"]);
    expect(filterArticles(articles, "ALL", "鎌倉").map((guide) => guide.id)).toEqual(["c"]);
    expect(filterArticles(articles, "PUBLISHED", "draft")).toEqual([]);
    expect(filterArticles(articles, "ALL", "does-not-exist")).toEqual([]);
  });
});

describe("更新日", () => {
  it("今年は月日だけ、今年でなければ年も付ける（日本時間）", () => {
    expect(articleUpdatedLabel("2026-11-27T01:00:00.000Z", NOW)).toBe("11月27日に更新");
    expect(articleUpdatedLabel("2025-11-27T01:00:00.000Z", NOW)).toBe("2025年11月27日に更新");
  });

  it("UTC の夜は日本時間の翌日として数える", () => {
    expect(articleUpdatedLabel("2026-11-26T16:00:00.000Z", NOW)).toBe("11月27日に更新");
  });

  it("読めない日付は空にする", () => {
    expect(articleUpdatedLabel("not-a-date", NOW)).toBe("");
  });
});

describe("カードに出す文字", () => {
  it("題が無い下書きは「無題の記事」（日本語）。題があれば記事の言語", () => {
    expect(articleCardModel({ ...base, title: "  " }, { providers, categories, showHost: false, now: NOW })).toMatchObject({ title: "無題の記事", titleLang: "ja" });
    expect(articleCardModel(base, { providers, categories, showHost: false, now: NOW })).toMatchObject({ title: "A slow Kamakura morning", titleLang: "en" });
  });

  it("対の記事は、対の相手の言語の小さな印を添える。対にまとめず、それぞれ別の1行（#928）", () => {
    const paired = { ...base, pair: { otherArticleId: "ja-one", otherLanguage: "ja" as const, otherStatus: "DRAFT" as const, otherTitle: "鎌倉の朝", translatedFromOther: true } };
    expect(articleCardModel(paired, { providers, categories, showHost: false, now: NOW }).pair).toEqual({ language: "ja", name: "日本語" });
    expect(articleCardModel(base, { providers, categories, showHost: false, now: NOW }).pair).toBeNull();
    expect(articleCardModel(paired, { providers, categories, showHost: false, now: NOW }).id).toBe(base.id);
    expect(articleCardModel({ ...base, content: { markdown: "", language: "ja" }, title: "鎌倉の朝" }, { providers, categories, showHost: false, now: NOW }).titleLang).toBe("ja");
  });

  it("カテゴリは名前、未設定なら「カテゴリ未設定」。設定済みで名前を読み込めないときは未設定と取り違えない", () => {
    expect(articleCardModel(base, { providers, categories, showHost: false, now: NOW }).category).toBe("暮らし");
    // 書いた言語の小さな印（#927）
    expect(articleCardModel(base, { providers, categories, showHost: false, now: NOW }).language).toEqual({ language: "en", name: "English" });
    expect(articleCardModel({ ...base, content: { markdown: "", language: "ja" } }, { providers, categories, showHost: false, now: NOW }).language).toEqual({ language: "ja", name: "日本語" });
    expect(articleCardModel({ ...base, categorySlug: undefined }, { providers, categories, showHost: false, now: NOW }).category).toBe("カテゴリ未設定");
    expect(articleCardModel(base, { providers, categories: [], showHost: false, now: NOW }).category).toBe("local-life");
  });

  it("所属ホストは複数のときだけ。自分の記事は「自分の記事」。関連体験は1件以上のときだけ数を出す", () => {
    const link = { providerId: "provider-a", productId: "tea-walk" };
    expect(articleCardModel({ ...base, draftProductLinks: [link, { ...link, productId: "x" }] }, { providers, categories, showHost: true, now: NOW }).details)
      .toEqual(["NIHO kamakura", "関連体験 2"]);
    expect(articleCardModel({ ...base, subject: { kind: "WRITER" } }, { providers, categories, showHost: true, now: NOW }).details).toEqual(["自分の記事"]);
    expect(articleCardModel(base, { providers, categories, showHost: false, now: NOW }).details).toEqual([]);
  });

  it("表紙と状態と更新日を持つ", () => {
    const model = articleCardModel({ ...published(4, 2), cover: { assetId: "asset-1", alt: "", credit: "", webConfirmed: true } }, { providers, categories, showHost: false, now: NOW });
    expect(model.coverAssetId).toBe("asset-1");
    expect(model.status.text).toBe("公開中・まだ公開していない変更があります");
    expect(model.updated).toBe("11月27日に更新");
    expect(articleCardModel(base, { providers, categories, showHost: false, now: NOW }).coverAssetId).toBeNull();
  });
});

describe("所属ホストを出す条件", () => {
  const owned = (providerId: string) => ({ subject: { kind: "PROVIDER" as const, providerId } });
  it("ホストが複数、または記事の持ち主が2つ以上のときだけ", () => {
    expect(showArticleHosts([owned("provider-a")], [providers[0]!])).toBe(false);
    expect(showArticleHosts([owned("provider-a")], providers)).toBe(true);
    expect(showArticleHosts([owned("provider-a"), owned("provider-a")], [providers[0]!])).toBe(false);
    expect(showArticleHosts([owned("provider-a"), { subject: { kind: "WRITER" as const } }], [providers[0]!])).toBe(true);
    expect(showArticleHosts([{ subject: { kind: "WRITER" as const } }], [])).toBe(false);
  });
});

describe("検索や絞り込みで0件のときの文（#870）", () => {
  it("検索語だけ・状態だけ・その両方で、何が効いているかを言う", () => {
    expect(noMatchCopy("zzzz", "ALL").title).toBe("「zzzz」に合う記事はありません");
    expect(noMatchCopy("", "STOPPED")).toMatchObject({ title: "停止中の記事はありません" });
    expect(noMatchCopy("  tea  ", "DRAFT").title).toBe("「tea」に合う下書きの記事はありません");
  });

  it("長い検索語は切って出す", () => {
    const long = "あ".repeat(40);
    expect(noMatchCopy(long, "ALL").title).toBe(`「${"あ".repeat(24)}…」に合う記事はありません`);
  });
});
