/**
 * 記事の公開ページの場所（#922）。記事は書かれた言語の側にだけある：英語の記事は `/guides/<slug>`、日本語の記事は `/ja/guides/<slug>`
 * （もう一方の側では 404）。画面（編集画面の帯・お知らせ）も、サーバーが返す公開 URL（編集画面・運営の CLI が使う）も、ここ1か所から作る。
 * 言語が書かれていない記事は、英語のサイトの記事として扱う（編集画面の `draftOf` と同じ）。
 */
export type GuideLanguage = "en" | "ja";

export function guidePublicPath(slug: string, language: GuideLanguage | undefined): string {
  return `${language === "ja" ? "/ja" : ""}/guides/${encodeURIComponent(slug)}`;
}
