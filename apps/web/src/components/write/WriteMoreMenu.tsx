"use client";

import { useDetailsMenu } from "@/components/host/HostNav";

export type WriteMenuItems = {
  /** プレビュー：スマホでは上の行に置き場が無いので、ここから開く。 */
  readonly preview?: { readonly disabled: boolean; readonly onPress: () => void };
  /** 公開ページの URL をコピー（公開中のとき）。 */
  readonly copyUrl?: { readonly onPress: () => void };
  /** 見せる範囲（公開中のとき）。今の値を添える。押すと、公開の確認で範囲を選ぶ。 */
  readonly visibility?: { readonly value: string; readonly disabled: boolean; readonly onPress: () => void };
  /** 公開を停止（公開中のとき）。 */
  readonly stop?: { readonly disabled: boolean; readonly onPress: () => void };
};

/**
 * 記事の「…」（#922、#925）。ホストの画面のメニューと同じ `useDetailsMenu` で、ほかの所を押す・Esc・ほかのメニューを開く、のどれでも閉じる。
 * 項目を押したら閉じて、フォーカスを「…」へ戻してから次の操作へ進む。PC でプレビューの出る場所は上の行にあるので、そのぶんは出さない
 * （`data-desktop-empty`：PC で出す項目が無いときは、PC では「…」ごと出さない）。
 * 公開中のときだけ項目が増える要素なので、フックは描かれた時に付く部品（ここ）に置く。
 */
export function WriteMoreMenu({ items }: { items: WriteMenuItems }) {
  const { menu, close } = useDetailsMenu();
  const { preview, copyUrl, visibility, stop } = items;
  const press = (action: () => void) => { close(); menu.current?.querySelector("summary")?.focus(); action(); };
  const desktopItems = Boolean(copyUrl || visibility || stop);
  if (!desktopItems && !preview) return null;
  return (
    <details ref={menu} className="write-more-menu" data-desktop-empty={desktopItems ? undefined : "true"}>
      <summary aria-label="記事のその他の操作">…</summary>
      <div>
        {preview ? <button type="button" data-mobile-only="true" disabled={preview.disabled} onClick={() => press(preview.onPress)}>プレビュー</button> : null}
        {copyUrl ? <button type="button" onClick={() => press(copyUrl.onPress)}>公開ページの URL をコピー</button> : null}
        {visibility ? <button type="button" disabled={visibility.disabled} onClick={() => press(visibility.onPress)}><span>見せる範囲</span><small>{visibility.value}</small></button> : null}
        {stop ? <button type="button" data-danger="true" disabled={stop.disabled} onClick={() => press(stop.onPress)}>公開を停止</button> : null}
      </div>
    </details>
  );
}
