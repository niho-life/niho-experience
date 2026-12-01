import type { WriteCategory, WriteGuide } from "./client-types";

/**
 * 記事を書く言語（#927）。日本語の記事は日本語サイトの「読みもの」（`/ja/guides`）、英語の記事は英語サイトの記事（`/guides`）に出る。
 * 日本語と英語は別々の記事で、言語は、最初に公開するまで書く画面で選べる。
 */
export type WriteLanguage = "en" | "ja";

/** 書いたことのない人の、はじめの言語（オーナー決定 2026-12-02）。 */
export const DEFAULT_WRITE_LANGUAGE: WriteLanguage = "ja";

/** 言語の名前は、その言語で。切替にも、公開後の表示にも、同じものを出す。 */
export const WRITE_LANGUAGE_NAMES: Readonly<Record<WriteLanguage, string>> = { ja: "日本語", en: "English" };

/** 言語を宣言していない保存済みの記事は、英語として扱う（画面の下書きと同じ）。 */
export function guideLanguage(guide: Pick<WriteGuide, "content">): WriteLanguage {
  return guide.content.language ?? "en";
}

/**
 * 一度でも公開した記事は、言語を変えられない。公開すると URL が言語のサイト（`/guides` と `/ja/guides`）に結び付き、変えると前の URL が
 * 404 になるため。store も同じ決めで断る（`GUIDE_LANGUAGE_LOCKED`）。公開後は DRAFT に戻らないので、DRAFT のあいだだけ変えられる
 * （記事 URL を初回公開後に変えられないのと同じ判定）。
 */
export function writeLanguageLocked(guide: Pick<WriteGuide, "status">): boolean {
  return guide.status !== "DRAFT";
}

/** カテゴリーの名は、記事の言語のもの。 */
export function writeCategoryLabel(category: Pick<WriteCategory, "labelJa" | "labelEn">, language: WriteLanguage): string {
  return language === "ja" ? category.labelJa : category.labelEn;
}

type Owned = Pick<WriteGuide, "subject" | "content" | "updatedAtUtc">;

function sameSubject(a: WriteGuide["subject"], b: WriteGuide["subject"]): boolean {
  return a.kind === b.kind && (a.kind !== "PROVIDER" || (b.kind === "PROVIDER" && a.providerId === b.providerId));
}

/**
 * 新しい記事の、はじめの言語：この持ち主（ホスト、または自分の記事）が直前に書いた記事の言語。書いたことが無ければ日本語。
 * 「直前」は、最後に更新された記事（一覧の並びには頼らない）。
 */
export function lastWrittenLanguage(articles: readonly Owned[], subject: WriteGuide["subject"]): WriteLanguage {
  let latest: Owned | undefined;
  for (const article of articles) {
    if (!sameSubject(article.subject, subject)) continue;
    if (!latest || article.updatedAtUtc > latest.updatedAtUtc) latest = article;
  }
  return latest ? guideLanguage(latest) : DEFAULT_WRITE_LANGUAGE;
}

/** 一覧の言語の印。表紙や題の邪魔にならない、小さな文字で出す（#927）。 */
export function languageMark(guide: Pick<WriteGuide, "content">): { readonly language: WriteLanguage; readonly name: string } {
  const language = guideLanguage(guide);
  return { language, name: WRITE_LANGUAGE_NAMES[language] };
}
