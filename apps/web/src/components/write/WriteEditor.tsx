/* eslint-disable @next/next/no-img-element -- private authenticated cover preview */
"use client";

import type { JSONContent } from "@tiptap/core";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { HostContactLink } from "@/components/host/HostContactLink";
import { WriteApiError, writeApi, type GuideResponse } from "@/lib/write/api";
import { type AutosaveState } from "@/lib/write/autosave";
import { createWriteSaveQueue } from "@/lib/write/save-queue";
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
import { openWriteBody, photoAltFor } from "@/lib/write/document";
import { writeCategoryLabel, writeLanguageLocked, type WriteLanguage } from "@/lib/write/language";
import { assignPublicationSlug, publicationSlug } from "@/lib/write/guide-slug";
import { draftHasInput, guideSaver, isUnsavedGuide } from "@/lib/write/new-article";
import { WriteCoverField } from "./WriteCoverField";
import { WriteConflictDialog, WriteStopDialog } from "./WriteDialogs";
import { WriteLanguageBar } from "./WriteLanguageBar";
import { WriteBottomBar } from "./WriteBottomBar";

import { WriteRichTextEditor } from "./WriteRichTextEditor";
import { WriteSettingsPanel } from "./WriteSettingsPanel";
import { WritePublishDialog } from "./WritePublishDialog";
import { WriteTopBar, type WritePrimary } from "./WriteTopBar";
import type { WriteMenuItems } from "./WriteMoreMenu";
import { useIsNarrow } from "./use-narrow";
import { articleStatus } from "./write-list-model";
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

/** 保存の待ち行列。別の画面との競合のあとに「自分の入力を残す」を選ぶと、最新の版を起点に作り直す（#870）。新しい記事は、最初の保存だけ作成（#927）。 */
function createQueue(guide: WriteGuide, draft: WriteDraft, onGuide: (guide: WriteGuide) => void, onState: (state: AutosaveState) => void, creation?: { readonly experience: string | null; readonly onCreated: (guide: WriteGuide) => void }) {
  const saveDraft = guideSaver({ guide, experience: creation?.experience ?? null, creating: creation !== undefined, onGuide, ...(creation ? { onCreated: creation.onCreated } : {}) });
  return createWriteSaveQueue(guide.id, draft, guide.revision === 0 ? null : draftOf(guide), guide.revision, onGuide, onState, writeApi, saveDraft);
}

function saveLabel(state: AutosaveState): string {
  // まだ何も書いていない新しい記事は、保存の状態を言わない（保存したものが無い）。
  if (state.phase === "saved" && state.revision === 0) return "";
  if (state.phase === "editing") return "編集中";
  if (state.phase === "saving") return "保存中…";
  if (state.phase === "failed") return "保存できませんでした";
  if (state.phase === "signed-out") return "ログインの更新が必要です";
  if (state.phase === "guide-link-unavailable") return "関連体験を確認してください";
  if (state.phase === "permission-denied") return "権限が取り消されています（入力は保持中）";
  if (state.phase === "conflict") return "別の画面の変更と競合しました";
  return state.savedAt ? `保存済み ${state.savedAt.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}` : "保存済み";
}

type Requirement = { readonly id: "title" | "slug" | "category" | "description" | "author" | "body" | "cover" | "confirm"; readonly label: string; readonly ok: boolean };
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
  /** 新しい記事（`revision: 0`）を最初に作ったときに呼ばれる。呼び手は URL を、作った記事のものに置き換える（#927）。 */
  readonly onCreated?: (guide: WriteGuide) => void;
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
    onUseLatest={(latest) => setSession((current) => { const body = openWriteBody(latest.content.markdown, { photoAlt: photoAltFor(latest.title, latest.content.language ?? "en") }); return { guide: latest, document: body.document, problem: body.problem, generation: current.generation + 1 }; })}
  />;
}

function WriteEditorBody({ guide: initialGuide, categories, products, assets, initialDocument, bodyProblem = null, chrome, onCreated, categoriesAvailable = true, assetsAvailable = true, productsAvailable = true, onUseLatest }: WriteEditorProps & { readonly onUseLatest: (latest: WriteGuide) => void }) {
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
  const mediaCount = useRef(0);
  const mediaWaiters = useRef<Array<() => void>>([]);
  const composing = useRef(false);
  const compositionWaiters = useRef<Array<() => void>>([]);
  const [publishOpen, setPublishOpen] = useState(false);
  /** 公開を押したときの URL の付け直しが、公開に進めない理由（#927）。次に公開を押したとき、もう一度試す。 */
  const [slugBlocked, setSlugBlocked] = useState<{ readonly message: string; readonly fix: boolean } | null>(null);
  /** 主ボタンは、PC は上の行、スマホは下の行に置く（どちらも描かれ、CSS で出し分ける）。フォーカスを戻すときは、見えている方へ。 */
  const topPrimary = useRef<HTMLButtonElement>(null);
  const bottomPrimary = useRef<HTMLButtonElement>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const narrow = useIsNarrow();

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
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const categoryRef = useRef<HTMLSelectElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const authorRef = useRef<HTMLInputElement>(null);
  const slugRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLFieldSetElement>(null);
  const relatedRef = useRef<HTMLElement>(null);

  /** 最初の入力があった（新しい記事の作成の送信を始めた）。以後の変更は、空に戻っても、そのまま保存に回す。 */
  const began = useRef(!isUnsavedGuide(initialGuide));
  const startLinks = useRef(initialGuide.draftProductLinks);
  const [queue, setQueue] = useState(() => createQueue(initialGuide, draft, setGuide, setAutosave,
    isUnsavedGuide(initialGuide) ? { experience, onCreated: (created) => onCreated?.(created) } : undefined));

  useEffect(() => () => queue.dispose(), [queue]);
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

  /** 新しい記事は、最初の入力まで保存に回さない（言語だけを替えても、本文の編集器の空の通知でも、下書きを作らない、#927）。 */
  const saveable = (next: WriteDraft) => {
    if (!began.current && draftHasInput(next, { draftProductLinks: startLinks.current })) began.current = true;
    return began.current;
  };
  const updateDraft = (next: WriteDraft, schedule = !composing.current) => {
    draftRef.current = next; setDraft(next); if (schedule && saveable(next)) queue.update(next);
  };
  const patchDraft = (patch: Partial<WriteDraft>, schedule?: boolean) => updateDraft({ ...draftRef.current, ...patch }, schedule);
  const composition = (active: boolean) => {
    composing.current = active;
    if (!active) {
      if (saveable(draftRef.current)) queue.update(draftRef.current);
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
    // 写真など、記事がサーバーにあることが先に要る操作は、まだ作っていなければ、ここで作る（#927）。
    if (!began.current) { began.current = true; queue.update(draftRef.current); }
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
  /** 押したボタンへフォーカスを戻す（PC は上の行、スマホは下の行のうち、見えている方）。 */
  const focusPrimary = () => { for (const ref of [topPrimary, bottomPrimary]) { const element = ref.current; if (element && element.offsetParent !== null) { element.focus(); return; } } };
  /** 設定の欄へ行く。狭い画面では、下から出る1枚を先に開く。公開の確認は閉じる。 */
  const goToSettings = (work: () => void) => { setPublishOpen(false); setSettingsOpen(true); afterPaneChange(work); };
  const closeSettings = () => { setSettingsOpen(false); afterPaneChange(() => settingsButton.current?.focus()); };
  const focusSetting = (field: "slug" | "category" | "description" | "author") => goToSettings(() => {
    const target = ({ slug: slugRef, category: categoryRef, description: descriptionRef, author: authorRef })[field].current;
    target?.scrollIntoView({ block: "center" }); target?.focus();
  });
  const japanese = draft.content.language === "ja";
  /** 言語を替える（#927）。題・本文・写真の説明はそのまま。カテゴリーの名・例文・文字の案内が、その言語になる。 */
  const changeLanguage = (language: WriteLanguage) => { if (language !== draftRef.current.content.language) patchDraft({ content: { ...draftRef.current.content, language } }); };
  const requirements = useMemo<Requirement[]>(() => {
    const confirmOk = !/\[CONFIRM:/i.test(`${draft.title}\n${draft.description}\n${draft.content.markdown}`);
    return [
      { id: "title", label: japanese ? "日本語の記事タイトル" : "英語の記事タイトル", ok: Boolean(draft.title.trim() && (japanese ? JAPANESE_LETTER.test(draft.title) : /[A-Za-z]/.test(draft.title) && !NON_LATIN_LETTER.test(draft.title))) },
      { id: "slug", label: "半角英数字とハイフンのURL", ok: /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draft.slug) },
      { id: "category", label: "カテゴリー", ok: Boolean(draft.categorySlug) },
      { id: "description", label: japanese ? "短い紹介（または空欄）" : "英語の短い紹介（または空欄）", ok: japanese || !draft.description || !NON_LATIN_LETTER.test(draft.description) },
      { id: "author", label: "公開する著者名・肩書き・紹介", ok: Boolean(authorFields.name.trim() && authorFields.role.trim() && authorFields.bio.trim()) },
      { id: "body", label: japanese ? "日本語の本文と見出し" : "英語の本文と見出し", ok: Boolean(!bodyInvalid && /^##\s+\S/m.test(draft.content.markdown) && (japanese ? JAPANESE_LETTER.test(draft.content.markdown) : /[A-Za-z]/.test(draft.content.markdown) && !NON_LATIN_LETTER.test(draft.content.markdown))) },
      { id: "cover", label: "カバー写真の説明・クレジット・掲載許諾", ok: !draft.cover || Boolean(draft.cover.alt.trim() && draft.cover.credit.trim() && draft.cover.webConfirmed) },
      ...(confirmOk ? [] : [{ id: "confirm" as const, label: "確認の印を、本文からはずす", ok: false }]),
    ];
  }, [authorFields, bodyInvalid, draft, japanese]);
  const missingRequirements = requirements.filter((requirement) => !requirement.ok);
  const fixRequirement = (id: Requirement["id"]) => {
    if (id === "title") { setPublishOpen(false); setSettingsOpen(false); afterPaneChange(() => { titleRef.current?.scrollIntoView({ block: "center" }); titleRef.current?.focus(); }); return; }
    if (id === "body" || id === "confirm") { setPublishOpen(false); setSettingsOpen(false); afterPaneChange(() => { const target = document.querySelector<HTMLElement>(".write-prosemirror"); target?.scrollIntoView({ block: "center" }); target?.focus(); }); return; }
    if (id === "cover") {
      goToSettings(() => { coverRef.current?.scrollIntoView({ block: "center" }); coverRef.current?.querySelector<HTMLElement>("select, input, button")?.focus(); });
      return;
    }
    focusSetting(id);
  };
  /** 公開できなかった理由が指す欄へ行く。公開前チェックの「直す」と同じ動き（関連する体験だけは、ここから）。 */
  const fixPublishField = (field: WritePublishField) => {
    if (field !== "links") { fixRequirement(field); return; }
    goToSettings(() => { const target = relatedRef.current; target?.scrollIntoView({ block: "center" }); (target?.querySelector<HTMLElement>("input, button") ?? target)?.focus(); });
  };
  const fixButton = actionFix && actionFix.forError === actionError ? <button type="button" className="write-fix-link" onClick={() => fixPublishField(actionFix.field)}>直す</button> : null;

  /**
   * 公開を押したとき（#927）：自動で付けた URL（書き手が「記事URL」を直していないもの）は、題から付け直す。直した URL は変えない。
   * 最初の公開のあいだだけ。保存の待ち行列は通さず、使われていたら末尾に短い語を付けて1回だけやり直し、それでもだめなら公開に進ませない。
   */
  const openPublish = async () => {
    setPublishOpen(true); setSlugBlocked(null);
    if (guide.status !== "DRAFT" || isUnsavedGuide(guide)) return;
    const wanted = (current: WriteDraft) => publicationSlug({ title: current.title, slug: current.slug, id: guide.id });
    if (wanted(draftRef.current) === draftRef.current.slug) return;
    setActionBusy(true);
    try {
      const revision = await flush();
      if (revision === null) { setSlugBlocked({ message: "下書きを保存できないため、記事のURLを決められません。", fix: false }); return; }
      const current = draftRef.current;
      const slug = wanted(current);
      if (slug === current.slug) return;
      const result = await assignPublicationSlug({ guide, draft: current, revision, slug });
      if (result.ok) {
        adoptGuide(result.guide);
        draftRef.current = { ...draftRef.current, slug: result.guide.slug }; setDraft(draftRef.current);
      } else if (result.reason === "taken") setSlugBlocked({ message: "記事のURLが、ほかの記事と重なっています。「記事URL」を直してください。", fix: true });
      else if (result.reason === "conflict") {
        queue.freezeConflict();
        setSlugBlocked({ message: "別の画面で先に更新されたため、記事のURLを決められませんでした。上の案内から、このタブの入力を残すか、最新にするかを選んでください。", fix: false });
      } else setSlugBlocked({ message: "記事のURLを決められませんでした。通信を確かめて、もう一度お試しください。", fix: false });
    } finally { setActionBusy(false); }
  };
  const publishedChanged = hasSavedChangesSincePublication(guide) || autosave.dirty;
  const publicPath = guidePublicPath(guide.slug, guide.content.language);
  const preview = async () => {
    if (isUnsavedGuide(guide)) return;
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
      queueMicrotask(focusPrimary);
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
    const next = createQueue(latest, merged, setGuide, setAutosave);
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

  /** 取り消しの確認に出す、この写真の使われ方（#870）。 */
  const impactOf = (assetId: string) => photoImpact({ markdown: draftRef.current.content.markdown, cover: draftRef.current.cover, assetId, published: guide.status === "PUBLISHED" });
  const listPath = experience ? `/write?experience=${encodeURIComponent(experience)}` : "/write";
  const writerBlocked = guide.subject.kind === "WRITER" && chrome.writerStatus !== "authorized";
  const sheetOpen = narrow && settingsOpen;
  const previewDisabled = actionBusy || mediaBusy || isUnsavedGuide(guide);
  const primary: WritePrimary = guide.status === "PUBLISHED" && !publishedChanged
    ? { kind: "view", href: publicPath }
    : {
      kind: "publish", tone: "primary", onPress: () => void openPublish(),
      label: guide.status === "PUBLISHED" ? "変更を公開" : guide.status === "STOPPED" ? "もう一度公開する" : "公開する",
      disabled: actionBusy || mediaBusy || writerBlocked || guide.status === "OPS_STOPPED",
    };
  const copyPublicUrl = async () => {
    try { await navigator.clipboard.writeText(new URL(publicPath, window.location.origin).toString()); setActionError(""); setActionNotice({ message: "公開ページの URL をコピーしました。" }); }
    catch { setActionNotice(null); setActionError("URL をコピーできませんでした。公開ページを開いて、アドレスをコピーしてください。"); }
  };
  const menu: WriteMenuItems = {
    preview: { disabled: previewDisabled, onPress: () => void preview() },
    ...(guide.status === "PUBLISHED" ? {
      copyUrl: { onPress: () => void copyPublicUrl() },
      visibility: { value: guide.currentPublication?.visibility === "UNLISTED" ? WRITE_STATE_WORDS.unlisted : "だれでも", disabled: actionBusy || writerBlocked, onPress: () => void openPublish() },
      stop: { disabled: actionBusy || writerBlocked, onPress: () => setStopAsk(true) },
    } : {}),
  };
  const categoryLabel = categories.find((category) => category.slug === draft.categorySlug);
  const coverUrl = draft.cover ? `/write/api/guides/${encodeURIComponent(guide.id)}/media/${encodeURIComponent(draft.cover.assetId)}` : null;
  return <WriteWorkspace chrome={chrome} current={guide} onNavigate={confirmNavigation} writePath={listPath} bare>
    <main id="main" className="write-editor-page">
      <WriteTopBar
        listPath={listPath} onBack={confirmNavigation} statusLabel={writeStatusLabel(guide)} tone={articleStatus(guide).tone} saveLabel={saveLabel(autosave)} savePhase={autosave.phase}
        onPreview={() => void preview()} previewDisabled={previewDisabled} primary={primary} primaryRef={topPrimary} menu={menu}
        onOpenSettings={() => setSettingsOpen(true)} settingsRef={settingsButton} inert={sheetOpen}
      />


      <div className="write-alerts" inert={sheetOpen}>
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
      </div>

      <div className="write-editor-grid">
        <article className="write-center" inert={sheetOpen}>
          <WriteLanguageBar guide={guide} language={draft.content.language} locked={writeLanguageLocked(guide)} disabled={actionBusy} onChange={changeLanguage}
            canCreate={guide.revision > 0 && !writerBlocked && autosave.phase !== "conflict"} translationAvailable={chrome.translationAvailable ?? false}
            beforeCreate={async () => (await flush()) !== null} onNavigate={confirmNavigation} />
          <label className="sr-only" htmlFor="write-title">タイトル</label>

          <textarea ref={titleRef} id="write-title" lang={japanese ? "ja" : "en"} className="write-title-input" rows={2} maxLength={110} disabled={actionBusy} value={draft.title} placeholder={japanese ? "読んでほしい話を、ひとつ" : "A story worth sharing"} onCompositionStart={() => composition(true)} onCompositionEnd={() => composition(false)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault(); }} onChange={(event) => patchDraft({ title: event.target.value.replace(/\s*[\r\n]+\s*/g, " ") })} />
          {initialDocument ? <><WriteRichTextEditor articleId={guide.id} language={japanese ? "ja" : "en"} initialContent={initialDocument} initialMarkdown={initialGuide.content.markdown} photoAlt={photoAltFor(draft.title, draft.content.language ?? "en")} impactOf={impactOf} revokedAssetId={revokedAssetId} disabled={autosave.phase === "conflict" || actionBusy} onCompositionChange={composition} onChange={(markdown) => { if (markdown !== draftRef.current.content.markdown) patchDraft({ content: { ...draftRef.current.content, markdown } }); }} onMediaBusyChange={media} onValidationError={setBodyInvalid} beforeRevisionMutation={flush} onRevoked={adoptGuide} onConflict={() => queue.freezeConflict()} />{bodyInvalid ? <p className="write-error" role="alert">{bodyInvalid} 入力はこのタブに残っています。</p> : null}</> : <section className="write-unsupported" role="note"><h2>この本文は、この画面では開けません</h2><p>{bodyProblem ?? "この本文には、この画面で安全に扱えない書き方があります。"}本文はそのまま残っています。設定だけ保存しても、本文は変わりません。直したいときは、<HostContactLink />から、この記事の名前を添えてお知らせください。</p><textarea readOnly value={draft.content.markdown} aria-label="記事本文（そのまま）" /></section>}
        </article>

        <WriteSettingsPanel
          open={settingsOpen} onClose={closeSettings} busy={actionBusy} draft={draft} categories={categories} categoriesAvailable={categoriesAvailable}
          cover={<>
            {draft.cover ? <div className="write-cover-selected"><img src={coverUrl ?? ""} alt={draft.cover.alt} /><p>{draft.cover.alt.trim() ? "写真の説明あり" : "写真の説明なし"} · {draft.cover.credit || "クレジット未設定"} · {draft.cover.webConfirmed ? "掲載許諾確認済み" : "掲載許諾未確認"}</p></div> : null}
            <fieldset ref={coverRef} disabled={actionBusy || !assetsAvailable}><legend className="sr-only">カバー写真（任意）</legend>{assetsAvailable ? <WriteCoverField articleId={guide.id} cover={draft.cover} language={japanese ? "ja" : "en"} impactOf={impactOf} initialAssets={assets} onChange={(cover) => patchDraft({ cover })} onBusy={media} beforeRevisionMutation={flush} onRevoked={adoptGuide} onConflict={() => queue.freezeConflict()} hidePreview /> : <p className="write-help">写真を読み込めないため、現在のカバーを保持して操作を停止しています。</p>}</fieldset>
          </>}
          categoryRef={categoryRef} onCategory={(categorySlug) => patchDraft({ categorySlug })} descriptionRef={descriptionRef} onDescription={(description) => patchDraft({ description })}
          author={authorFields} authorRef={authorRef} authorInvalid={authorInvalid} onAuthor={setAuthor}
          products={products} productsAvailable={productsAvailable} onToggleProduct={toggleProduct} unavailableLinks={unavailableProductLinks} onRemoveLink={removeUnavailableProductLink} relatedRef={relatedRef}
          slugEditable={guide.status === "DRAFT"} slugRef={slugRef} onSlug={(slug) => patchDraft({ slug })}
        />
      </div>

      <WriteBottomBar primary={primary} primaryRef={bottomPrimary} onPreview={() => void preview()} previewDisabled={previewDisabled} inert={sheetOpen} />

      <WritePublishDialog
        open={publishOpen} onClose={() => setPublishOpen(false)} onClosed={focusPrimary} busy={actionBusy} publishing={mediaBusy} published={guide.status === "PUBLISHED"}
        missing={missingRequirements} onFix={(id) => fixRequirement(id as Requirement["id"])} language={japanese ? "ja" : "en"} visibility={visibility} onVisibility={setVisibility}
        preview={{ title: draft.title, category: categoryLabel ? (japanese ? categoryLabel.labelJa : categoryLabel.labelEn) : null, coverUrl, coverAlt: draft.cover?.alt ?? "" }}
        error={<>{slugBlocked ? <p className="write-error" role="alert">{slugBlocked.message}{slugBlocked.fix ? <button type="button" className="write-fix-link" onClick={() => fixRequirement("slug")}>直す</button> : null}</p> : null}{actionError ? <p className="write-error" role="alert">{actionError}{fixButton}</p> : null}</>} onPublish={() => void publish()}
        urlText={guide.status === "DRAFT" ? guidePublicPath(draft.slug, draft.content.language) : undefined} onChangeUrl={() => fixRequirement("slug")}
      />

      {stopAsk ? <WriteStopDialog onConfirm={() => void stop()} onClose={() => setStopAsk(false)} /> : null}
      {conflictAsk && serverLatest ? <WriteConflictDialog choice={conflictAsk} latest={serverLatest} adopted={conflictAsk === "keep-mine" ? draftOnLatest(draft, serverLatest).adopted : []} onConfirm={() => { if (conflictAsk === "keep-mine") keepMine(); else onUseLatest(serverLatest); }} onClose={() => setConflictAsk(null)} /> : null}
    </main>
  </WriteWorkspace>;
}
