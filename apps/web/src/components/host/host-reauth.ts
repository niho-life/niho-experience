/*
 * 売り方を選ぶ・切り替えるときの再ログイン（#891）。ログインが古いと、サーバーは「もう一度ログインして」（REAUTH_REQUIRED と行き先）を返す。
 * 同意は、そのときには記録されていない。だから、移る前に理由を1行言い、戻ってきたその画面で「まだ同意は記録されていません。もう一度押してください」と言う。
 * 行き先は、このサイトの中のパスだけ（`//` で始まる外のサイトや、`\` を含むものは断る）。
 */

export const REAUTH_BEFORE = "安全のため、もう一度ログインが必要です。まだ同意は記録されていません。ログインのあと、もう一度押してください。";
export const REAUTH_AFTER = "ログインし直しました。まだ同意は記録されていません。もう一度押してください。";

/** このサイトの中のパス（`/` で始まり、`//` でも `\` でもなく、制御文字・空白を含まない）だけを通す。 */
export function localReauthHref(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  if (/[\u0000- \u007f]/.test(value)) return null;
  try {
    const url = new URL(value, "https://reauth.invalid");
    return url.origin === "https://reauth.invalid" ? value : null;
  } catch { return null; }
}

/** 戻ってきたときに言うための印。体験ごとに、1回だけ。 */
export const reauthKey = (productId: string) => `host-sales-reauth:${productId}`;

/** sessionStorage 自体を取得できない環境でも、再ログインの案内は続けられる。 */
export function reauthSessionStorage(): Pick<Storage, "getItem" | "removeItem" | "setItem"> | null {
  try { return typeof window === "undefined" ? null : window.sessionStorage; }
  catch { return null; }
}

/** 移る前に印を置く。ストレージが使えなくても、移ること自体は止めない。 */
export function markReauth(storage: Pick<Storage, "setItem"> | null, productId: string): void {
  try { storage?.setItem(reauthKey(productId), "1"); } catch { /* 印が置けなくても、ログインには進める。 */ }
}

/** 戻ってきたとき：印があれば、消して true。 */
export function takeReauthMark(storage: Pick<Storage, "getItem" | "removeItem"> | null, productId: string): boolean {
  try {
    if (storage?.getItem(reauthKey(productId)) !== "1") return false;
    storage.removeItem(reauthKey(productId));
    return true;
  } catch { return false; }
}
