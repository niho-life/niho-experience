import { lastMessage, languageNameJa, waitingSince } from "@/host/messages";
import type { HostThread } from "@/host/types";

/*
 * メッセージの一覧の言葉と絞り込み（#869）。2つの言葉を分けて使う：
 *  - 終了 … 予約が終わった会話（取消済み、または体験から30日を過ぎて、もう送れない）
 *  - 対応済み … 返信せずに閉じた会話（ホストが「対応済みにする」を押した）。新しいメッセージが届くと、サーバーが返信待ちに戻す。
 */

export type MessageFilter = "all" | "waiting" | "resolved" | "closed";

/** 返信せずに閉じた会話：最新の発言が旅行者で、もう返信を求めていない。ホストが返信した会話は含めない。 */
export function isResolved(thread: Pick<HostThread, "messages" | "needsReply">): boolean {
  return thread.needsReply === false && lastMessage(thread)?.from === "guest";
}

export function matchesFilter(thread: HostThread, filter: MessageFilter): boolean {
  if (filter === "all") return true;
  if (filter === "waiting") return Boolean(waitingSince(thread));
  if (filter === "resolved") return isResolved(thread);
  return Boolean(thread.booking?.closed);
}

/** 絞り込みの名前を文の中で使うときの言い方（「返信待ちの会話」）。 */
const FILTER_PHRASE: Record<Exclude<MessageFilter, "all">, string> = {
  waiting: "返信待ちの会話",
  resolved: "対応済みの会話",
  closed: "終了した会話",
};

/**
 * 該当する会話が1件も無いときの文。続きが残っている間は、無いと言い切らず「ここまでの会話には」と範囲を言う（長く待たせている人ほど後ろのページにいる）。
 */
export function emptyListCopy(filter: MessageFilter, hasMore: boolean): string {
  if (filter === "all") return "質問や連絡はまだありません";
  if (hasMore) return `ここまでの会話には、${FILTER_PHRASE[filter]}はありません`;
  return filter === "waiting" ? "返信を待っている人はいません" : `${FILTER_PHRASE[filter]}はありません`;
}

/** 絞り込んだ一覧の下に、続きがあることを言う文（見つかったあとも、さらに後ろがあるかもしれない）。 */
export function moreListCopy(filter: MessageFilter): string | null {
  return filter === "all" ? null : "読み込んだ会話の中だけを表示しています。";
}

export const RESOLVED_EXPLANATION = "返信せずに閉じた会話です。新しいメッセージが届くと、返信待ちに戻ります。";
export const RESOLVE_CONFIRM_BODY = "返信せずに、返信待ちから外します。あとから元に戻す操作はありませんが、新しいメッセージが届くと自動で返信待ちに戻ります。";

/**
 * 会話の相手の言語の名前。分からないときは null（出さない）。`guestLanguage` が無いのは英語（HostThread の決まり）。
 */
export function guestLanguageLabel(guestLanguage: HostThread["guestLanguage"]): string | null {
  const code = guestLanguage ?? "en";
  if (code === "ja") return "日本語";
  const name = languageNameJa(code);
  return name === "外国語" ? null : name;
}

/**
 * 予約の要約の「予約」の言葉（#869）。予約の画面の区分と同じ言葉で言い、会話の応答にある事実だけから決める：
 * 受け付けている予約は、日付でこれから／過去、受け付けを終えた予約（取消済み・体験から30日を過ぎた）は「終了」（絞り込みの「終了」と同じ）。
 * 応答に予約の状態（確定・承認待ち…）が無いので、それは書かない。
 */
export function bookingTimingLabel(booking: { date: string; closed?: boolean }, today: string): "これから" | "過去" | "終了" {
  if (booking.closed) return "終了";
  return booking.date < today ? "過去" : "これから";
}
