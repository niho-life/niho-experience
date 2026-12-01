"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { HostIcon } from "./HostIcon";
import { consoleButtonClass } from "./host-ui";
import { EDITOR_ITEMS, EDITOR_SECTIONS, type EditorItem, type EditorSection } from "./publication-editor-items";

export type ExperienceEditorCard = {
  item: EditorItem;
  summary: ReactNode;
  empty?: string;
  need?: "optional" | "required";
};

const cardClass = "relative flex min-h-12 w-full min-w-0 items-start gap-2 text-start text-ink focus-within:z-10";

function EditorCard({ card, active, row, onOpen }: {
  card: ExperienceEditorCard; active: boolean; row?: boolean; onOpen: (item: EditorItem) => void;
}) {
  const label = EDITOR_ITEMS[card.item].label;
  return <div className={`${cardClass} ${row ? "px-4 py-3.5 hover:bg-sand" : "rounded-2xl border px-4 py-3.5 shadow-[0_3px_12px_rgb(28_28_26/0.05)] hover:border-line-strong hover:bg-sand/40"} ${active ? (row ? "bg-sand ring-2 ring-inset ring-ink" : "border-ink ring-1 ring-ink") : "border-line bg-canvas"}`}>
    <button type="button" aria-label={label} aria-current={active ? "true" : undefined} data-editor-card={card.item} onClick={() => onOpen(card.item)} className="absolute inset-0 z-[5] rounded-[inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-moss" />
    <div className="grid min-w-0 flex-1 gap-1.5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="text-heading ">{label}</h3>
        {card.need ? <small className={["text-caption", (` ${card.need === "required" ? " text-warn" : "text-muted"}`)].filter(Boolean).join(" ")}>{card.need === "required" ? "公開に必要" : "任意"}</small> : null}
      </div>
      {card.empty ? <span className="text-meta  text-moss">＋ {card.empty}</span> : <div className="text-body text-muted">{card.summary}</div>}
    </div>
    <HostIcon name="chevronRight" className="mt-1 size-4 shrink-0 text-muted" />
  </div>;
}

export function HostExperienceEditorLayout({ back, status, language, top, cards, schedule, bottom, floating, marked, active, onOpen, editor }: {
  back: ReactNode;
  status: ReactNode;
  language: ReactNode;
  top: ReactNode;
  cards: readonly ExperienceEditorCard[];
  schedule: ReactNode;
  bottom: ReactNode;
  floating: ReactNode;
  marked: ReadonlySet<EditorSection>;
  active: EditorItem | null;
  onOpen: (item: EditorItem) => void;
  editor: ReactNode;
}) {
  const scrollColumn = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const [section, setSection] = useState<EditorSection>("page");
  useEffect(() => {
    const column = scrollColumn.current;
    if (!column) return;
    const updateSection = () => {
      const headings = Array.from(column.querySelectorAll<HTMLElement>("[data-editor-section]"));
      const threshold = (navRef.current?.getBoundingClientRect().bottom ?? 0) + 24;
      const scrollContainer = window.matchMedia("(min-width: 1024px)").matches ? column : document.documentElement;
      const atEnd = scrollContainer.scrollTop > 0 && scrollContainer.scrollTop + scrollContainer.clientHeight >= scrollContainer.scrollHeight - 2;
      const visible = atEnd ? headings.at(-1) : headings.filter((heading) => heading.getBoundingClientRect().top <= threshold).at(-1);
      setSection((visible?.dataset.editorSection as EditorSection | undefined) ?? "page");
    };
    window.addEventListener("scroll", updateSection, { passive: true });
    column.addEventListener("scroll", updateSection, { passive: true });
    updateSection();
    return () => {
      window.removeEventListener("scroll", updateSection);
      column.removeEventListener("scroll", updateSection);
    };
  }, []);
  function jumpTo(id: EditorSection) {
    setSection(id);
    scrollColumn.current?.querySelector(`[data-editor-section="${id}"]`)?.scrollIntoView({ block: "start" });
  }
  return <div data-host-experience-editor className="mx-auto grid w-full max-w-[1390px] min-w-0 lg:h-[calc(100dvh-var(--host-top,0px))] lg:grid-cols-[minmax(300px,400px)_minmax(0,1fr)] lg:overflow-hidden">
    <div className="relative min-w-0 lg:flex lg:min-h-0 lg:flex-col lg:border-r lg:border-line">
      <header className="flex min-h-14 min-w-0 items-center gap-1 bg-canvas px-2 sm:gap-2 sm:px-4 lg:min-h-[72px]">
        {back}
        <h1 className="min-w-0 flex-1 text-title   ">体験の編集</h1>
        {status}
      </header>
      <nav ref={navRef} aria-label="このページの項目" className="sticky top-[var(--host-top,0px)] z-10 flex shrink-0 gap-3.5 overflow-x-auto border-b border-line bg-canvas px-3 [scrollbar-width:none] sm:gap-5 sm:px-5 lg:static">
        {EDITOR_SECTIONS.map(([id, label]) => <button key={id} type="button" aria-current={section === id ? "location" : undefined}
          className={["text-nav", (`inline-flex min-h-11 shrink-0 items-center gap-1 border-b-2    ${section === id ? "border-ink text-ink" : "border-transparent text-muted"}`)].filter(Boolean).join(" ")}
          onClick={() => jumpTo(id)}>
          {label}
          {marked.has(id) ? <span role="img" aria-label="確認が必要" className="size-1.5 rounded-full bg-warn" /> : null}
        </button>)}
      </nav>
      <div ref={scrollColumn} className="min-w-0 space-y-5 px-3 pt-4 pb-28 sm:px-5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain">
        {language}
        {top}
        {EDITOR_SECTIONS.map(([id, label]) => {
          const rows = id === "pricing" || id === "settings";
          return <section key={id} id={`editor-${id}`} data-editor-section={id} className="min-w-0 scroll-mt-[calc(3.5rem+var(--host-top,0px))] space-y-2.5 lg:scroll-mt-3" aria-labelledby={`editor-heading-${id}`}>
            <h2 id={`editor-heading-${id}`} className="text-section ">{label}</h2>
            {id === "schedule" ? schedule : <div className={rows ? "divide-y divide-line rounded-2xl border border-line bg-canvas" : "grid gap-2.5"}>
              {cards.filter((card) => EDITOR_ITEMS[card.item].section === id).map((card) =>
                <EditorCard key={card.item} card={card} active={active === card.item} row={rows} onOpen={onOpen} />)}
            </div>}
          </section>;
        })}
        {bottom}
      </div>
      {floating}
    </div>
    {editor}
  </div>;
}

/** A single editor surface throughout resizing. The dialog is modal on phones and tablets, and is the right column on PC. */
export function HostExperienceItemEditor({ item, dirty, busy, onClose, onSave, children, editable, onReturnToCard }: {
  item: EditorItem | null;
  dirty: boolean;
  busy: boolean;
  onClose: () => void;
  onSave: () => void;
  children: ReactNode;
  editable: boolean;
  onReturnToCard: (item: EditorItem) => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousItem = useRef<EditorItem | null>(null);
  const open = item !== null;
  useEffect(() => {
    const element = dialog.current;
    if (!open || !element) return;
    const desktop = window.matchMedia("(min-width: 1024px)");
    const update = () => {
      if (element.open) element.close();
      if (desktop.matches) element.show();
      else element.showModal();
      heading.current?.focus();
    };
    update();
    desktop.addEventListener("change", update);
    const viewport = window.visualViewport;
    const height = () => {
      element.style.setProperty("--editor-viewport", `${viewport?.height ?? window.innerHeight}px`);
      element.style.setProperty("--editor-keyboard", `${viewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0}px`);
    };
    height();
    viewport?.addEventListener("resize", height);
    viewport?.addEventListener("scroll", height);
    return () => {
      desktop.removeEventListener("change", update);
      viewport?.removeEventListener("resize", height);
      viewport?.removeEventListener("scroll", height);
      if (element.open) element.close();
    };
  }, [open]);
  useEffect(() => {
    if (item) heading.current?.focus();
    else if (previousItem.current) onReturnToCard(previousItem.current);
    previousItem.current = item;
  }, [item, onReturnToCard]);
  return <>
    {!open ? <div className="hidden place-items-center bg-sand/45 px-6 py-12 text-center text-muted lg:grid">項目を選ぶと、ここで編集できます。</div> : null}
    <dialog ref={dialog} data-host-experience-item-editor aria-labelledby={id}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented && window.matchMedia("(min-width: 1024px)").matches) {
          event.preventDefault();
          onClose();
        }
      }}
      className="m-0 h-auto max-h-none w-full max-w-none overflow-hidden border-0 bg-canvas p-0 text-ink backdrop:bg-ink/45 open:flex max-lg:fixed max-lg:inset-x-0 max-lg:top-auto max-lg:bottom-[var(--editor-keyboard,0px)] max-lg:max-h-[calc(var(--editor-viewport,100dvh)-1rem)] max-lg:rounded-t-[26px] max-lg:shadow-[0_-16px_48px_rgb(28_28_26/0.18)] max-lg:motion-safe:animate-[host-editor-sheet_180ms_ease-out] lg:relative lg:min-h-0 lg:self-stretch">
      {item ? <div className="flex min-h-0 w-full flex-col">
        <header className="flex min-h-16 shrink-0 items-center justify-between gap-2 border-b border-line px-4 sm:px-6">
          <h2 ref={heading} tabIndex={-1} id={id} className="text-section  focus:outline-none">{EDITOR_ITEMS[item].label}</h2>
          <button type="button" aria-label="編集を閉じる" disabled={busy} onClick={onClose} className={consoleButtonClass("ghost", "md", "size-11")}>×</button>
        </header>
        <div key={item} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 lg:px-8">
          <fieldset disabled={busy} className="min-w-0 space-y-3 border-0 p-0">{children}</fieldset>
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line bg-canvas px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
          <button type="button" disabled={busy} onClick={onClose} className={consoleButtonClass("secondary")}>{editable ? "キャンセル" : "閉じる"}</button>
          {editable ? <button type="button" onClick={onSave} disabled={busy || !dirty} className={consoleButtonClass("primary")}>{busy ? "保存中…" : "保存"}</button> : null}
        </footer>
      </div> : null}
    </dialog>
  </>;
}
