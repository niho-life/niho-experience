/**
 * 画面に出してよい「失敗の文」を選ぶ (#864)。
 *
 * 通信の失敗（`TypeError: Failed to fetch`、Safari の `Load failed`、`AbortError`、`TimeoutError`）や、
 * 自分たちが書いていない英語の例外の文は、そのまま見せない。見せてよいのは、画面のコードが
 * `throw new Error("ログインの有効期限が切れました。")` のように自分で投げた、日本語の文だけ。
 *
 * ```ts
 * try { await load(); }
 * catch (reason) { setError(hostErrorText(reason, "メンバーを読み込めませんでした。")); }
 * ```
 */

/** ひらがな・カタカナ・漢字・全角の記号のどれか。日本語の文かどうかの目安。 */
const JAPANESE = /[぀-ヿ㐀-鿿＀-￯]/;

/**
 * `reason` が自分たちの投げた日本語の `Error`（`name === "Error"` で、文に日本語がある）ならその文を、
 * それ以外（通信の失敗・英語の例外・`Error` でないもの・空の文）は `fallback` を返す。
 * `fallback` は、画面で何が起きたかと次にすることを書いた日本語の1文にする。
 */
export function hostErrorText(reason: unknown, fallback: string): string {
  if (!(reason instanceof Error) || reason.name !== "Error") return fallback;
  const message = reason.message.trim();
  return message && JAPANESE.test(message) ? message : fallback;
}
