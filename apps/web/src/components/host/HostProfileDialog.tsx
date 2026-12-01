"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { hostActionClass } from "./host-ui";
import { HostIcon } from "./HostIcon";

/*
 * ホストのプロフィール (#835) の 1 項目ダイアログ。PC は中央 568px、スマホは下から出るシート。
 * ×（題の右）・Esc・背景で閉じる（保存中は閉じない）。閉じたら開いたボタンへフォーカスを戻す。下に「保存」などの 1 つの操作。
 * 書きかけがあるとき（`dirty`）は、閉じる前に確かめる：背景のタップ・Esc・×で書いた内容が黙って消えない（#868）。
 * 「保存」は、ほかの画面と同じ葉色の1つのボタン。
 */
export const PROFILE_BUTTON = hostActionClass("primary", { extra: "disabled:opacity-50 max-sm:w-full" });

export function HostProfileDialog({ title, busy = false, dirty = false, onClose, footer, children }: {
  title: string;
  busy?: boolean;
  /** Something was typed or chosen and not saved: closing asks first. */
  dirty?: boolean;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const busyRef = useRef(busy);
  const dirtyRef = useRef(dirty);
  useEffect(() => { busyRef.current = busy; dirtyRef.current = dirty; });
  const [asking, setAsking] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let cancelled = false;
    // A queued open avoids the StrictMode mount/unmount pass racing showModal/close.
    queueMicrotask(() => {
      if (!cancelled && element?.isConnected && !element.open) element.showModal();
    });
    return () => {
      cancelled = true;
      if (previousFocus?.isConnected && (document.activeElement === document.body || element?.contains(document.activeElement))) previousFocus.focus();
    };
  }, []);
  useEffect(() => { if (asking) keep.current?.focus(); }, [asking]);
  const focusKeep = () => requestAnimationFrame(() => { if (dialog.current?.open) keep.current?.focus(); });
  const close = () => {
    if (busyRef.current) return;
    if (dirtyRef.current) { setAsking(true); focusKeep(); return; }
    onClose();
  };
  // A press that starts inside (selecting text) and ends on the backdrop is not a click on the backdrop.
  const pressedBackdrop = useRef(false);
  return <dialog ref={dialog} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); close(); }}
    // A browser may close it natively on a second Esc without asking. While a request runs it comes back.
    onClose={() => {
      // The dialog is back while a request runs, and while something typed has not been answered for.
      if (busyRef.current || dirtyRef.current) {
        if (dialog.current && !dialog.current.open) dialog.current.showModal();
        if (!busyRef.current) {
          setAsking(true);
          // A second native Escape closes and reopens the dialog while `asking` is already true, so its effect will not run again.
          focusKeep();
        }
      } else onClose();
    }}
    onPointerDown={(event) => { pressedBackdrop.current = event.target === dialog.current; }}
    onClick={(event) => { if (event.target === dialog.current && pressedBackdrop.current) close(); }}
    className="m-auto flex max-h-[calc(100dvh-4rem)] w-[568px] max-w-[calc(100%-2rem)] flex-col overflow-hidden rounded-[28px] border-0 bg-canvas p-0 text-ink shadow-[0_20px_60px_rgb(0_0_0/0.28)] backdrop:bg-ink/45 max-sm:mb-0 max-sm:max-h-[92dvh] max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none">
    <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-6">
      <div className="flex items-start justify-between gap-3">
        <h2 id={titleId} className="text-section">{title}</h2>
        <button type="button" aria-label="閉じる" disabled={busy} onClick={close} className="-mt-1.5 -mr-2 grid size-10 shrink-0 place-items-center rounded-full text-muted hover:bg-sand hover:text-ink disabled:opacity-50">
          <HostIcon name="close" outline className="size-4" />
        </button>
      </div>
      {children}
    </div>
    {asking ? <div role="group" aria-label="書きかけの内容" className="shrink-0 border-t border-line px-6 py-4">
      <p className="text-body">書きかけの内容があります。閉じると消えます。</p>
      <div className="mt-3 flex flex-wrap justify-end gap-3">
        <button ref={keep} type="button" onClick={() => setAsking(false)} className={hostActionClass("outline", { small: true })}>編集を続ける</button>
        <button type="button" onClick={() => { dirtyRef.current = false; onClose(); }} className={hostActionClass("link", { small: true, extra: "text-danger" })}>捨てて閉じる</button>
      </div>
    </div> : footer ? <div className="flex shrink-0 justify-end border-t border-line px-6 py-4">{footer}</div> : null}
  </dialog>;
}
