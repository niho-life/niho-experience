/**
 * 未保存のまま画面を離れるかどうかの判定（旧 HostSidebar の `captureNavigation`、#845 でヘッダーへ移した）。
 * 確認を出すのは、この画面をこのタブで離れる操作だけ：同じオリジンの内部リンクの通常のクリックと、ログアウトなどの送信ボタン。
 * 別タブ（`target="_blank"`）・ダウンロード・修飾キー付き・外部（`//`）のリンクは、この画面に残るので確認しない。
 */
export interface WriteClickLike {
  readonly target: EventTarget | null;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}

interface ClosestLike {
  closest(selector: string): unknown;
}

const hasClosest = (value: unknown): value is ClosestLike => typeof (value as ClosestLike | null)?.closest === "function";

export function leavesThisTab(event: WriteClickLike): boolean {
  const target = event.target;
  if (!hasClosest(target)) return false;
  const anchor = target.closest("a[href]") as HTMLAnchorElement | null;
  if (anchor) {
    const href = anchor.getAttribute("href") ?? "";
    return anchor.target !== "_blank"
      && !anchor.hasAttribute("download")
      && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
      && href.startsWith("/") && !href.startsWith("//");
  }
  return target.closest("button[type='submit']") !== null;
}
