"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { HostIcon } from "./HostIcon";

/*
 * ホストのプロフィール (#835) の 1 項目ダイアログ。PC は中央 568px、スマホは下から出るシート。
 * ×・Esc・背景で閉じる（保存中は閉じない）。閉じたら開いたボタンへフォーカスを戻す。下に「保存」などの 1 つの操作。
 */
export const PROFILE_BUTTON = "inline-flex min-h-12 items-center justify-center rounded-xl bg-ink px-6 text-action text-white hover:bg-black disabled:bg-line disabled:text-muted max-sm:w-full";

export function HostProfileDialog({ title, busy = false, onClose, footer, children }: {
  title: string;
  busy?: boolean;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const busyRef = useRef(busy);
  useEffect(() => { busyRef.current = busy; });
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
  const close = () => { if (!busyRef.current) onClose(); };
  // A press that starts inside (selecting text) and ends on the backdrop is not a click on the backdrop.
  const pressedBackdrop = useRef(false);
  return <dialog ref={dialog} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); close(); }}
    // A browser may close it natively on a second Esc without asking. While a request runs it comes back.
    onClose={() => { if (busyRef.current) dialog.current?.showModal(); else onClose(); }}
    onPointerDown={(event) => { pressedBackdrop.current = event.target === dialog.current; }}
    onClick={(event) => { if (event.target === dialog.current && pressedBackdrop.current) close(); }}
    className="m-auto flex max-h-[calc(100dvh-4rem)] w-[568px] max-w-[calc(100%-2rem)] flex-col overflow-hidden rounded-[28px] border-0 bg-canvas p-0 text-ink shadow-[0_20px_60px_rgb(0_0_0/0.28)] backdrop:bg-ink/45 max-sm:mb-0 max-sm:max-h-[92dvh] max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none">
    <button type="button" aria-label="閉じる" disabled={busy} onClick={close} className="m-4 mb-0 grid size-9 shrink-0 place-items-center rounded-full hover:bg-sand disabled:opacity-50">
      <HostIcon name="close" className="size-4" />
    </button>
    <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-2 pb-6">
      <h2 id={titleId} className="text-section">{title}</h2>
      {children}
    </div>
    {footer ? <div className="flex shrink-0 justify-end border-t border-line px-6 py-4">{footer}</div> : null}
  </dialog>;
}
