import { hasSavedChangesSincePublication, writeStatusLabel, WRITE_STATE_WORDS, type WriteCategory, type WriteGuide, type WriteProviderChoice } from "@/lib/write/client-types";
import { pairMark } from "@/lib/write/counterpart-words";
import { languageMark } from "@/lib/write/language";

/** 記事の一覧（#845）。見た目から切り離した判定：絞り込み・件数・カードに出す文字。 */
export type ArticleFilter = "ALL" | "PUBLISHED" | "DRAFT" | "STOPPED";

export const ARTICLE_FILTERS: readonly { readonly key: ArticleFilter; readonly label: string }[] = [
  { key: "ALL", label: "すべて" },
  { key: "PUBLISHED", label: WRITE_STATE_WORDS.published },
  { key: "DRAFT", label: WRITE_STATE_WORDS.draft },
  { key: "STOPPED", label: WRITE_STATE_WORDS.stopped },
];

/** 停止中は、自分で止めた記事と、運営により止められた記事の両方。 */
export function matchesArticleFilter(guide: Pick<WriteGuide, "status">, filter: ArticleFilter): boolean {
  if (filter === "ALL") return true;
  if (filter === "STOPPED") return guide.status === "STOPPED" || guide.status === "OPS_STOPPED";
  return guide.status === filter;
}

export function articleFilterCounts(articles: readonly Pick<WriteGuide, "status">[]): Record<ArticleFilter, number> {
  return {
    ALL: articles.length,
    PUBLISHED: articles.filter((guide) => matchesArticleFilter(guide, "PUBLISHED")).length,
    DRAFT: articles.filter((guide) => matchesArticleFilter(guide, "DRAFT")).length,
    STOPPED: articles.filter((guide) => matchesArticleFilter(guide, "STOPPED")).length,
  };
}

/** 検索の対象は題名とURL（slug）。前後の空白と大文字小文字は見ない。 */
export function filterArticles<T extends Pick<WriteGuide, "status" | "title" | "slug">>(articles: readonly T[], filter: ArticleFilter, query: string): T[] {
  const needle = query.trim().toLocaleLowerCase("ja");
  return articles.filter((guide) => matchesArticleFilter(guide, filter) && (!needle || guide.title.toLocaleLowerCase("ja").includes(needle) || guide.slug.includes(needle)));
}

export type ArticleTone = "live" | "changed" | "draft" | "stopped" | "ops";

export interface ArticleStatus {
  /** 色を見なくても分かる文字。例：「公開中」「公開中・まだ公開していない変更があります」。 */
  readonly text: string;
  readonly tone: ArticleTone;
}

/** 状態の言葉は編集画面の帯と同じ（`writeStatusLabel`、#922）。色を見なくても分かるよう、必ず文字で出す。 */
export function articleStatus(guide: Pick<WriteGuide, "status" | "currentPublication" | "revision">): ArticleStatus {
  const text = writeStatusLabel(guide);
  if (guide.status === "OPS_STOPPED") return { text, tone: "ops" };
  if (guide.status === "STOPPED") return { text, tone: "stopped" };
  if (guide.status === "DRAFT") return { text, tone: "draft" };
  return { text, tone: hasSavedChangesSincePublication(guide) ? "changed" : "live" };
}

const JST = "Asia/Tokyo";
const yearOf = (date: Date) => new Intl.DateTimeFormat("en-US", { timeZone: JST, year: "numeric" }).format(date);

/** 「11月27日に更新」。今年でなければ年も付ける（日本時間）。 */
export function articleUpdatedLabel(updatedAtUtc: string, now: Date = new Date()): string {
  const updated = new Date(updatedAtUtc);
  if (Number.isNaN(updated.getTime())) return "";
  const withYear = yearOf(updated) !== yearOf(now);
  return `${updated.toLocaleDateString("ja-JP", { timeZone: JST, ...(withYear ? { year: "numeric" } : {}), month: "long", day: "numeric" })}に更新`;
}

export const UNTITLED_ARTICLE = "無題の記事";
export const CATEGORY_UNSET = "カテゴリ未設定";

export interface ArticleCardModel {
  readonly id: string;
  readonly title: string;
  /** 題名の言語。題名が無いときの「無題の記事」は日本語。 */
  readonly titleLang: "en" | "ja";
  /** 書いた言語の小さな印（日本語・English、#927）。 */
  readonly language: ReturnType<typeof languageMark>;
  /** 対の相手の言語の小さな印（日本語と英語の記事を結んでいるときだけ、#928）。一覧は対を1つにまとめず、2行のまま。 */
  readonly pair: ReturnType<typeof pairMark>;
  readonly coverAssetId: string | null;
  readonly status: ArticleStatus;
  readonly updated: string;
  /** カテゴリ。設定が無ければ「カテゴリ未設定」。表紙が無いカードでは、表紙の代わりの印に出す（題を2回出さない、#870）。 */
  readonly category: string;
  /** 所属ホスト（複数のときだけ）・関連体験の数（1件以上のときだけ）。 */
  readonly details: readonly string[];
}

/** 所属ホストを出すのは、ホストが複数、または記事の持ち主（自分／各ホスト）が2つ以上あるとき。1つしか無ければ出さない。 */
export function showArticleHosts(articles: readonly Pick<WriteGuide, "subject">[], providers: readonly Pick<WriteProviderChoice, "id">[]): boolean {
  if (providers.length > 1) return true;
  return new Set(articles.map((guide) => guide.subject.kind === "WRITER" ? "WRITER" : guide.subject.providerId)).size > 1;
}

function subjectLabel(guide: Pick<WriteGuide, "subject">, providers: readonly WriteProviderChoice[]): string | undefined {
  return guide.subject.kind === "WRITER" ? "自分の記事" : providers.find((provider) => provider.id === (guide.subject as { providerId: string }).providerId)?.displayName;
}

/** カテゴリは、名前が分かればその名前、設定済みで名前を読み込めないときは URL 用の語（未設定と取り違えない）、無ければ「カテゴリ未設定」。 */
function categoryLabel(guide: Pick<WriteGuide, "categorySlug">, labels: ReadonlyMap<string, string>): string {
  return guide.categorySlug ? (labels.get(guide.categorySlug) ?? guide.categorySlug) : CATEGORY_UNSET;
}

export function articleCardModel(
  guide: WriteGuide,
  context: { readonly providers: readonly WriteProviderChoice[]; readonly categories: readonly WriteCategory[]; readonly showHost: boolean; readonly now?: Date },
): ArticleCardModel {
  const labels = new Map(context.categories.map((category) => [category.slug, category.labelJa]));
  const host = context.showHost ? subjectLabel(guide, context.providers) : undefined;
  return {
    id: guide.id,
    title: guide.title.trim() || UNTITLED_ARTICLE,
    titleLang: guide.title.trim() ? (guide.content.language ?? "en") : "ja",
    language: languageMark(guide),
    pair: pairMark(guide),
    coverAssetId: guide.cover?.assetId ?? null,
    status: articleStatus(guide),
    updated: articleUpdatedLabel(guide.updatedAtUtc, context.now),
    category: categoryLabel(guide, labels),
    details: [host, guide.draftProductLinks.length ? `関連体験 ${guide.draftProductLinks.length}` : undefined].filter((item): item is string => Boolean(item)),
  };
}

const QUERY_SHOWN_CHARS = 24;

/**
 * 検索や絞り込みで0件のときの文（#870）。何が効いているかを言い、解除の道を添える。
 * 検索語だけ・状態だけ・その両方で、言い方を変える。
 */
export function noMatchCopy(query: string, filter: ArticleFilter): { readonly title: string; readonly text: string } {
  const word = query.trim();
  const shown = [...word].length > QUERY_SHOWN_CHARS ? `${[...word].slice(0, QUERY_SHOWN_CHARS).join("")}…` : word;
  const label = ARTICLE_FILTERS.find((item) => item.key === filter)?.label ?? "";
  if (word && filter !== "ALL") return { title: `「${shown}」に合う${label}の記事はありません`, text: "検索語を変えるか、条件を外してください。" };
  if (word) return { title: `「${shown}」に合う記事はありません`, text: "題名またはURLの一部で探します。つづりを確かめてください。" };
  return { title: `${label}の記事はありません`, text: "ほかの状態に切り替えるか、すべての記事を見てください。" };
}
