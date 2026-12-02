import type { WriteGuide, WriteGuideStatus } from "./client-types";
import { WRITE_LANGUAGE_NAMES, guideLanguage, type WriteLanguage } from "./language";

/*
 * 日本語と英語の記事を対にする画面の言葉と、切替の項目（#928、基準モック write-airy-v1 の 7）。画面の部品が使う、考えるだけの部分：
 * 何を言うか、2つの記事のどちらがどの言語か、元がその後に直されたかの1行。
 */

export type CounterpartMode = "TRANSLATE" | "EMPTY";

export const otherWriteLanguage = (language: WriteLanguage): WriteLanguage => (language === "ja" ? "en" : "ja");

/** 「English ＋」「日本語 ＋」：まだ無い言語の記事を足す。 */
export const counterpartButtonLabel = (language: WriteLanguage): string => `${WRITE_LANGUAGE_NAMES[otherWriteLanguage(language)]} ＋`;

/** 小さな画面の言葉（モック 7）。`language` は、いま開いている記事の言語。 */
export function counterpartDialogWords(language: WriteLanguage) {
  const here = WRITE_LANGUAGE_NAMES[language];
  const there = otherWriteLanguage(language) === "en" ? "英語" : "日本語";
  return {
    title: `${there}の記事を作る`,
    lead: `${here === "日本語" ? "日本語" : "英語"}の記事はそのまま残ります。${there}の記事は、別に公開します。`,
    translate: { title: `${language === "en" ? "English " : "日本語"}から下書きを作る`, hint: "題・本文・写真の説明を訳します。確かめてから公開できます。" },
    empty: { title: "空から書く", hint: "カテゴリー・関連する体験・カバー写真は引き継ぎます。" },
    cancel: "やめる",
  } as const;
}

/** 作っているあいだの言葉。訳すは数十秒かかる。 */
export const counterpartProgressWords = {
  TRANSLATE: { main: "訳しています…", hint: "数十秒かかることがあります。この画面を閉じずにお待ちください。元の記事はそのまま残ります。" },
  EMPTY: { main: "下書きを作っています…", hint: "もう少しお待ちください。" },
  slow: "長い記事は、1分ほどかかります。",
  opening: "できました。開いています…",
} as const;

export type CounterpartFailureCode =
  | "translation_unavailable" | "translation_unusable" | "translation_too_long" | "translation_refused" | "media_storage_unavailable"
  | "already_paired" | "language_undeclared" | "slug_taken" | "conflict" | "invalid_input" | "unsaved" | "network" | "forbidden" | "unauthenticated" | "unknown";

export type CounterpartFailureWords = {
  readonly message: string;
  /** 同じものをもう一度押せる（何も作っていない）。 */
  readonly retry: boolean;
  /** 「空から書く」を勧める（訳せないとき）。 */
  readonly suggestEmpty: boolean;
  /** 画面を開き直すと、できている記事が見える。 */
  readonly reload: boolean;
};

const NOTHING_MADE = "何も作っていません。";

/** 失敗の理由を、言葉で。どれも「何が起きたか／何を作ったか／次に何をするか」の順。入力（この記事）は何も変えない。 */
export function counterpartFailureWords(code: CounterpartFailureCode): CounterpartFailureWords {
  switch (code) {
    case "translation_unavailable":
      return { message: `いま、訳す機能を使えません。${NOTHING_MADE}少し待ってからもう一度お試しください。空から書くこともできます。`, retry: true, suggestEmpty: true, reload: false };
    case "translation_unusable":
      return { message: `うまく訳せませんでした（元の書き方を保てませんでした）。${NOTHING_MADE}もう一度試すか、空から書いてください。`, retry: true, suggestEmpty: true, reload: false };
    case "translation_too_long":
      return { message: `記事が長くて、一度には訳せません。${NOTHING_MADE}空から書くか、記事を短くしてからお試しください。`, retry: false, suggestEmpty: true, reload: false };
    case "translation_refused":
      return { message: `この文章は訳せませんでした。${NOTHING_MADE}空から書いてください。`, retry: false, suggestEmpty: true, reload: false };
    case "media_storage_unavailable":
      return { message: `写真をコピーできませんでした。${NOTHING_MADE}少し待ってから、もう一度お試しください。`, retry: true, suggestEmpty: false, reload: false };
    case "already_paired":
      return { message: "この記事には、すでに対の記事があります。画面を開き直すと、行き来できます。", retry: false, suggestEmpty: false, reload: true };
    case "language_undeclared":
      return { message: `この記事の言語が決まっていません。${NOTHING_MADE}言語を選んで保存してから、もう一度お試しください。`, retry: false, suggestEmpty: false, reload: false };
    case "slug_taken":
      return { message: `記事のURLが使われていて、作れませんでした。${NOTHING_MADE}この記事のURLを変えてから、もう一度お試しください。`, retry: false, suggestEmpty: false, reload: false };
    case "conflict":
      return { message: `作れませんでした。${NOTHING_MADE}画面を開き直してから、もう一度お試しください。`, retry: false, suggestEmpty: false, reload: true };
    case "invalid_input":
      return { message: `この記事の内容では作れませんでした（使えない写真があるかもしれません）。${NOTHING_MADE}写真を確かめてから、もう一度お試しください。`, retry: false, suggestEmpty: true, reload: false };
    case "unsaved":
      return { message: `先に、この記事を保存できませんでした。入力はこの画面に残っています。${NOTHING_MADE}保存できてから、もう一度押してください。`, retry: true, suggestEmpty: false, reload: false };
    case "forbidden":
      return { message: `この記事の対を作る権限がありません。${NOTHING_MADE}`, retry: false, suggestEmpty: false, reload: false };
    case "unauthenticated":
      return { message: `ログインの有効期限が切れました。${NOTHING_MADE}ログインし直してから、もう一度お試しください。`, retry: false, suggestEmpty: false, reload: false };
    case "network":
      return { message: "通信できず、結果が分かりませんでした。作られている場合があります。もう一度押しても、記事が二つになることはありません。", retry: true, suggestEmpty: false, reload: false };
    default:
      return { message: `作れませんでした。${NOTHING_MADE}しばらくしてから、もう一度お試しください。`, retry: true, suggestEmpty: false, reload: false };
  }
}

const KNOWN: ReadonlySet<string> = new Set<CounterpartFailureCode>([
  "translation_unavailable", "translation_unusable", "translation_too_long", "translation_refused", "media_storage_unavailable",
  "already_paired", "language_undeclared", "slug_taken", "conflict", "invalid_input", "forbidden", "unauthenticated",
]);

/** サーバーの答えの語（`{ error }`）と状態から、失敗の種類へ。知らない語は、状態で決める。 */
export function counterpartFailureCode(status: number, error: unknown): CounterpartFailureCode {
  if (typeof error === "string" && KNOWN.has(error)) return error as CounterpartFailureCode;
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 0) return "network";
  return "unknown";
}

const STATUS_WORDS: Readonly<Record<WriteGuideStatus, string>> = { DRAFT: "下書き", PUBLISHED: "公開中", STOPPED: "停止中", OPS_STOPPED: "運営により停止" };

export type PairSwitchItem = {
  readonly language: WriteLanguage;
  readonly name: string;
  /** 小さく添える、その記事の状態。 */
  readonly status: string;
  readonly current: boolean;
  /** 行き先。いま開いている記事は無い。 */
  readonly href?: string;
};

/** 対の2つの記事の切替の項目：いつも「日本語｜English」の順。それぞれの書く画面へ。 */
export function pairSwitchItems(guide: Pick<WriteGuide, "id" | "content" | "status" | "pair">): readonly PairSwitchItem[] | null {
  const pair = guide.pair;
  if (pair === undefined) return null;
  const here = guideLanguage(guide);
  const items: PairSwitchItem[] = [
    { language: here, name: WRITE_LANGUAGE_NAMES[here], status: STATUS_WORDS[guide.status], current: true },
    { language: pair.otherLanguage, name: WRITE_LANGUAGE_NAMES[pair.otherLanguage], status: STATUS_WORDS[pair.otherStatus], current: false, href: `/write/${encodeURIComponent(pair.otherArticleId)}` },
  ];
  return items.sort((a, b) => (a.language === b.language ? 0 : a.language === "ja" ? -1 : 1));
}

/** 「11月27日」（日本時間）。読めなければ空。 */
function monthDay(utc: string): string {
  const date = new Date(utc);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo", month: "long", day: "numeric" });
}

/**
 * 訳した記事で、元がその後に直されていれば、1行（「日本語が変わりました（12月2日）」）と、元の記事への道。訳し直しは作らない（後の Issue）。
 * 訳していない記事・直されていない記事には、何も出さない。
 */
export function sourceChangedLine(guide: Pick<WriteGuide, "pair">): { readonly text: string; readonly href: string; readonly language: WriteLanguage } | null {
  const pair = guide.pair;
  if (pair === undefined || !pair.translatedFromOther || pair.sourceChangedAtUtc === undefined) return null;
  const when = monthDay(pair.sourceChangedAtUtc);
  const name = pair.otherLanguage === "ja" ? "日本語" : "英語";
  return { text: `${name}が変わりました${when ? `（${when}）` : ""}`, href: `/write/${encodeURIComponent(pair.otherArticleId)}`, language: pair.otherLanguage };
}

/** 一覧の小さな印：対の相手の言語（対が無ければ無い）。 */
export function pairMark(guide: Pick<WriteGuide, "pair">): { readonly language: WriteLanguage; readonly name: string } | null {
  return guide.pair === undefined ? null : { language: guide.pair.otherLanguage, name: WRITE_LANGUAGE_NAMES[guide.pair.otherLanguage] };
}
