"use client";

import { useDetailsMenu } from "@/components/host/HostNav";

/**
 * 記事の「…」（公開中の記事のその他の操作、#922）。ホストの画面のメニューと同じ `useDetailsMenu` で、ほかの所を押す・Esc・
 * ほかのメニューを開く、のどれでも閉じる。項目を押したら閉じて、フォーカスを「…」へ戻してから次の操作へ進む。
 * 公開中のときだけ描かれる要素なので、フックもここ（描かれた時に付く所）に置く。
 */
export function WriteMoreMenu({ disabled, onStop }: { disabled: boolean; onStop: () => void }) {
  const { menu, close } = useDetailsMenu();
  return (
    <details ref={menu} className="write-more-menu">
      <summary aria-label="記事のその他の操作">…</summary>
      <div>
        <button type="button" disabled={disabled} onClick={() => { close(); menu.current?.querySelector("summary")?.focus(); onStop(); }}>公開を停止</button>
      </div>
    </details>
  );
}
