import type { ReactNode } from "react";
import { HostLoginLink } from "./HostAppWindow";
import { HostNotice, type HostNoticeTone } from "./HostNotice";
import { HostSignInAgainLink } from "./HostSignInAgainLink";
import { hostActionClass } from "./host-ui";

/** 権限（ログイン）が切れたときの、文を省いたときの既定の文。 */
export const HOST_RELOAD_SIGNED_OUT_TEXT = "ログインの有効期限が切れました。";

export interface HostReloadActionProps {
  /** 画面の中で読み直す（クライアントの部品）: 押すとこの関数を呼ぶボタンになる。 */
  onReload?: () => void;
  /** ページを読み直す（サーバーのページ）: 同じ URL へのリンクになる。`withQuery(PATH, { providerId, month })` など。 */
  href?: string;
  /** 読み直している間。ボタンは押せず、文字は「読み直しています…」になる。`onReload` のときだけ。 */
  busy?: boolean;
  /** ログインが切れた（401）。「読み直す」の代わりに「ログインし直す」を出す。`onReload` と `href` は使わない。 */
  signedOut?: boolean;
  /**
   * 「ログインし直す」の行き先を決めたいとき。省くと、この画面がログイン後に戻ってよい画面（設定 › ログイン情報・受取口座など、
   * `hostReturnPathOrNull` の許可）ならログイン後にこの画面へ戻り、それ以外は `/host/auth/login`（ログイン後はホーム）。
   */
  loginHref?: string;
  /** 空の画面（`HostEmptyState` の `action`）に置くときは true。帯の中では false（既定）のまま。 */
  primary?: boolean;
}

/**
 * 読み直しの操作だけ（#864）。`signedOut` なら「ログインし直す」、`href` ならリンク、`onReload` ならボタン。
 * どれも無ければ何も出さない（読み直しても変わらない失敗に、押せるものを置かない）。
 *
 * 空の画面に置く: `<HostEmptyState title="レビューを読み込めませんでした" action={<HostReloadAction href={url} primary />} />`
 */
export function HostReloadAction({ onReload, href, busy = false, signedOut = false, loginHref, primary = false }: HostReloadActionProps) {
  const className = hostActionClass(primary ? "primary" : "outline", { small: !primary, extra: busy ? "disabled:cursor-wait disabled:opacity-60" : "" });
  if (signedOut) return loginHref ? <HostLoginLink href={loginHref} className={className}>ログインし直す</HostLoginLink> : <HostSignInAgainLink className={className}>ログインし直す</HostSignInAgainLink>;
  if (href) return <a href={href} className={className}>読み直す</a>;
  if (onReload) return <button type="button" onClick={onReload} disabled={busy} className={className}>{busy ? "読み直しています…" : "読み直す"}</button>;
  return null;
}

/**
 * 読み込みに失敗したときの帯: 何が起きたかの文と、「読み直す」（ログインが切れたときは「ログインし直す」）(#864)。
 * 文は日本語で書く。通信の失敗の英語を出さないよう、例外の文は `hostErrorText(reason, fallback)` を通す。
 *
 * ```tsx
 * // サーバーのページ: 同じ URL を開き直す
 * <HostReload href={withQuery(HOST_SALES_PATH, { providerId, month })}>売上を読み込めませんでした。</HostReload>
 * // クライアントの部品: 画面の中で読み直す
 * <HostReload onReload={() => void load()} busy={loading} signedOut={status === 401}>{hostErrorText(reason, "メンバーを読み込めませんでした。")}</HostReload>
 * ```
 *
 * `tone` は、失敗でこの画面の中身が出せないなら `stop`（既定。すぐ読み上げる）、ほかの部分は使えるなら `warn`。
 */
export function HostReload({ children, tone = "stop", ...action }: HostReloadActionProps & { children?: ReactNode; tone?: Exclude<HostNoticeTone, "quiet"> }) {
  // The action sits inside the band's text (not in HostNotice's `action` slot): on a phone the button then wraps under the sentence
  // instead of squeezing the sentence into a few characters per line.
  return (
    <HostNotice tone={tone}>
      <span className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <span className="min-w-[14rem] flex-1">{children ?? (action.signedOut ? HOST_RELOAD_SIGNED_OUT_TEXT : null)}</span>
        <HostReloadAction {...action} />
      </span>
    </HostNotice>
  );
}
