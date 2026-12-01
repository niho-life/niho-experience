"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { parseEditorItem, type EditorItem } from "./publication-editor-items";

const EDIT_HISTORY_KEY = "nihoExperienceEditorHistory";

function relativeUrl(url: URL) {
  return `${url.pathname}${url.search}${url.hash}`;
}
function editUrl(item: EditorItem | null) {
  const url = new URL(window.location.href);
  if (item) url.searchParams.set("edit", item);
  else url.searchParams.delete("edit");
  return relativeUrl(url);
}

/**
 * `implicitItem` (#841): the item a wide screen shows while none is chosen (the first needed item, else 写真). It is not in the address and
 * not in the history, but it is the item being edited all the same: leaving it with unsaved input asks first, and 「やめる」 drops it.
 * `item` stays the chosen one (the address's `?edit=`); `shown` is what is on the screen.
 * A question about unsaved input remembers the item it is about (`pending.from`): what 「変更を捨てる」 drops is that item, whatever the
 * screen has become meanwhile. `onChosen` is told of every item that is really moved to (after the question, if there was one).
 */
export function useExperienceEditorNavigation({ enabled, locked, hasDraft, itemDirty, discardItem, leave, implicitItem = null, onChosen }: {
  enabled: boolean;
  locked: boolean;
  hasDraft: boolean;
  itemDirty: (item: EditorItem) => boolean;
  discardItem: (item: EditorItem) => void;
  leave: () => void;
  implicitItem?: EditorItem | null;
  onChosen?: (item: EditorItem) => void;
}) {
  const [item, setItem] = useState<EditorItem | null>(null);
  const [pending, setPending] = useState<{ next: EditorItem | null; from: EditorItem | null } | null>(null);
  const shown = item ?? implicitItem;
  const current = useRef({ item, implicitItem, locked, hasDraft, itemDirty, discardItem, leave, onChosen });
  const historyIndex = useRef(0);
  const reverting = useRef(false);
  useEffect(() => {
    current.current = { item, implicitItem, locked, hasDraft, itemDirty, discardItem, leave, onChosen };
  }, [item, implicitItem, locked, hasDraft, itemDirty, discardItem, leave, onChosen]);
  useEffect(() => {
    if (!enabled) return;
    const initialUrl = new URL(window.location.href);
    const initialItem = parseEditorItem(initialUrl.searchParams.get("edit"));
    const remembered = Number(window.history.state?.[EDIT_HISTORY_KEY]) || 0;
    historyIndex.current = remembered;
    // Directly opening an item still gives mobile Back a list to return to.
    if (initialItem && !remembered) {
      window.history.replaceState({ [EDIT_HISTORY_KEY]: 0 }, "", editUrl(null));
      window.history.pushState({ [EDIT_HISTORY_KEY]: 1 }, "", editUrl(initialItem));
      historyIndex.current = 1;
    }
    const update = (next: EditorItem | null) => {
      current.current.item = next;
      setItem(next);
      if (next) current.current.onChosen?.(next);
    };
    queueMicrotask(() => update(initialItem));
    const onPop = (event: PopStateEvent) => {
      if (reverting.current) { reverting.current = false; return; }
      const url = new URL(window.location.href);
      const samePage = url.pathname === initialUrl.pathname && url.searchParams.get("providerId") === initialUrl.searchParams.get("providerId");
      const nextItem = samePage ? parseEditorItem(url.searchParams.get("edit")) : null;
      const nextIndex = Number(event.state?.[EDIT_HISTORY_KEY]) || 0;
      const { item: chosen, implicitItem: implicit, locked: busy, hasDraft: dirty, itemDirty: changed, discardItem: discard, leave: leaving } = current.current;
      const old = chosen ?? implicit;
      const wouldLoseDraft = samePage ? !!old && old !== (nextItem ?? implicit) && changed(old) : dirty;
      if (busy || (wouldLoseDraft && !window.confirm("保存していない変更を捨てますか？"))) {
        event.stopImmediatePropagation();
        const delta = historyIndex.current - nextIndex;
        if (samePage && delta !== 0) {
          reverting.current = true;
          window.history.go(delta);
        } else {
          window.history.pushState({ [EDIT_HISTORY_KEY]: historyIndex.current }, "", relativeUrl(initialUrlWithItem(initialUrl, chosen)));
        }
        return;
      }
      if (wouldLoseDraft) {
        if (samePage && old) discard(old);
        else leaving();
      }
      historyIndex.current = nextIndex;
      update(nextItem);
    };
    const onLink = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(anchor instanceof HTMLAnchorElement) || anchor.hasAttribute("download") || (anchor.target && anchor.target !== "_self")) return;
      const url = new URL(anchor.href);
      if (url.origin === window.location.origin && url.pathname === window.location.pathname && url.search === window.location.search) return;
      const { locked: busy, hasDraft: dirty, leave: leaving } = current.current;
      if (busy || (dirty && !window.confirm("保存していない変更を捨てますか？"))) {
        event.preventDefault();
        return;
      }
      if (dirty) leaving();
    };
    window.addEventListener("popstate", onPop, true);
    document.addEventListener("click", onLink, true);
    return () => {
      window.removeEventListener("popstate", onPop, true);
      document.removeEventListener("click", onLink, true);
    };
  }, [enabled]);

  function navigate(next: EditorItem | null) {
    if (next === current.current.item) return;
    const mobile = !window.matchMedia("(min-width: 1024px)").matches;
    if (mobile && next === null && historyIndex.current === 1) {
      current.current.item = null;
      setItem(null);
      window.history.back();
      return;
    }
    if (next) current.current.onChosen?.(next);
    const push = next !== null && (!current.current.item || !mobile);
    if (push) historyIndex.current += 1;
    window.history[push ? "pushState" : "replaceState"]({ [EDIT_HISTORY_KEY]: historyIndex.current }, "", editUrl(next));
    current.current.item = next;
    setItem(next);
  }
  function request(next: EditorItem | null) {
    if (locked || next === shown) return;
    if (shown && itemDirty(shown)) setPending({ next, from: shown });
    else navigate(next);
  }
  function confirm() {
    if (pending?.from) discardItem(pending.from);
    if (pending) navigate(pending.next);
    setPending(null);
  }
  const focusCard = useCallback((returnTo: EditorItem) => document.querySelector<HTMLButtonElement>(`[data-editor-card="${returnTo}"]`)?.focus({ preventScroll: true }), []);
  return { item, shown, pending, request, confirm, cancel: () => setPending(null), finish: () => navigate(null), focusCard };
}

function initialUrlWithItem(initialUrl: URL, item: EditorItem | null) {
  const url = new URL(initialUrl);
  if (item) url.searchParams.set("edit", item);
  else url.searchParams.delete("edit");
  return url;
}
