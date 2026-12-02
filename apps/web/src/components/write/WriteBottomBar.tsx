"use client";

import { useEffect, type Ref } from "react";
import { WritePrimaryButton, type WritePrimary } from "./WriteTopBar";

/** 画面の下端から、画面に重なっているキーボードの高さ（px）。`visualViewport` が無ければ 0。 */
function keyboardInset(): number {
  const viewport = window.visualViewport;
  if (!viewport) return 0;
  return Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
}

/**
 * スマホの下の1行（#925）：左に道具（＋・写真・太字・箇条書き・戻す。本文の編集器が `toolsRef` の場所へ描く）、右に主ボタン1つ。
 * キーボードが出ているあいだも見えるよう、キーボードの上に持ち上げる（`visualViewport`。高さは `--write-kb` で、下の1行と、その上に出る小窓が使う）。
 * 広い画面では出さない（上の行に主ボタンがある）。プレビューは上の「…」にある。
 */
export function WriteBottomBar({ primary, primaryRef, toolsRef, inert }: {
  readonly primary: WritePrimary;
  readonly primaryRef: Ref<HTMLButtonElement>;
  /** 本文の編集器が、道具を描く場所。 */
  readonly toolsRef?: Ref<HTMLDivElement>;
  readonly inert?: boolean;
}) {
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    const move = () => { root.style.setProperty("--write-kb", `${keyboardInset()}px`); };
    move();
    viewport?.addEventListener("resize", move);
    viewport?.addEventListener("scroll", move);
    return () => { viewport?.removeEventListener("resize", move); viewport?.removeEventListener("scroll", move); root.style.removeProperty("--write-kb"); };
  }, []);
  return (
    <nav className="write-bottom-bar" aria-label="記事の操作" inert={inert}>
      <div className="write-bottom-tools"><div ref={toolsRef} className="write-bottom-tools-host" /></div>
      <WritePrimaryButton primary={primary} buttonRef={primaryRef} compact />
    </nav>
  );
}
