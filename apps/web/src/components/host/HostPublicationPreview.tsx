"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { SitePublicationView, type SitePublicationEditTargets, type SitePublicationParts, type SitePublicationReads, type SitePublicationSettings } from "@/components/pages/SitePublicationView";
import type { SitePublicExperience } from "@/lib/experience/site-publications";
import { hostApiPath } from "@/lib/host/api-path";
import { hostActionClass } from "./host-ui";
import { HostSegmented } from "./HostSegmented";
import { PREVIEW_TEXT, previewSources, type PreviewSource } from "./publication-preview";

/*
 * 体験の編集で、何も選んでいないとき右に出す、旅行者が見るページ（#840、host-airy-v1 Edit.html）。公開ページと同じ部品（`SitePublicationView`）を、
 * 公開ページと同じ組み立ての読み取り（`/host/api/products/{id}/page-view`）で描く。入力中の値は写さない（保存したものだけ）。
 * 押せるのは「◯◯を編集」だけ：押すと左の一覧のその項目が開く。予約・リンク・地図・質問・レビューは動かない（押しても移動せず、計測も送らない）。
 * PC の幅のページを、右の列の幅に縮めて見せる（旅行者の PC の見え方のまま）。
 */

type View = { readonly item: SitePublicExperience; readonly reads: SitePublicationReads; readonly settings: SitePublicationSettings };
type Loaded = { readonly kind: "view"; readonly view: View } | { readonly kind: "none" } | { readonly kind: "language" } | { readonly kind: "error" };

/** The width the page is drawn at before it is scaled to the column: a traveller's laptop. */
const PAGE_WIDTH = 1280;

/** Links and the booking parts draw as they look, and do nothing. Exported for the test that fixes "the host screen counts nothing" (#945). */
export const STILL_PARTS: Partial<SitePublicationParts> = {
  Link: ({ className, children, "aria-label": label }: { href: string; className?: string; "aria-label"?: string; children?: ReactNode }) => <span className={className} aria-label={label}>{children}</span>,
  TrackView: () => null,
  // 分析の数え始め (#945)：ホストの画面からは何も数えない（/host には計測の印も無いので、二重に止めている）。
  Metrics: () => null,
  AskHost: () => <></>,
};

/** Everything the page lets a traveller press, except the editor's own entries: not focusable, not pressable. */
const PRESSABLE = "a, button, input, select, textarea, summary, iframe, video, audio, [tabindex], [contenteditable]";

export function HostPublicationPreview({ hidden = false, productId, providerId, locale, published, pending, revision, targets }: {
  /** An item is open in its place: the page keeps what it shows and what it read, and reads nothing while hidden. */
  hidden?: boolean;
  productId: string;
  providerId: string | null;
  locale: "en" | "ja";
  /** The page is public now (a public version exists). */
  published: boolean;
  /** Saved changes the public page does not show yet. */
  pending: boolean;
  /** Changes when something is saved: the page is read again the next time it is shown. */
  revision: string;
  targets: SitePublicationEditTargets;
}) {
  const sources = previewSources(published);
  const [chosen, setChosen] = useState<PreviewSource>(sources[0]!);
  const source = sources.includes(chosen) ? chosen : sources[0]!;
  const key = `${source}:${locale}:${revision}`;
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({});
  const [reloads, setReloads] = useState(0);
  const current = loaded[key];

  useEffect(() => {
    // Read when shown: the first time, after a save (a new revision), or when asked again after a failure. Never while an item is open.
    if (hidden) return;
    if (current && current.kind !== "error") return;
    if (current?.kind === "error" && reloads === 0) return;
    const controller = new AbortController();
    void (async () => {
      let next: Loaded;
      try {
        const response = await fetch(hostApiPath(`/host/api/products/${encodeURIComponent(productId)}/page-view?locale=${locale}&source=${source}`, providerId), { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(String(response.status));
        const body = await response.json() as { view: View | null; reason?: "NONE" | "LANGUAGE" };
        next = body.view ? { kind: "view", view: body.view } : body.reason === "LANGUAGE" ? { kind: "language" } : { kind: "none" };
      } catch {
        if (controller.signal.aborted) return;
        next = { kind: "error" };
      }
      setLoaded((all) => ({ ...all, [key]: next }));
    })();
    return () => controller.abort();
    // `reloads` asks again after a failure; nothing else reads a page that is already here.
  }, [hidden, key, productId, providerId, locale, source, reloads]); // eslint-disable-line react-hooks/exhaustive-deps

  const reload = useCallback(() => { setLoaded((all) => { const next = { ...all }; delete next[key]; return next; }); setReloads((count) => count + 1); }, [key]);

  return (
    <section data-host-publication-preview aria-labelledby="host-preview-title" hidden={hidden} className={`${hidden ? "hidden" : "flex"} min-h-0 min-w-0 flex-col`}>
      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-8 py-3">
        {/* The words of what is shown are always on screen: in the switch when there are two, as the title when there is one. */}
        <h2 id="host-preview-title" className={sources.length > 1 ? "sr-only" : "text-label mr-auto"}>{PREVIEW_TEXT[source]}</h2>
        {sources.length > 1 ? <HostSegmented label="見え方" current={source} onSelect={(value) => setChosen(value as PreviewSource)} items={sources.map((value) => ({ key: value, label: PREVIEW_TEXT[value] }))} /> : null}
        {source === "published" && pending ? <p data-preview-pending className="text-meta w-full text-warn">{PREVIEW_TEXT.pending}</p> : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {!current ? <p role="status" className="text-body px-8 py-10 text-muted">{PREVIEW_TEXT.loading}</p>
          : current.kind === "error" ? <div className="space-y-3 px-8 py-10">
            <p role="alert" className="text-body">{PREVIEW_TEXT.failed}</p>
            <button type="button" className={hostActionClass("outline", { small: true })} onClick={reload}>{PREVIEW_TEXT.reload}</button>
          </div>
          : current.kind === "language" ? <p className="text-body px-8 py-10 text-muted">{PREVIEW_TEXT.noLanguage}</p>
          : current.kind === "none" ? <p className="text-body px-8 py-10 text-muted">{source === "draft" ? PREVIEW_TEXT.noDraft : PREVIEW_TEXT.noPage}</p>
          : <ScaledPage view={current.view} locale={locale} targets={targets} />}
      </div>
    </section>
  );
}

/** The page at a laptop's width, scaled to the column; only the editor's entries can be pressed. */
function ScaledPage({ view, locale, targets }: { view: View; locale: "en" | "ja"; targets: SitePublicationEditTargets }) {
  const frame = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const outer = frame.current;
    const inner = page.current;
    if (!outer || !inner) return;
    const measure = () => {
      const next = Math.min(1, outer.clientWidth / PAGE_WIDTH);
      setScale(next);
      setHeight(inner.offsetHeight * next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);
  // What a traveller could press does nothing here: no link moves, no booking starts, no count is sent. The editor's entries stay.
  useEffect(() => {
    for (const element of page.current?.querySelectorAll<HTMLElement>(PRESSABLE) ?? []) {
      if (element.closest("[data-edit-target]")) continue;
      element.setAttribute("inert", "");
      element.setAttribute("tabindex", "-1");
    }
  });
  return (
    <div ref={frame} className="relative w-full overflow-hidden" style={height === null ? undefined : { height }}>
      <div ref={page} data-preview-page lang={locale}
        onClickCapture={(event) => {
          const target = event.target as HTMLElement;
          if (target.closest("[data-edit-target]")) return;
          // Nothing of the page acts (no link moves); a press on a part still reaches it, to open its item.
          event.preventDefault();
          if (!target.closest("[data-edit-part]")) event.stopPropagation();
        }}
        onSubmitCapture={(event) => event.preventDefault()}
        style={{ width: PAGE_WIDTH, transform: `scale(${scale})`, transformOrigin: "top left" }}
        className="bg-white">
        <SitePublicationView item={view.item} locale={locale} settings={view.settings} {...view.reads} parts={STILL_PARTS} editTargets={targets} />
      </div>
    </div>
  );
}
