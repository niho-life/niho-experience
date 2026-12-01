"use client";

import { useCallback, useEffect, useEffectEvent, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { HostCalendarDialog } from "./HostCalendarDialog";
import { HostIcon } from "./HostIcon";

const WIDE = "(min-width: 1024px)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** From `lg` (1024px) the panel is a column; below it, the bottom sheet. `null` until the browser says which (the server and hydration). */
function useWide(): boolean | null {
  return useSyncExternalStore<boolean | null>(subscribe, () => window.matchMedia(WIDE).matches, () => null);
}

/**
 * The detail beside a list (#837). From `lg` a right column that sticks under the header (`top: var(--host-top)`) and scrolls by itself;
 * below, the same bottom sheet as HostCalendarDialog. While `blocked` is set (saving, or the result unknown) it does not close and says why.
 * Closing returns focus to the element that opened it.
 *
 * The children live in one element of their own (a portal) that moves between the column and the sheet, so turning a tablet keeps what they
 * hold: a running 通訳 room, a half-written form, the scroll of an inner list.
 *
 * `persistent`: the column is part of the page (カレンダー's day): from `lg` it shows whatever `open` says, has no close button and never takes
 * focus. Below `lg` it is the sheet, and `open` / `onClose` drive only that.
 */
export function HostSidePanel({ title, open, onClose, blocked, persistent = false, children }: { title: ReactNode; open: boolean; onClose: () => void; blocked?: string; persistent?: boolean; children: ReactNode }) {
  const wide = useWide();
  const titleId = useId();
  const opener = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const column = useRef<HTMLElement>(null);
  const [home] = useState(() => typeof document === "undefined" ? null : document.createElement("div"));
  const attach = useCallback((slot: HTMLDivElement | null) => { if (slot && home && home.parentNode !== slot) slot.appendChild(home); }, [home]);
  const tryClose = useEffectEvent(() => { if (!blocked) onClose(); });
  useEffect(() => {
    if (!open || !wide || persistent) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    heading.current?.focus({ preventScroll: true });
    return () => {
      const target = opener.current;
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
  }, [open, wide, persistent]);
  // The children are a portal, so their key presses reach the column in the page but not in React's tree: listen on the element itself.
  useEffect(() => {
    const element = column.current;
    if (!open || !wide || persistent || !element) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.stopPropagation();
      tryClose();
    };
    element.addEventListener("keydown", onKeyDown);
    return () => element.removeEventListener("keydown", onKeyDown);
  }, [open, wide, persistent]);
  // Before the browser answers: the column of a persistent panel keeps its place (hidden below lg); anything else waits.
  if (wide === null ? !persistent : !open && !(wide && persistent)) return null;
  const notice = blocked ? <p role="status" className="text-meta mb-4 rounded-xl bg-warn-pale px-4 py-3 text-warn">{blocked}</p> : null;
  const slot = <div ref={attach} data-host-side-panel-slot className="[&>div]:contents" />;
  const frame = wide === false
    ? <HostCalendarDialog title={typeof title === "string" ? title : "詳細"} closeDisabled={Boolean(blocked)} onClose={onClose}>{notice}{slot}</HostCalendarDialog>
    : (
      <aside
        ref={column}
        aria-labelledby={titleId}
        data-host-side-panel
        className="sticky top-[var(--host-top,0px)] h-[calc(100dvh-var(--host-top,0px))] min-w-0 overflow-y-auto overscroll-contain border-l border-line bg-canvas px-8 py-10 max-lg:hidden"
      >
        <div className="mb-6 flex items-start gap-3">
          <h2 id={titleId} ref={heading} tabIndex={-1} className="text-section min-w-0 flex-1 font-sans focus-visible:outline-none [overflow-wrap:anywhere]">{title}</h2>
          {persistent ? null : <button type="button" onClick={() => { if (!blocked) onClose(); }} disabled={Boolean(blocked)} aria-label="閉じる" className="relative grid size-11 shrink-0 place-items-center rounded-full hover:bg-sand disabled:opacity-50"><HostIcon name="close" /></button>}
        </div>
        {notice}
        {slot}
      </aside>
    );
  return <>{frame}{wide !== null && home ? createPortal(children, home) : null}</>;
}
