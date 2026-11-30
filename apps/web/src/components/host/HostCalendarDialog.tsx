import { useEffect, useId, useRef, type ReactNode } from "react";
import { HostIcon } from "./HostIcon";
import styles from "./host-calendar.module.css";

export const CALENDAR_FIELD = "min-h-11 min-w-0 w-full rounded-xl border border-line-strong bg-canvas px-3 text-meta ";
export const CALENDAR_ICON_BUTTON = "relative grid size-11 shrink-0 place-items-center rounded-full hover:bg-sand disabled:opacity-50";

export function HostCalendarDialog({ title, children, onClose, closeDisabled, onBack, backDisabled, anchor, initialFocusRef, positionBesideAnchor = true, hideTitle, layout = "sheet" }: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  closeDisabled?: boolean;
  onBack?: () => void;
  backDisabled?: boolean;
  anchor?: HTMLElement;
  initialFocusRef?: { readonly current: HTMLElement | null };
  positionBesideAnchor?: boolean;
  hideTitle?: boolean;
  layout?: "sheet" | "popover";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!initialFocusRef && ref.current?.open) titleRef.current?.focus({ preventScroll: true });
  }, [initialFocusRef, title]);
  useEffect(() => {
    const dialog = ref.current;
    const origin = anchor ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    if (!dialog) return;

    const viewport = window.visualViewport;
    const updatePosition = () => {
      const height = viewport?.height ?? window.innerHeight;
      dialog.style.setProperty("--calendar-dialog-height", `${Math.floor(height)}px`);
      dialog.style.setProperty("--calendar-dialog-bottom", `${Math.max(0, window.innerHeight - height - (viewport?.offsetTop ?? 0))}px`);
      if (!anchor || !positionBesideAnchor) return;

      const rect = anchor.getBoundingClientRect();
      const width = layout === "popover" ? 344 : 400;
      const side = rect.right + width + 24 <= window.innerWidth ? rect.right + 12 : rect.left - width - 12;
      const left = layout === "popover" ? rect.left : side;
      dialog.style.setProperty("--calendar-dialog-left", `${Math.max(12, Math.min(left, window.innerWidth - width - 12))}px`);
      const top = layout === "popover" ? rect.bottom + 4 : rect.top;
      dialog.style.setProperty("--calendar-dialog-top", `${Math.max(12, Math.min(top, window.innerHeight - dialog.offsetHeight - 12))}px`);
    };

    let current = true;
    queueMicrotask(() => {
      if (!current || !dialog.isConnected || dialog.open) return;
      dialog.showModal();
      updatePosition();
      (initialFocusRef?.current ?? titleRef.current)?.focus({ preventScroll: true });
    });
    const observer = new ResizeObserver(updatePosition);
    observer.observe(dialog);
    viewport?.addEventListener("resize", updatePosition);
    viewport?.addEventListener("scroll", updatePosition);
    window.addEventListener("resize", updatePosition);
    return () => {
      current = false;
      observer.disconnect();
      viewport?.removeEventListener("resize", updatePosition);
      viewport?.removeEventListener("scroll", updatePosition);
      window.removeEventListener("resize", updatePosition);
      if (dialog.open) dialog.close();
      if (origin?.isConnected) origin.focus({ preventScroll: true });
    };
  }, [anchor, initialFocusRef, layout, positionBesideAnchor]);

  return <dialog ref={ref} aria-labelledby={titleId} data-layout={layout} data-anchored={Boolean(anchor && positionBesideAnchor)} className={styles.dialog}
    onCancel={(event) => { event.preventDefault(); if (!closeDisabled) onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget && !closeDisabled) onClose(); }}>
    <div className="flex max-h-[inherit] min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-4 pb-1 pt-2">
        {onBack ? <button type="button" onClick={onBack} disabled={backDisabled} aria-label="詳細へ戻る" className={CALENDAR_ICON_BUTTON}><HostIcon name="chevronLeft" /></button> : null}
        <h2 id={titleId} ref={titleRef} tabIndex={-1} className={["text-section", (hideTitle ? "sr-only" : "min-w-0 flex-1 font-sans    [overflow-wrap:anywhere] focus-visible:outline-none")].filter(Boolean).join(" ")}>{title}</h2>
        {hideTitle ? <span className="flex-1" /> : null}
        <button type="button" disabled={closeDisabled} onClick={onClose} aria-label="閉じる" className={CALENDAR_ICON_BUTTON}><HostIcon name="close" /></button>
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">{children}</div>
    </div>
  </dialog>;
}
