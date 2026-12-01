"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useId, useRef, useSyncExternalStore, type ReactNode } from "react";
import { HostIcon } from "./HostIcon";
import { hostActionClass } from "./host-ui";
import { EDITOR_GROUPS, type EditorEntry, type EditorTab } from "./publication-editor-layout";
import type { ExperienceEditorCard } from "./publication-editor-cards";
import type { EditorItem } from "./publication-editor-items";
import { ITEM_FLAG_LABEL } from "./publication-item-state";

const WIDE = "(min-width: 1024px)";
function subscribeWide(onChange: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
/** From `lg` (1024px) the editor is two columns; below it, the list and a full-screen item. `false` until the browser says (the server). */
export function useEditorWide(): boolean {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => false);
}

/**
 * 体験の編集の枠（#841、host-airy-v1 Edit.html）。上に72pxの編集の帯、PC（`lg` から）は左に項目の一覧（440px、自分でスクロール）と右に編集の2列、
 * それより狭い画面は一覧→全画面の編集。編集中は共通ヘッダーを出さない（host-experience-editor.css が隠す）ので、全高から `--host-top` は引かない。
 */
export function HostExperienceEditorLayout({ band, rail, editor }: { band: ReactNode; rail: ReactNode; editor: ReactNode }) {
  return (
    <div data-host-experience-editor className="flex min-w-0 flex-col [--host-top:0px] lg:h-dvh">
      {band}
      <div className="grid min-h-0 min-w-0 flex-1 lg:grid-cols-[440px_minmax(0,1fr)] lg:overflow-hidden">
        <div className="min-w-0 px-5 pt-5 pb-24 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:border-r lg:border-line lg:px-10 lg:pt-8 lg:pb-24">{rail}</div>
        {editor}
      </div>
    </div>
  );
}

/**
 * 編集の帯。PC は1行（‹ と題と ホスト名 ／ 体験ページ・予約と掲載 ／ 状態と操作）で 72px。それより狭い画面は、‹ と「ページを見る」、題、状態、
 * 区分の順に積む。題は1行で、長いときは省略する。どのホストかは題の下に小さく出す（HCD 決めごと1）。
 */
export function HostEditorBand({ back, hostName, tabs, status, action, view }: { back: ReactNode; hostName?: string; tabs: ReactNode; status: ReactNode; action: ReactNode; view: ReactNode }) {
  return (
    <header data-host-editor-band className="border-b border-line bg-canvas px-3 pt-2 pb-4 lg:grid lg:h-[72px] lg:grid-cols-[1fr_auto_1fr] lg:items-center lg:gap-6 lg:px-8 lg:py-0">
      <div className="flex min-w-0 items-center gap-2">
        {back}
        <div className="min-w-0 flex-1">
          <h1 className="text-section truncate">体験の編集</h1>
          {hostName ? <p className="text-meta truncate text-muted">{hostName}</p> : null}
        </div>
        <div className="lg:hidden">{view}</div>
      </div>
      <div className="order-3 mt-4 px-2 lg:order-none lg:mt-0 lg:px-0">{tabs}</div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 px-2 lg:mt-0 lg:flex-nowrap lg:justify-end lg:px-0">
        {status}
        <span className="max-lg:hidden">{view}</span>
        {action}
      </div>
    </header>
  );
}

const flagClass = "text-meta shrink-0 rounded-full bg-warn-pale px-3 py-0.5 text-warn";

function EditorCard({ card, active, onOpen }: { card: ExperienceEditorCard; active: boolean; onOpen: (item: EditorItem) => void }) {
  const link = card.entry === "schedule";
  const stack = card.photos?.length ? card.photos : null;
  const face = `relative rounded-[20px] border px-6 py-5 text-left ${active ? "border-ink ring-1 ring-ink ring-inset" : "border-line hover:bg-sand/40"}`;
  const cover = "absolute inset-0 z-[5] rounded-[inherit] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-moss";
  return (
    <div className={face}>
      {link
        ? <Link href={card.href ?? "#"} aria-label={card.label} data-editor-link="schedule" className={cover} />
        : <button type="button" aria-label={card.label} aria-current={active ? "true" : undefined} data-editor-card={card.entry} onClick={() => onOpen(card.entry as EditorItem)} className={cover} />}
      <div className="flex items-start gap-3">
        <h3 className="text-label min-w-0 flex-1 [overflow-wrap:anywhere]">{card.label}</h3>
        {card.flag ? <span className={flagClass}>{ITEM_FLAG_LABEL[card.flag]}</span> : null}
      </div>
      <p className={`text-meta mt-1 [overflow-wrap:anywhere] ${card.value === null ? "text-moss" : "line-clamp-2 text-muted"}`}>
        {card.value ?? (card.empty ? `＋ ${card.empty}` : "")}
      </p>
      {card.note ? <p className="text-meta text-muted">{card.note}</p> : null}
      {stack ? (
        <span aria-hidden="true" className="mt-5 flex pl-1">
          {stack.map((url, index) => (
            <span key={url + index} style={{ zIndex: index === 1 ? 3 : 2 - index, transform: `rotate(${index === 0 ? -3 : index === 2 ? 3 : 0}deg)` }}
              className={`relative block size-28 overflow-hidden rounded-2xl border-4 border-canvas shadow-[0_4px_16px_rgb(28_28_26/0.12)] ${index ? "-ml-9" : ""}`}>
              <Image src={url} alt="" fill sizes="112px" unoptimized className="object-cover" />
            </span>
          ))}
        </span>
      ) : null}
    </div>
  );
}

/** The groups of one tab with their cards: 紹介・当日 on the page tab, 料金と予約・掲載 on the other. One card per item, never nested. */
export function EditorCardGroups({ tab, cards, active, onOpen }: { tab: EditorTab; cards: readonly ExperienceEditorCard[]; active: EditorItem | null; onOpen: (item: EditorItem) => void }) {
  const byEntry = new Map<EditorEntry, ExperienceEditorCard>(cards.map((card) => [card.entry, card]));
  return (
    <div className="space-y-8">
      {EDITOR_GROUPS.filter((group) => group.tab === tab).map((group) => {
        const shown = group.entries.map((entry) => byEntry.get(entry)).filter((card): card is ExperienceEditorCard => card !== undefined);
        if (!shown.length) return null;
        return (
          <section key={group.id} data-editor-section={group.id} aria-labelledby={`editor-group-${group.id}`} className="space-y-3">
            <h2 id={`editor-group-${group.id}`} className="text-meta px-1 text-muted">{group.label}</h2>
            {shown.map((card) => <EditorCard key={card.entry} card={card} active={card.entry === active} onOpen={onOpen} />)}
          </section>
        );
      })}
    </div>
  );
}

/** The other language's value, read only, with 「日本語から翻訳する」/「英語から翻訳する」 (#841, #867): the language switch is one, above the list, so inside an item the other value is only shown. */
export function HostEditorReference({ language, children, translate }: { language: string; children: ReactNode; translate?: { onClick: () => void; disabled: boolean; busy: boolean } }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="w-full rounded-[20px] bg-sand px-6 py-5 text-left">
      <div className="flex items-center gap-3">
        <h3 id={id} className="text-meta flex-1 text-muted">{language}</h3>
        {translate ? <button type="button" aria-describedby={id} disabled={translate.disabled} onClick={translate.onClick} className={`${hostActionClass("link")} disabled:opacity-55`}>{translate.busy ? "翻訳中…" : `${language}から翻訳する`}</button> : null}
      </div>
      <div className="text-body mt-1 whitespace-pre-line [overflow-wrap:anywhere]">{children}</div>
    </section>
  );
}

export type ItemEditorVariant = "focus" | "price" | "column" | "wide";
const BODY: Readonly<Record<ItemEditorVariant, string>> = {
  focus: "mx-auto flex w-full max-w-[800px] flex-col items-center gap-6 px-5 pt-8 pb-12 text-center lg:px-12 lg:pt-16",
  price: "mx-auto flex w-full max-w-[640px] flex-col items-center gap-6 px-5 pt-8 pb-12 text-center lg:px-12 lg:pt-16",
  column: "mx-auto w-full max-w-[720px] space-y-6 px-5 pt-4 pb-12 lg:px-12 lg:pt-12",
  wide: "mx-auto w-full max-w-[880px] space-y-6 px-5 pt-4 pb-12 lg:px-12 lg:pt-12",
};

/**
 * 項目の編集（`<dialog>`）。PC は右の列にいつも何か1つ開く（`show()`）、狭い画面は全画面（`showModal()`）。下の帯は、変更があるときだけ：
 * 左に「保存すると何が起きるか」を1行、右に「やめる」「保存」。保存中は押せない。
 * `explicit` は選んだ項目（アドレスの `?edit=`）。選んでいないのに開いている項目（PC の既定）には、フォーカスを奪わない。
 */
export function HostExperienceItemEditor({ item, label, explicit, variant, dirty, busy, editable, effect, note, onClose, onSave, children, headerAction, onReturnToCard }: {
  item: EditorItem | null;
  label: string;
  explicit: boolean;
  variant: ItemEditorVariant;
  dirty: boolean;
  busy: boolean;
  editable: boolean;
  /** 「保存すると…」 — one line. */
  effect: string;
  /** A second muted line under it (公開は、保存してから — shown on a wide screen too, #867). */
  note?: string | null;
  onClose: () => void;
  onSave: () => void;
  children: ReactNode;
  /** To the right of the item's name (写真を追加). */
  headerAction?: ReactNode;
  onReturnToCard: (item: EditorItem) => void;
}) {
  const id = useId();
  const effectId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousExplicit = useRef<EditorItem | null>(null);
  const open = item !== null;
  const explicitNow = useRef(explicit);
  useEffect(() => { explicitNow.current = explicit; }, [explicit]);
  useEffect(() => {
    const element = dialog.current;
    if (!open || !element) return;
    const desktop = window.matchMedia(WIDE);
    const update = () => {
      if (element.open) element.close();
      if (desktop.matches) element.show();
      else element.showModal();
      // An item nobody chose (the wide screen's default) must not take the focus the browser gives a dialog that opens.
      if (!explicitNow.current && document.activeElement instanceof HTMLElement && element.contains(document.activeElement)) document.activeElement.blur();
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
  const chosen = explicit ? item : null;
  useEffect(() => {
    if (chosen) heading.current?.focus();
    else if (previousExplicit.current) onReturnToCard(previousExplicit.current);
    previousExplicit.current = chosen;
  }, [chosen, onReturnToCard]);
  const centered = variant === "focus" || variant === "price";
  const showBar = editable && (dirty || busy);
  return (
    <dialog ref={dialog} data-host-experience-item-editor aria-labelledby={id}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented && window.matchMedia(WIDE).matches) {
          event.preventDefault();
          onClose();
        }
      }}
      className="m-0 h-auto max-h-none w-full max-w-none overflow-hidden border-0 bg-canvas p-0 text-ink backdrop:bg-ink/45 open:flex max-lg:fixed max-lg:inset-0 max-lg:h-dvh max-lg:motion-safe:animate-[host-editor-sheet_180ms_ease-out] lg:relative lg:min-h-0 lg:self-stretch">
      {item ? <div className="flex min-h-0 w-full flex-col">
        <div className="flex h-14 shrink-0 items-center px-2 lg:hidden">
          <button type="button" aria-label="編集を閉じる" disabled={busy} onClick={onClose} className="grid size-11 place-items-center rounded-full hover:bg-sand disabled:opacity-55"><HostIcon name="close" outline className="size-5" /></button>
        </div>
        <div key={item} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <fieldset disabled={busy} className="min-w-0 border-0 p-0">
            <div className={BODY[variant]}>
              <div className={`flex w-full items-center gap-4 ${centered ? "justify-center" : "justify-between"}`}>
                <h2 ref={heading} tabIndex={-1} id={id} className={`${centered ? "text-section" : "text-title"} min-w-0 focus:outline-none`}>{label}</h2>
                {headerAction}
              </div>
              {children}
            </div>
          </fieldset>
        </div>
        {showBar ? (
          <footer className="flex shrink-0 flex-col gap-3 border-t border-line bg-canvas px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:flex-row lg:items-center lg:gap-6 lg:px-12 lg:py-5">
            <div className="space-y-1 lg:mr-auto">
              <p id={effectId} className="text-meta text-muted">{effect}</p>
              {note ? <p data-editor-note className="text-meta text-muted">{note}</p> : null}
            </div>
            <div className="flex items-center gap-6">
              <button type="button" disabled={busy} onClick={onClose} className={`${hostActionClass("link")} max-lg:hidden disabled:opacity-55`}>やめる</button>
              <button type="button" disabled={busy || !dirty} onClick={onSave} aria-describedby={effectId} className={hostActionClass("primary", { extra: "max-lg:w-full disabled:opacity-55" })}>{busy ? "保存中…" : "保存"}</button>
            </div>
          </footer>
        ) : null}
      </div> : null}
    </dialog>
  );
}
