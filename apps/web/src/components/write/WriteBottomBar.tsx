"use client";

import { useEffect, useRef, type MouseEventHandler, type ReactNode, type Ref } from "react";
import { WritePrimaryButton, type WritePrimary } from "./WriteTopBar";

/** 画面の下端から、画面に重なっているキーボードの高さ（px）。`visualViewport` が無ければ 0。 */
function keyboardInset(): number {
  const viewport = window.visualViewport;
  if (!viewport) return 0;
  return Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
}

/**
 * スマホの下の1行（#925）。左に道具（＋・写真・太字・箇条書き・戻す：本文の編集器から渡す）、右に主ボタン1つ。
 * キーボードが出ているあいだも見えるよう、キーボードの上に持ち上げる（`visualViewport`）。広い画面では出さない（上の行に主ボタンがある）。
 */
export function WriteBottomBar({ primary, primaryRef, children, onPreview, previewDisabled, inert }: {
  readonly primary: WritePrimary;
  readonly primaryRef: Ref<HTMLButtonElement>;
  /** 道具のボタン。無ければ、プレビューだけ。 */
  readonly children?: ReactNode;
  readonly onPreview: MouseEventHandler<HTMLButtonElement>;
  readonly previewDisabled: boolean;
  readonly inert?: boolean;
}) {
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const move = () => { bar.current?.style.setProperty("--write-kb", `${keyboardInset()}px`); };
    move();
    viewport.addEventListener("resize", move);
    viewport.addEventListener("scroll", move);
    return () => { viewport.removeEventListener("resize", move); viewport.removeEventListener("scroll", move); };
  }, []);
  return (
    <nav ref={bar} className="write-bottom-bar" aria-label="記事の操作" inert={inert}>
      <div className="write-bottom-tools">
        {children}
        <button type="button" className="write-bottom-preview" disabled={previewDisabled} onClick={onPreview}>プレビュー</button>
      </div>
      <WritePrimaryButton primary={primary} buttonRef={primaryRef} />
    </nav>
  );
}
