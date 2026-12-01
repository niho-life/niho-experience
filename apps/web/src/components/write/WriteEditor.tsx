/* eslint-disable @next/next/no-img-element -- private authenticated cover preview */
"use client";

import type { JSONContent } from "@tiptap/core";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { HostContactLink } from "@/components/host/HostContactLink";
import { hostActionClass } from "@/components/host/host-ui";
import { HostIcon } from "@/components/host/HostIcon";
import { WriteApiError, writeApi, type GuideResponse } from "@/lib/write/api";
import { WriteAutosaveQueue, type AutosaveState } from "@/lib/write/autosave";
import {
  hasSavedChangesSincePublication,
  WRITE_STATE_WORDS,
  writeStatusLabel,
  type WriteCategory,
  type WriteDraft,
  type WriteGuide,
  type WriteMediaAsset,
  type WriteProductChoice,
  type WriteVisibility,
} from "@/lib/write/client-types";
import { guidePublicPath } from "@/lib/write/public-path";
import { WRITE_PUBLISH_REASONS, type WritePublishField } from "@/lib/write/publish-reason";
import { openWriteBody } from "@/lib/write/document";
import { WriteCoverField } from "./WriteCoverField";
import { WriteConflictDialog, WriteStopDialog } from "./WriteDialogs";
import { WriteMoreMenu } from "./WriteMoreMenu";
import { WriteRichTextEditor } from "./WriteRichTextEditor";
import { WriteWorkspace, type WriteChromeProps } from "./WriteWorkspace";
import { draftOnLatest } from "./write-conflict";
import { photoImpact } from "./write-photo-impact";

function draftOf(guide: WriteGuide): WriteDraft {
  return {
    slug: guide.slug,
    title: guide.title,
    description: guide.description,
    ...(guide.categorySlug === undefined ? {} : { categorySlug: guide.categorySlug }),
    content: { ...guide.content, language: guide.content.language ?? "en" },
    cover: guide.cover ?? null,
    draftProductLinks: guide.draftProductLinks,
  };
}

function withoutRevokedFigure(markdown: string, assetId: string): string {
  const uri = `niho-guide-asset:${assetId.toLowerCase()}`;
  return markdown.split("\n").filter((line) => {
    const trimmed = line.trim();
    return !(trimmed.startsWith("![") && trimmed.toLowerCase().includes(uri));
  }).join("\n");
}

const canonicalJson = (value: unknown) => JSON.stringify(value, (_key, item: unknown) => item && typeof item === "object" && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
  : item);

/**
 * 保存の待ち行列。別の画面との競合のあとに「自分の入力を残す」を選ぶと、最新の版を起点に作り直す（#870）。
 * `saved` は、サーバーにある内容。書いて消して元に戻したときのように、保存済みと同じ内容は送らない（版を進めない、#923）。
 */
function createQueue(articleId: string, draft: WriteDraft, saved: WriteDraft, revision: number, onGuide: (guide: WriteGuide) => void, onState: (state: AutosaveState) => void) {
  let onServer = canonicalJson(saved);
  return new WriteAutosaveQueue(draft, revision, async (latest, expectedRevision) => {
    if (canonicalJson(latest) === onServer) return { revision: expectedRevision };
    const response = await writeApi<GuideResponse>(`/write/api/guides/${encodeURIComponent(articleId)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...latest, expectedRevision }),
    });
    onServer = canonicalJson(latest);
    onGuide(response.guide);
    return { revision: response.guide.revision };
  }, onState);
}

function saveLabel(state: AutosaveState): string {
  if (state.phase === "editing") return "編集中";
  if (state.phase === "saving") return "保存中…";
  if (state.phase === "failed") return "保存できませんでした";
  if (state.phase === "signed-out") return "ログインの更新が必要です";
  if (state.phase === "guide-link-unavailable") return "関連体験を確認してください";
  if (state.phase === "permission-denied") return "権限が取り消されています（入力は保持中）";
  if (state.phase === "conflict") return "別の画面の変更と競合しました";
  return state.savedAt ? `保存済み ${state.savedAt.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}` : "保存済み";
}

type Requirement = { readonly id: "title" | "slug" | "category" | "description" | "author" | "body" | "cover" | "figures" | "confirm"; readonly label: string; readonly ok: boolean };
const GUIDE_ASSET_REFERENCE = /niho-guide-asset:([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/gi;
const NON_LATIN_LETTER = /(?!\p{Script=Latin})\p{Letter}/u;
const JAPANESE_LETTER = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

type WriteEditorProps = {
  readonly guide: WriteGuide;
  readonly categories: readonly WriteCategory[];
  readonly products: readonly WriteProductChoice[];
  readonly assets: readonly WriteMediaAsset[];
  readonly initialDocument: JSONContent | null;
  /** 本文を編集器で開けないとき、何が読めないか。本文は変えない。 */
  readonly bodyProblem?: string | null;
  readonly chrome: WriteChromeProps;
  readonly categoriesAvailable?: boolean;
  readonly assetsAvailable?: boolean;
  readonly productsAvailable?: boolean;
};

/**
 * 「最新にする」（#870）：別の画面で先に更新された記事を、このタブの入力を捨てて開き直す。
 * 画面の状態（本文の編集器・保存の待ち行列）は作り直すので、`key` を替えて入れ直す。
 */
export function WriteEditor(props: WriteEditorProps) {
  const [session, setSession] = useState({ guide: props.guide, document: props.initialDocument, problem: props.bodyProblem ?? null, generation: 0 });
  return <WriteEditorBody
    key={session.generation}
    {...props}
    guide={session.guide}
    initialDocument={session.document}
    bodyProblem={session.problem}
    onUseLatest={(latest) => setSession((current) => { const body = openWriteBody(latest.content.markdown); return { guide: latest, document: body.document, problem: body.problem, generation: current.generation + 1 }; })}
  />;
}

function WriteEditorBody({ guide: initialGuide, categories, products, assets, initialDocument, bodyProblem = null, chrome, categoriesAvailable = true, assetsAvailable = true, productsAvailable = true, onUseLatest }: WriteEditorProps & { readonly onUseLatest: (latest: WriteGuide) => void }) {
  const [guide, setGuide] = useState(initialGuide);
  const router = useRouter();
  const experience = useSearchParams().get("experience");
  const [draft, setDraft] = useState(() => draftOf(initialGuide));
  const draftRef = useRef(draft);
  const [authorFields, setAuthorFields] = useState(() => initialGuide.content.author ?? { name: "", role: "", bio: "" });
  const [authorInvalid, setAuthorInvalid] = useState(false);
  const [autosave, setAutosave] = useState<AutosaveState>({ phase: "saved", dirty: false, revision: initialGuide.revision });
  const [mediaBusy, setMediaBusy] = useState(false);
  const [bodyInvalid, setBodyInvalid] = useState<string | null>(null);
  const [bodyAssets, setBodyAssets] = useState(assets);
  const mediaCount = useRef(0);
  const mediaWaiters = useRef<Array<() => void>>([]);
  const composing = useRef(false);
  const compositionWaiters = useRef<Array<() => void>>([]);
  const [publishOpen, setPublishOpen] = useState(false);
  const publishButton = useRef<HTMLButtonElement>(null);
  const publishDialog = useRef<HTMLDialogElement>(null);
  const [visibility, setVisibility] = useState<WriteVisibility>(initialGuide.currentPublication?.visibility ?? "PUBLIC");
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  /** 公開できなかった理由で、直す欄が分かるとき（#922）。ボタンは、その文が出ている間だけ出す。 */
  const [actionFix, setActionFix] = useState<{ readonly field: WritePublishField; readonly forError: string } | null>(null);
  const [actionNotice, setActionNotice] = useState<{ message: string; url?: string } | null>(null);
  const [revokedAssetId, setRevokedAssetId] = useState<string | null>(null);
  const [serverLatest, setServerLatest] = useState<WriteGuide | null>(null);
  const [conflictAsk, setConflictAsk] = useState<"keep-mine" | "use-latest" | null>(null);
  const [copyNotice, setCopyNotice] = useState<{ readonly ok: boolean; readonly message: string } | null>(null);
  const [stopAsk, setStopAsk] = useState(false);
  const [checksOpen, setChecksOpen] = useState(false);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const categoryRef = useRef<HTMLSelectElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const authorRef = useRef<HTMLInputElement>(null);
  const slugRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLFieldSetElement>(null);
  const coverDetailsRef = useRef<HTMLDetailsElement>(null);
  const basicDetailsRef = useRef<HTMLDetailsElement>(null);
  const authorDetailsRef = useRef<HTMLDetailsElement>(null);
  const relatedDetailsRef = useRef<HTMLDetailsElement>(null);
  const [mobileTab, setMobileTab] = useState<"body" | "settings" | "checks">("body");

  const [queue, setQueue] = useState(() => createQueue(initialGuide.id, draft, draft, initialGuide.revision, setGuide, setAutosave));

  useEffect(() => () => queue.dispose(), [queue]);
  useEffect(() => {
    const dialog = publishDialog.current;
    if (publishOpen && !dialog?.open) dialog?.showModal();
    if (!publishOpen && dialog?.open) dialog.close();
  }, [publishOpen]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!queue.state.dirty && queue.state.phase !== "saving" && mediaCount.current === 0 && !composing.current && !bodyInvalid && !authorInvalid) return;
      event.preventDefault(); event.returnValue = "";
    };
    const online = () => { if (queue.state.phase === "failed") void queue.retry(); };
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("online", online);
    return () => { window.removeEventListener("beforeunload", beforeUnload); window.removeEventListener("online", online); };
  }, [authorInvalid, bodyInvalid, queue]);

  const updateDraft = (next: WriteDraft, schedule = !composing.current) => {
    draftRef.current = next; setDraft(next); if (schedule) queue.update(next);
  };
  const patchDraft = (patch: Partial<WriteDraft>, schedule?: boolean) => updateDraft({ ...draftRef.current, ...patch }, schedule);
  const composition = (active: boolean) => {
    composing.current = active;
    if (!active) {
      queue.update(draftRef.current);
      for (const resolve of compositionWaiters.current.splice(0)) resolve();
    }
  };
  const media = (busy: boolean) => {
    mediaCount.current = Math.max(0, mediaCount.current + (busy ? 1 : -1));
    setMediaBusy(mediaCount.current > 0);
    if (mediaCount.current === 0) for (const resolve of mediaWaiters.current.splice(0)) resolve();
  };
  const waitPending = async () => {
    if (composing.current) await new Promise<void>((resolve) => compositionWaiters.current.push(resolve));
    if (mediaCount.current > 0) await new Promise<void>((resolve) => mediaWaiters.current.push(resolve));
  };
  const flush = async (): Promise<number | null> => {
    await waitPending();
    if (bodyInvalid || authorInvalid) return null;
    const ok = await queue.flush();
    return ok ? queue.revision : null;
  };
  const adoptGuide = (next: WriteGuide, revokedAssetId?: string) => {
    setGuide(next); queue.adoptRevision(next.revision);
    if (revokedAssetId) {
      const current = draftRef.current;
      const markdown = withoutRevokedFigure(current.content.markdown, revokedAssetId);
      const coverRevoked = current.cover?.assetId.toLowerCase() === revokedAssetId.toLowerCase();
      if (coverRevoked || markdown !== current.content.markdown) patchDraft({
        ...(coverRevoked ? { cover: null } : {}),
        content: { ...current.content, markdown },
      });
      setRevokedAssetId(revokedAssetId);
    }
  };

  const afterPaneChange = (work: () => void) => requestAnimationFrame(() => requestAnimationFrame(work));
  const focusSetting = (field: "slug" | "category" | "description" | "author") => {
    setPublishOpen(false);
    setMobileTab("settings");
    if (field === "author") authorDetailsRef.current?.setAttribute("open", "");
    else basicDetailsRef.current?.setAttribute("open", "");
    afterPaneChange(() => {
      const target = ({ slug: slugRef, category: categoryRef, description: descriptionRef, author: authorRef })[field].current;
      target?.scrollIntoView({ block: "center" }); target?.focus();
    });
  };
  const japanese = draft.content.language === "ja";
  const requirements = useMemo<Requirement[]>(() => {
    const figuresOk = !assetsAvailable || [...draft.content.markdown.matchAll(GUIDE_ASSET_REFERENCE)].every((match) => {
      const asset = bodyAssets.find((item) => item.id.toLowerCase() === match[1]!.toLowerCase());
      return Boolean(asset?.publicCredit?.trim() && asset.webConfirmed);
    });
    const confirmOk = !/\[CONFIRM:/i.test(`${draft.title}\n${draft.description}\n${draft.content.markdown}`);
    return [
      { id: "title", label: japanese ? "日本語の記事タイトル" : "英語の記事タイトル", ok: Boolean(draft.title.trim() && (japanese ? JAPANESE_LETTER.test(draft.title) : /[A-Za-z]/.test(draft.title) && !NON_LATIN_LETTER.test(draft.title))) },
      { id: "slug", label: "半角英数字とハイフンのURL", ok: /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draft.slug) },
      { id: "category", label: "カテゴリ", ok: Boolean(draft.categorySlug) },
      { id: "description", label: japanese ? "短い紹介（または空欄）" : "英語の短い紹介（または空欄）", ok: japanese || !draft.description || !NON_LATIN_LETTER.test(draft.description) },
      { id: "author", label: "公開する著者名・肩書き・紹介", ok: Boolean(authorFields.name.trim() && authorFields.role.trim() && authorFields.bio.trim()) },
      { id: "body", label: japanese ? "日本語の本文と見出し" : "英語の本文と見出し", ok: Boolean(!bodyInvalid && /^##\s+\S/m.test(draft.content.markdown) && (japanese ? JAPANESE_LETTER.test(draft.content.markdown) : /[A-Za-z]/.test(draft.content.markdown) && !NON_LATIN_LETTER.test(draft.content.markdown))) },
      { id: "cover", label: "カバー写真の説明・クレジット・掲載許諾", ok: !draft.cover || Boolean(draft.cover.alt.trim() && draft.cover.credit.trim() && draft.cover.webConfirmed) },
      // 足りないときだけ並ぶ（写真も確認の印も無い記事の公開前チェックは、いままでと同じ）。
      ...(figuresOk ? [] : [{ id: "figures" as const, label: "本文の写真の公開クレジットと掲載許諾（写真を選んで「写真」から）", ok: false }]),
      ...(confirmOk ? [] : [{ id: "confirm" as const, label: "確認の印を、本文からはずす", ok: false }]),
    ];
  }, [assetsAvailable, authorFields, bodyAssets, bodyInvalid, draft, japanese]);
  const missingRequirements = requirements.filter((requirement) => !requirement.ok);
  const fixRequirement = (id: Requirement["id"]) => {
    if (id === "title" || id === "body" || id === "cover" || id === "figures" || id === "confirm") setMobileTab("body");
    if (id === "title") { setPublishOpen(false); afterPaneChange(() => { titleRef.current?.scrollIntoView({ block: "center" }); titleRef.current?.focus(); }); return; }
    if (id === "body" || id === "figures" || id === "confirm") { setPublishOpen(false); afterPaneChange(() => { const target = document.querySelector<HTMLElement>(".write-prosemirror"); target?.scrollIntoView({ block: "center" }); target?.focus(); }); return; }
    if (id === "cover") {
      setPublishOpen(false);
      coverDetailsRef.current?.setAttribute("open", "");
      afterPaneChange(() => { coverRef.current?.scrollIntoView({ block: "center" }); coverRef.current?.querySelector<HTMLElement>("select, input, button")?.focus(); });
      return;
    }
    focusSetting(id);
  };
  /** 公開できなかった理由が指す欄へ行く。公開前チェックの「直す」と同じ動き（関連する体験だけは、ここから）。 */
  const fixPublishField = (field: WritePublishField) => {
    if (field !== "links") { fixRequirement(field); return; }
    setPublishOpen(false);
    setMobileTab("settings");
    relatedDetailsRef.current?.setAttribute("open", "");
    afterPaneChange(() => { const target = relatedDetailsRef.current; target?.scrollIntoView({ block: "center" }); target?.querySelector<HTMLElement>("select, input, button, summary")?.focus(); });
  };
  const fixButton = actionFix && actionFix.forError === actionError ? <button type="button" className="write-fix-link" onClick={() => fixPublishField(actionFix.field)}>直す</button> : null;

  const publishedChanged = hasSavedChangesSincePublication(guide) || autosave.dirty;
  /** 公開中で、公開していない変更が無いとき、主ボタンは静かにする（急ぐ操作ではない、#870）。 */
  const quietPublish = guide.status === "PUBLISHED" && !publishedChanged;
  const publicPath = guidePublicPath(guide.slug, guide.content.language);
  const preview = async () => {
    const popup = window.open("about:blank", "_blank");
    if (popup) popup.opener = null;
    setActionBusy(true);
    try {
      const revision = await flush();
      if (revision === null) { popup?.close(); setActionError("下書きを保存できないためプレビューを開けません。"); return; }
      if (popup) popup.location.href = `/write/${encodeURIComponent(guide.id)}/preview`;
      else router.push(`/write/${encodeURIComponent(guide.id)}/preview`);
    } finally { setActionBusy(false); }
  };
  const publish = async () => {
    if (missingRequirements.length || actionBusy || guide.status === "OPS_STOPPED") return;
    setActionBusy(true); setActionError(""); setActionNotice(null);
    try {
      const revision = await flush();
      if (revision === null) { setActionError("下書きを保存できないため公開できません。"); return; }
      const response = await writeApi<GuideResponse & { publication: { url: string } }>(`/write/api/guides/${encodeURIComponent(guide.id)}/publication`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedRevision: revision, visibility }) });
      adoptGuide(response.guide); setPublishOpen(false);
      setActionNotice({ message: guide.status === "PUBLISHED" ? "変更を公開しました。" : "記事を公開しました。", url: response.publication.url });
      queueMicrotask(() => publishButton.current?.focus());
    } catch (error) {
      const reason = error instanceof WriteApiError ? error.reason : undefined;
      // 理由のある拒否（カテゴリーの停止・使えない写真など）は、別の画面で先に更新された競合ではない。
      if (error instanceof WriteApiError && error.kind === "conflict" && !reason) queue.freezeConflict();
      if (reason) {
        const message = `公開できませんでした。${WRITE_PUBLISH_REASONS[reason].message(draft.content.language)}`;
        setActionError(message);
        setActionFix({ field: WRITE_PUBLISH_REASONS[reason].field, forError: message });
      } else {
        setActionError(error instanceof WriteApiError && error.kind === "conflict" ? "別の画面で先に更新されたため、公開できませんでした。上の案内から、このタブの入力を残すか、最新にするかを選んでください。" : "公開できませんでした。設定を確認してください。");
      }
    }
    finally { setActionBusy(false); }
  };
  const stop = async () => {
    if (actionBusy) return;
    setActionBusy(true); setActionError(""); setActionNotice(null);
    try {
      const revision = await flush();
      if (revision === null) { setActionError("下書きを保存できないため停止操作を続けられません。"); return; }
      const response = await writeApi<GuideResponse>(`/write/api/guides/${encodeURIComponent(guide.id)}/publication`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedRevision: revision }) });
      adoptGuide(response.guide);
      setActionNotice({ message: "公開を停止しました。下書きは残っています。" });
    } catch (error) {
      if (error instanceof WriteApiError && error.kind === "conflict") queue.freezeConflict();
      setActionError("公開を停止できませんでした。別の画面で先に更新されていないか、上の案内を確かめてください。");
    }
    finally { setActionBusy(false); }
  };
  /** 競合のあとの2つの選択のどちらも、先に最新の記事を読み、何が置き換わるかを確認で見せる。 */
  const askConflict = async (choice: "keep-mine" | "use-latest") => {
    setActionError("");
    try {
      setServerLatest((await writeApi<GuideResponse>(`/write/api/guides/${encodeURIComponent(guide.id)}`)).guide);
      setConflictAsk(choice);
    } catch { setActionError("最新の記事を読み込めませんでした。通信を確かめて、もう一度お試しください。"); }
  };
  /** 自分の入力を残す：最新の版を起点にして、このタブの入力を保存し直す（別の画面の内容は置き換わる）。 */
  const keepMine = () => {
    const latest = serverLatest;
    if (!latest) return;
    // 公開後に変えられない項目（記事のURL）は最新の値にする。そのまま送ると、保存が断られ続けて抜け出せない。
    const { draft: merged } = draftOnLatest(draftRef.current, latest);
    draftRef.current = merged; setDraft(merged);
    setGuide(latest);
    const next = createQueue(latest.id, merged, draftOf(latest), latest.revision, setGuide, setAutosave);
    setQueue(next);
    next.update(merged);
    void next.flush();
  };
  const copyLocal = async () => {
    try { await navigator.clipboard.writeText(`${draft.title}\n\n${draft.content.markdown}`); setCopyNotice({ ok: true, message: "このタブの題名と本文をコピーしました。" }); }
    catch { setCopyNotice({ ok: false, message: "コピーできませんでした。本文を選択してコピーしてください。" }); }
  };
  const hasPendingInput = () => Boolean(queue.state.dirty || queue.state.phase === "saving" || mediaBusy || bodyInvalid || authorInvalid);
  const confirmNavigation = (event: React.MouseEvent) => {
    if (hasPendingInput() && !window.confirm("未保存の入力があります。この画面から移動しますか？")) event.preventDefault();
  };
  const setAuthor = (field: "name" | "role" | "bio", value: string) => {
    const next = { ...authorFields, [field]: value };
    setAuthorFields(next);
    const values = [next.name.trim(), next.role.trim(), next.bio.trim()];
    if (values.every((item) => item === "")) {
      const current = draftRef.current.content;
      const content = { markdown: current.markdown, language: current.language ?? ("en" as const), ...(current.checkedOn === undefined ? {} : { checkedOn: current.checkedOn }) };
      setAuthorInvalid(false); patchDraft({ content }); return;
    }
    if (values.some((item) => item === "")) { setAuthorInvalid(true); return; }
    setAuthorInvalid(false); patchDraft({ content: { ...draftRef.current.content, author: next } });
  };
  const toggleProduct = (product: WriteProductChoice, selected: boolean) => {
    const current = draftRef.current.draftProductLinks;
    patchDraft({ draftProductLinks: selected ? [...current, { providerId: product.providerId, productId: product.id }].slice(0, 3) : current.filter((link) => link.productId !== product.id || link.providerId !== product.providerId) });
  };
  const unavailableProductLinks = draft.draftProductLinks.filter((link) => !products.some((product) => product.id === link.productId && product.providerId === link.providerId));
  const removeUnavailableProductLink = (link: WriteDraft["draftProductLinks"][number]) => {
    patchDraft({ draftProductLinks: draftRef.current.draftProductLinks.filter((current) => current.productId !== link.productId || current.providerId !== link.providerId) });
  };

  const completedRequirements = requirements.filter((requirement) => requirement.ok).length;
  const allChecked = missingRequirements.length === 0;
  /** 取り消しの確認に出す、この写真の使われ方（#870）。 */
  const impactOf = (assetId: string) => photoImpact({ markdown: draftRef.current.content.markdown, cover: draftRef.current.cover, assetId, published: guide.status === "PUBLISHED" });
  const listPath = experience ? `/write?experience=${encodeURIComponent(experience)}` : "/write";
  const writerBlocked = guide.subject.kind === "WRITER" && chrome.writerStatus !== "authorized";
  return <WriteWorkspace chrome={chrome} current={guide} onNavigate={confirmNavigation} writePath={listPath}>
    <main id="main" className="write-editor-page">
      <header className="write-editor-header">
        <div className="write-editor-title"><Link href={listPath} onClick={confirmNavigation} className="write-editor-back"><HostIcon name="chevronLeft" outline className="size-[18px]" /><span>記事</span></Link><b lang={japanese ? "ja" : "en"}>{draft.title || "無題の記事"}</b></div>
        <div className="write-status-group"><span className="write-publication-status">{writeStatusLabel(guide)}</span><span className={`write-save-status write-save-${autosave.phase}`} role="status" aria-live="polite">{saveLabel(autosave)}</span></div>
        <div className="write-header-actions"><button type="button" className={`${hostActionClass("outline", { small: true })} disabled:opacity-55`} disabled={actionBusy || mediaBusy} onClick={() => void preview()}>プレビュー</button><button ref={publishButton} type="button" className={`${quietPublish ? hostActionClass("outline", { small: true }) : hostActionClass("primary")} disabled:opacity-55`} disabled={actionBusy || mediaBusy || writerBlocked || guide.status === "OPS_STOPPED"} onClick={() => setPublishOpen(true)}>{guide.status === "PUBLISHED" ? (publishedChanged ? "変更を公開" : "公開設定") : guide.status === "STOPPED" ? "再公開" : "公開する"}</button>{guide.status === "PUBLISHED" ? <WriteMoreMenu disabled={actionBusy || writerBlocked} onStop={() => setStopAsk(true)} /> : null}</div>
      </header>

      {guide.status === "PUBLISHED" ? <aside className="write-public-bar"><span>{guide.currentPublication?.visibility === "UNLISTED" ? `公開URL（${WRITE_STATE_WORDS.unlisted}）` : "公開URL"}</span><a href={publicPath} target="_blank" rel="noreferrer">{publicPath}</a>{publishedChanged ? <b>未公開の変更があります。</b> : <span>公開内容は最新です。</span>}</aside> : null}
      {guide.status === "OPS_STOPPED" ? <aside className="write-ops-stop" role="alert"><b>運営により公開が停止されています。再公開はできません。</b><p>{guide.opsStopReason ?? "停止理由は運営へお問い合わせください。"}</p>{guide.opsStopContact ? <p>連絡先: {guide.opsStopContact}</p> : null}</aside> : null}
      {writerBlocked ? <aside className="write-alert" role="alert">{chrome.writerStatus === "revoked" ? "記事ライター権限が取り消されています。保存・公開・停止はできません。" : "記事ライター権限を現在確認できません。保存・公開・停止は再開までできません。"} このタブの入力と保存済み下書きは残ります。</aside> : null}
      {autosave.phase === "failed" ? <aside className="write-alert" role="alert">通信できず保存できませんでした。入力はこのタブに残っています。オンライン復帰後に自動再試行します。<button type="button" onClick={() => void queue.retry()}>今すぐ再試行</button></aside> : null}
      {autosave.phase === "signed-out" ? <aside className="write-alert" role="alert">ログインの有効期限が切れました。編集内容はこのタブに残っています。<a href={`/host/auth/write-bridge?returnTo=${encodeURIComponent(`/write/${guide.id}`)}`} target="_blank" rel="noreferrer">別タブで再ログイン</a><button type="button" onClick={() => void queue.retry()}>再ログイン後に保存を再試行</button></aside> : null}
      {autosave.phase === "conflict" ? <aside className="write-alert write-conflict" role="alert"><b>別の画面で、この記事が先に更新されました。</b><p>自動保存を止めています。このタブの入力は消えていません。どちらを使うか選んでください。</p><div className="write-conflict-actions"><button type="button" onClick={() => void askConflict("keep-mine")}>自分の入力を残す</button><button type="button" onClick={() => void askConflict("use-latest")}>最新にする</button><button type="button" onClick={() => void copyLocal()}>題名と本文をコピー</button></div>{copyNotice ? <p role="status" className={copyNotice.ok ? "write-conflict-copied" : undefined}>{copyNotice.message}</p> : null}</aside> : null}
      {autosave.phase === "guide-link-unavailable" ? <aside className="write-alert" role="alert">現在は関連付けられない体験があります。「関連する体験」で解除すると、このタブの入力を保存できます。</aside> : null}
      {autosave.phase === "permission-denied" && !writerBlocked ? <aside className="write-alert" role="alert">記事ライター権限が取り消されたため、自動保存を停止しました。このタブの入力と保存済み下書きは残っています。</aside> : null}
      {actionError ? <p className="write-action-error" role="alert">{actionError}{fixButton}</p> : null}
      {actionNotice ? <p className="write-action-notice" role="status">{actionNotice.message}{actionNotice.url ? <> <a href={actionNotice.url} target="_blank" rel="noreferrer">公開ページを見る</a></> : null}</p> : null}
      {!categoriesAvailable || !assetsAvailable || !productsAvailable ? <p className="write-auxiliary-warning" role="status">一部の設定を読み込めませんでした。本文の編集は続けられます。読み込めない設定は変更できません。</p> : null}

      <nav className="write-mobile-tabs" aria-label="記事編集の表示"><button type="button" aria-current={mobileTab === "body" ? "page" : undefined} onClick={() => setMobileTab("body")}>本文</button><button type="button" aria-current={mobileTab === "settings" ? "page" : undefined} onClick={() => setMobileTab("settings")}>設定</button><button type="button" aria-current={mobileTab === "checks" ? "page" : undefined} onClick={() => setMobileTab("checks")}>チェック</button></nav>
      <div className="write-editor-grid">
        <article className={`write-rail write-mobile-pane ${mobileTab === "body" ? "write-mobile-pane-active" : ""}`}>
          <p className="write-language-note">{japanese ? "この記事は日本語で書きます。日本語サイトの「読みもの」に出て、英語サイトには出ません。" : "公開する記事は英語で書きます。日本語のメモは下書きのまま保存できます。"}</p>
          <label className="write-title-label" htmlFor="write-title">タイトル</label>
          <textarea ref={titleRef} id="write-title" lang={japanese ? "ja" : "en"} className="write-title-input" rows={2} maxLength={110} disabled={actionBusy} value={draft.title} placeholder={japanese ? "読んでほしい話を、ひとつ" : "A story worth sharing"} onCompositionStart={() => composition(true)} onCompositionEnd={() => composition(false)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault(); }} onChange={(event) => patchDraft({ title: event.target.value.replace(/\s*[\r\n]+\s*/g, " ") })} />
          <section className="write-cover-section" aria-label="カバー写真">
            {draft.cover ? <div className="write-cover-selected"><img src={`/write/api/guides/${encodeURIComponent(guide.id)}/media/${encodeURIComponent(draft.cover.assetId)}`} alt={draft.cover.alt} /><p>{draft.cover.alt.trim() ? "写真の説明あり" : "写真の説明なし"} · {draft.cover.credit || "クレジット未設定"} · {draft.cover.webConfirmed ? "掲載許諾確認済み" : "掲載許諾未確認"}</p></div> : null}
            <details ref={coverDetailsRef} className="write-cover-details"><summary>{draft.cover ? "カバー写真を編集" : "カバー写真を追加"}</summary><fieldset ref={coverRef} disabled={actionBusy || !assetsAvailable}><legend className="sr-only">カバー写真（任意）</legend>{assetsAvailable ? <WriteCoverField articleId={guide.id} cover={draft.cover} language={japanese ? "ja" : "en"} impactOf={impactOf} initialAssets={assets} onChange={(cover) => patchDraft({ cover })} onBusy={media} beforeRevisionMutation={flush} onRevoked={adoptGuide} onConflict={() => queue.freezeConflict()} hidePreview /> : <p className="write-help">写真を読み込めないため、現在のカバーを保持して操作を停止しています。</p>}</fieldset></details>
          </section>
          {initialDocument ? <><WriteRichTextEditor articleId={guide.id} language={japanese ? "ja" : "en"} initialContent={initialDocument} initialMarkdown={initialGuide.content.markdown} initialAssets={assets} onAssetsChange={setBodyAssets} impactOf={impactOf} revokedAssetId={revokedAssetId} disabled={autosave.phase === "conflict" || actionBusy} onCompositionChange={composition} onChange={(markdown) => { if (markdown !== draftRef.current.content.markdown) patchDraft({ content: { ...draftRef.current.content, markdown } }); }} onMediaBusyChange={media} onValidationError={setBodyInvalid} beforeRevisionMutation={flush} onRevoked={adoptGuide} onConflict={() => queue.freezeConflict()} />{bodyInvalid ? <p className="write-error" role="alert">{bodyInvalid} 入力はこのタブに残っています。</p> : null}</> : <section className="write-unsupported" role="note"><h2>この本文は、この画面では開けません</h2><p>{bodyProblem ?? "この本文には、この画面で安全に扱えない書き方があります。"}本文はそのまま残っています。設定だけ保存しても、本文は変わりません。直したいときは、<HostContactLink />から、この記事の名前を添えてお知らせください。</p><textarea readOnly value={draft.content.markdown} aria-label="記事本文（そのまま）" /></section>}
        </article>

        <aside className="write-right-rail">
        <section className={`write-check-rail write-mobile-pane ${mobileTab === "checks" ? "write-mobile-pane-active" : ""}`} aria-labelledby="write-check-title">{allChecked && !checksOpen
          ? <div className="write-check-panel write-check-done"><h2 id="write-check-title">公開前チェック</h2><span><b>{completedRequirements} / {requirements.length}</b> すべて済み</span><button type="button" aria-expanded="false" onClick={() => setChecksOpen(true)}>開く</button></div>
          : <div className="write-check-panel"><div className="write-check-heading"><h2 id="write-check-title">公開前チェック</h2><span>{completedRequirements} / {requirements.length}</span>{allChecked ? <button type="button" aria-expanded="true" onClick={() => setChecksOpen(false)}>たたむ</button> : null}</div><progress aria-label="公開前チェックの完了数" value={completedRequirements} max={requirements.length}>{completedRequirements} / {requirements.length}</progress><ul>{requirements.map((requirement) => <li key={requirement.id} className={requirement.ok ? "write-requirement-ok" : "write-requirement-missing"}><span><b>{requirement.ok ? "完了" : "不足"}</b>{requirement.label}</span>{!requirement.ok ? <button type="button" onClick={() => fixRequirement(requirement.id)}>直す</button> : null}</li>)}</ul></div>}</section>

        <section className={`write-settings-rail write-mobile-pane ${mobileTab === "settings" ? "write-mobile-pane-active" : ""}`}>
          <section className="write-settings-panel" aria-labelledby="write-settings-title"><h2 id="write-settings-title">記事の設定</h2><fieldset disabled={actionBusy} className="write-settings-fields"><legend className="sr-only">記事の設定項目</legend>
            <details ref={basicDetailsRef} open><summary>基本情報</summary><div><label>カテゴリ<select ref={categoryRef} disabled={!categoriesAvailable} value={draft.categorySlug ?? ""} onChange={(event) => patchDraft({ categorySlug: event.target.value || undefined })}><option value="">選択してください</option>{!categoriesAvailable && draft.categorySlug ? <option value={draft.categorySlug}>{draft.categorySlug}</option> : null}{categories.map((category) => <option key={category.slug} value={category.slug}>{category.labelJa} / {category.labelEn}</option>)}</select>{!categoriesAvailable ? <span className="write-help">カテゴリを読み込めないため変更できません。</span> : null}</label><label>記事URL<input ref={slugRef} value={draft.slug} readOnly={guide.status !== "DRAFT"} maxLength={160} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" onChange={(event) => patchDraft({ slug: event.target.value.toLowerCase() })} />{guide.status !== "DRAFT" ? <span className="write-help">初回公開後のURLは変更できません。</span> : null}</label><label>短い紹介（任意）<textarea ref={descriptionRef} value={draft.description} maxLength={160} rows={3} onChange={(event) => patchDraft({ description: event.target.value })} /></label></div></details>
            <details ref={authorDetailsRef}><summary>著者</summary><div><p className="write-help">非公開のログインメールは使いません。読者に見せる情報だけを入力してください。</p><label>名前<input ref={authorRef} maxLength={120} value={authorFields.name} onChange={(event) => setAuthor("name", event.target.value)} /></label><label>肩書き<input maxLength={160} value={authorFields.role} onChange={(event) => setAuthor("role", event.target.value)} /></label><label>紹介<textarea maxLength={500} rows={3} value={authorFields.bio} onChange={(event) => setAuthor("bio", event.target.value)} /></label>{authorInvalid ? <p className="write-error" role="alert">著者の3項目をすべて入力すると保存します。入力はこのタブに残っています。</p> : null}</div></details>
            <details ref={relatedDetailsRef}><summary>関連する体験</summary><div>
              {unavailableProductLinks.length ? <div className="write-help"><p>{productsAvailable ? "公開中の一覧または現在の権限で確認できない関連体験があります。" : "関連する体験を読み込めていません。保存済みの関連付けは解除できます。"}本文を保存できるよう、必要に応じて解除してください。</p>{unavailableProductLinks.map((link) => <p key={`${link.providerId}:${link.productId}`}><span>利用できない関連体験</span> <button type="button" onClick={() => removeUnavailableProductLink(link)}>関連を解除</button></p>)}</div> : null}
              {!productsAvailable ? <p className="write-help">新しい関連体験を読み込めないため追加できません。</p> : products.length ? products.map((product) => <label key={`${product.providerId}:${product.id}`} className="write-check"><input type="checkbox" checked={draft.draftProductLinks.some((link) => link.productId === product.id && link.providerId === product.providerId)} disabled={!draft.draftProductLinks.some((link) => link.productId === product.id && link.providerId === product.providerId) && draft.draftProductLinks.length >= 3} onChange={(event) => toggleProduct(product, event.target.checked)} />{product.title}</label>) : <p className="write-help">関連付けられる公開中の体験はありません。記事だけでも公開できます。</p>}
            </div></details>
          </fieldset></section>
        </section>
        </aside>
      </div>

      <dialog ref={publishDialog} className="write-modal write-publish-sheet" aria-labelledby="write-publish-title" onCancel={(event) => { if (actionBusy) event.preventDefault(); else setPublishOpen(false); }} onClose={() => { setPublishOpen(false); publishButton.current?.focus(); }}>
        <h2 id="write-publish-title">記事を公開</h2>
        {missingRequirements.length ? <><p>公開前に次の項目を整えてください。</p><ul>{missingRequirements.map((requirement, index) => <li key={requirement.id}><span>{requirement.label}</span><button autoFocus={index === 0} type="button" onClick={() => fixRequirement(requirement.id)}>直す</button></li>)}</ul></> : <p>保存を完了してから、この記事を公開します。</p>}
        <fieldset><legend>公開範囲</legend><label className="write-check"><input autoFocus={!missingRequirements.length} type="radio" name="visibility" checked={visibility === "PUBLIC"} onChange={() => setVisibility("PUBLIC")} />公開（一覧・検索に表示）</label><label className="write-check"><input type="radio" name="visibility" checked={visibility === "UNLISTED"} onChange={() => setVisibility("UNLISTED")} />{WRITE_STATE_WORDS.unlisted}（一覧・検索には出ません）</label></fieldset>
        {actionError ? <p className="write-error" role="alert">{actionError}{fixButton}</p> : null}
        <div className="write-modal-actions"><button type="button" disabled={actionBusy} onClick={() => setPublishOpen(false)}>閉じる</button><button type="button" className={`${hostActionClass("primary")} disabled:opacity-55`} disabled={Boolean(missingRequirements.length) || actionBusy || mediaBusy} onClick={() => void publish()}>{actionBusy ? "処理中…" : guide.status === "PUBLISHED" ? "変更を公開" : "公開する"}</button></div>
      </dialog>
      {stopAsk ? <WriteStopDialog onConfirm={() => void stop()} onClose={() => setStopAsk(false)} /> : null}
      {conflictAsk && serverLatest ? <WriteConflictDialog choice={conflictAsk} latest={serverLatest} adopted={conflictAsk === "keep-mine" ? draftOnLatest(draft, serverLatest).adopted : []} onConfirm={() => { if (conflictAsk === "keep-mine") keepMine(); else onUseLatest(serverLatest); }} onClose={() => setConflictAsk(null)} /> : null}
    </main>
  </WriteWorkspace>;
}
