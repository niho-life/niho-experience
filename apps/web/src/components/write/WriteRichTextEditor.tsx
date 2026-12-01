/* eslint-disable @next/next/no-img-element -- authenticated private media cannot use the public image optimizer */
"use client";

import { hostActionClass } from "@/components/host/host-ui";
import { Fragment, Slice } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { Node, type Editor, type JSONContent } from "@tiptap/core";
import { ListItem } from "@tiptap/extension-list";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useRef, useState } from "react";
import { WriteApiError, writeApi, type GuideResponse } from "@/lib/write/api";
import type { WriteMediaAsset } from "@/lib/write/client-types";
import { hasEmptyPhotoAlt, legacyPhotoCount, UnsupportedWriteContentError, writeDocumentToMarkdown, writeLinkHref } from "@/lib/write/document";
import { toggleTextMark, WriteKeyboard } from "@/lib/write/keyboard";
import { WriteRevokePhotoDialog } from "./WriteDialogs";
import type { PhotoImpact } from "./write-photo-impact";
import { GuideConfirm, GuideNote, WriteTable, WriteTableCell, WriteTableHeader, WriteTableRow, WriteTrailingParagraph } from "./write-nodes";

/** store は、記事専用の写真だけを受け付ける（旧形式＝URL の写真がある下書きは保存を断る）。何が足りないかを先に言う。 */
const LEGACY_PHOTO_MESSAGE = "旧形式（URL）の写真が残っています。この写真が本文にある間は、保存できません。写真を選んで「写真」から記事専用の写真に入れ替えるか、写真をはずしてください。";
const PHOTO_TYPES = ["image/jpeg", "image/png"];
const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
const PHOTO_MAX_COUNT = 10;

function bodyProblemMessage(error: unknown): string {
  return error instanceof UnsupportedWriteContentError ? error.message : "本文を保存できる形に直してください。";
}

/** 選んでいる所を含む表の、行・列の数と、いまの行（見出しの行は 0）。 */
function tableAt(editor: Editor): { rows: number; columns: number; row: number } | null {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type.name === "table") return { rows: node.childCount, columns: node.firstChild?.childCount ?? 0, row: $from.index(depth) };
  }
  return null;
}

/** 写真を入れられる、いちばん外側の段落の切れ目（表・囲み・リストの中には入れない）。 */
function placePhoto(editor: Editor, at: number, node: JSONContent): number {
  const { state } = editor;
  const photo = state.schema.nodeFromJSON(node);
  const $at = state.doc.resolve(Math.max(0, Math.min(at, state.doc.content.size)));
  let transaction = state.tr;
  let next: number;
  if ($at.depth >= 1) {
    const top = $at.node(1);
    if (top.type.name === "paragraph" && top.content.size === 0) {
      next = $at.before(1) + photo.nodeSize;
      transaction = transaction.replaceWith($at.before(1), $at.after(1), photo);
    } else {
      const position = $at.after(1);
      next = position + photo.nodeSize;
      transaction = transaction.insert(position, photo);
    }
  } else {
    next = $at.pos + photo.nodeSize;
    transaction = transaction.insert($at.pos, photo);
  }
  editor.view.dispatch(transaction.scrollIntoView());
  return next;
}

const WriteListItem = ListItem.extend({
  addKeyboardShortcuts() {
    return { Enter: () => this.editor.commands.splitListItem(this.name), "Shift-Tab": () => this.editor.commands.liftListItem(this.name) };
  },
});

const GuideFigure = (articleId: string) => Node.create({
  name: "guideFigure",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes() { return { assetId: { default: null }, alt: { default: "" }, originalMarkdown: { default: null } }; },
  renderHTML({ HTMLAttributes }) {
    const assetId = typeof HTMLAttributes.assetId === "string" ? HTMLAttributes.assetId : null;
    const alt = typeof HTMLAttributes.alt === "string" ? HTMLAttributes.alt : "";
    if (!assetId) return ["figure", { class: "write-figure write-figure-unresolved" }, ["p", {}, "旧形式の写真です。本文を保存するには差し替えてください。"]];
    const image = ["img", { src: `/write/api/guides/${encodeURIComponent(articleId)}/media/${encodeURIComponent(assetId)}`, alt, draggable: "false" }];
    return alt.trim()
      ? ["figure", { class: "write-figure", "data-asset-id": assetId }, image, ["figcaption", {}, alt]]
      : ["figure", { class: "write-figure", "data-asset-id": assetId }, image];
  },
});

/** 道具は、記号ではなく名前を見せる（#870）。見えている文字が、そのまま読み上げの名前になる。`hint` は hover で出す補い。 */
function Tool({ label, hint, active, disabled, onClick }: { label: string; hint?: string; active?: boolean; disabled?: boolean; onClick: () => void }) {
  return <button type="button" className="write-tool" title={hint ?? label} aria-pressed={active} disabled={disabled} onClick={onClick}>{label}</button>;
}

function uploadPhoto(articleId: string, file: File, onProgress: (value: number) => void): Promise<{ asset: WriteMediaAsset }> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/write/api/guides/${encodeURIComponent(articleId)}/media`);
    request.setRequestHeader("content-type", file.type);
    request.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(Math.round(event.loaded / event.total * 100)); };
    request.onerror = () => reject(new Error("network"));
    request.onload = () => {
      if (request.status < 200 || request.status >= 300) { reject(new Error(String(request.status))); return; }
      try { resolve(JSON.parse(request.responseText) as { asset: WriteMediaAsset }); }
      catch { reject(new Error("invalid response")); }
    };
    request.send(file);
  });
}

function removeAssetFigures(editor: Editor, assetId: string) {
  const positions: number[] = [];
  editor.state.doc.descendants((node, position) => {
    if (node.type.name === "guideFigure" && String(node.attrs.assetId).toLowerCase() === assetId.toLowerCase()) positions.push(position);
  });
  let transaction = editor.state.tr;
  for (const position of positions.reverse()) transaction = transaction.delete(position, position + editor.state.doc.nodeAt(position)!.nodeSize);
  if (transaction.docChanged) editor.view.dispatch(transaction);
}

export function WriteRichTextEditor({
  articleId,
  language,
  initialContent,
  initialMarkdown,
  photoAlt,
  impactOf,
  revokedAssetId,
  disabled,
  onChange,
  onCompositionChange,
  onMediaBusyChange,
  onValidationError,
  beforeRevisionMutation,
  onRevoked,
  onConflict,
}: {
  readonly articleId: string;
  /** The article's language. The body carries it as `lang`, so an English article is shown in the English site's type (#615). */
  readonly language: "ja" | "en";
  readonly initialContent: JSONContent;
  /** 開いたときの本文（保存されている Markdown）。変えなかった本文を、書き方の違いだけで保存し直さないために、書き戻した形と照らす。 */
  readonly initialMarkdown: string;
  /** 説明が空の本文の写真に入れる説明（記事の題。題が無ければ「写真」）。保存する形が、空の説明を持てないため。 */
  readonly photoAlt: string;
  /** 取り消しの確認に出す、この写真の使われ方。 */
  readonly impactOf: (assetId: string) => PhotoImpact;
  readonly revokedAssetId?: string | null;
  readonly disabled?: boolean;
  readonly onChange: (markdown: string) => void;
  readonly onCompositionChange: (composing: boolean) => void;
  readonly onMediaBusyChange: (busy: boolean) => void;
  readonly onValidationError: (message: string | null) => void;
  readonly beforeRevisionMutation: () => Promise<number | null>;
  readonly onRevoked: (guide: GuideResponse["guide"], assetId: string) => void;
  readonly onConflict: () => void;
}) {
  const [, redraw] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  const [linkError, setLinkError] = useState("");
  const [photoOpen, setPhotoOpen] = useState(false);
  const photoOpener = useRef<HTMLButtonElement>(null);
  const [assets, setAssets] = useState<readonly WriteMediaAsset[]>([]);
  const [assetId, setAssetId] = useState("");
  const [alt, setAlt] = useState("");
  const [credit, setCredit] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [photoError, setPhotoError] = useState("");
  const [retryFile, setRetryFile] = useState<File | null>(null);
  const [revokeAsk, setRevokeAsk] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmValue, setConfirmValue] = useState("");
  const [confirmError, setConfirmError] = useState("");
  /** 貼り付け・ドラッグで写真を入れているあいだの進み具合と、入れられなかった理由。 */
  const [pasteStatus, setPasteStatus] = useState("");
  const [pasteProblems, setPasteProblems] = useState<readonly string[]>([]);
  const insertPhotosRef = useRef<(files: readonly File[], at: number) => void>(() => {});
  const insertingRef = useRef(false);
  const [baseline] = useState<string | null>(() => {
    try { return writeDocumentToMarkdown(initialContent, { photoAlt }); } catch { return null; }
  });
  const photoAltRef = useRef(photoAlt);
  const onChangeRef = useRef(onChange);
  const altLabel = language === "ja" ? "写真の説明（日本語・任意）" : "写真の説明（英語・任意）";

  const editor = useEditor({
    immediatelyRender: false,
    editable: !disabled,
    content: initialContent,
    enableInputRules: false,
    enablePasteRules: false,
    extensions: [
      StarterKit.configure({
        blockquote: false, code: false, codeBlock: false, hardBreak: false, heading: { levels: [2, 3] }, horizontalRule: false,
        listItem: false, listKeymap: false, strike: false, underline: false, trailingNode: false,
        link: { autolink: false, linkOnPaste: false, markdownLinks: false, openOnClick: false, enableClickSelection: true, isAllowedUri: (url) => Boolean(writeLinkHref(url)), HTMLAttributes: { rel: "noopener noreferrer" } },
      }),
      WriteListItem,
      WriteKeyboard,
      GuideFigure(articleId),
      WriteTable,
      WriteTableRow,
      WriteTableHeader,
      WriteTableCell,
      GuideNote,
      GuideConfirm,
      WriteTrailingParagraph,
    ],
    editorProps: {
      attributes: { class: "write-prosemirror", "aria-label": "記事本文" },
      handlePaste(view, event) {
        const plain = event.clipboardData?.getData("text/plain");
        // 画像だけ（スクリーンショット・コピーした写真）のときは、本文の写真として入れる。黙って捨てない（#923）。
        // Word・Excel・Numbers・PowerPoint などは、文と一緒に、その見た目の画像も入れてくる。文があるときは、文を貼る。
        const images = [...(event.clipboardData?.files ?? [])].filter((file) => file.type.startsWith("image/"));
        if (images.length && !plain?.trim()) { event.preventDefault(); insertPhotosRef.current(images, view.state.selection.from); return true; }
        if (plain === undefined) return false;
        event.preventDefault();
        const value = plain.replace(/\r\n?/g, "\n");
        // 表のセルとリストの項目は、段落をひとつしか持てない。行は、空白ひとつでつなぐ（公開ページが折り返した行を読むのと同じ）。
        const { $from } = view.state.selection;
        const single = Array.from({ length: $from.depth + 1 }, (_, depth) => $from.node(depth).type.name).some((name) => ["tableCell", "tableHeader", "listItem"].includes(name));
        if (single || !value.includes("\n")) { view.dispatch(view.state.tr.insertText(single ? value.replace(/\n+/g, " ") : value).scrollIntoView()); return true; }
        const paragraphs = value.split("\n").map((line) => view.state.schema.nodes.paragraph!.create(null, line ? view.state.schema.text(line) : undefined));
        view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.fromArray(paragraphs), 0, 0)).scrollIntoView());
        return true;
      },
      handleDrop(view, event, _slice, moved) {
        if (moved) return false;
        const files = [...(event.dataTransfer?.files ?? [])];
        if (!files.length) return false;
        event.preventDefault();
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? view.state.selection.from;
        insertPhotosRef.current(files, at);
        return true;
      },
      handleDOMEvents: {
        compositionstart: () => { onCompositionChange(true); return false; },
        compositionend: () => { onCompositionChange(false); return false; },
      },
    },
    onUpdate: ({ editor: current }) => {
      redraw((value) => value + 1);
      try {
        const document = current.getJSON();
        const markdown = writeDocumentToMarkdown(document, { photoAlt: photoAltRef.current });
        if (legacyPhotoCount(document) > 0) { onValidationError(LEGACY_PHOTO_MESSAGE); return; }
        onValidationError(null);
        // 書き戻した形が、開いたときの形と同じなら、保存されている本文のまま。書き方の違い（表の区切り・空白）だけでは、保存し直さない。
        onChange(markdown === baseline ? initialMarkdown : markdown);
      } catch (error) { onValidationError(bodyProblemMessage(error)); }
    },
    onSelectionUpdate: () => redraw((value) => value + 1),
  });

  // setEditable emits an update by default, which would save an untouched article.
  useEffect(() => { editor?.setEditable(!disabled, false); }, [editor, disabled]);
  useEffect(() => { if (editor && revokedAssetId) removeAssetFigures(editor, revokedAssetId); }, [editor, revokedAssetId]);
  useEffect(() => { onChangeRef.current = onChange; });
  // 題を直したら、説明が空の写真は、新しい題を使う（本文を書き直さなくても、保存する Markdown が追いつく）。
  useEffect(() => {
    if (!editor || photoAltRef.current === photoAlt) return;
    photoAltRef.current = photoAlt;
    const document = editor.getJSON();
    if (!hasEmptyPhotoAlt(document) || legacyPhotoCount(document) > 0) return;
    try { onChangeRef.current(writeDocumentToMarkdown(document, { photoAlt })); } catch { /* 本文に直すところがあるときは、書き換えるときに知らせる */ }
  }, [editor, photoAlt]);

  const closePhoto = () => { if (busy) return; setPhotoOpen(false); queueMicrotask(() => photoOpener.current?.focus()); };
  const begin = () => { setBusy(true); onMediaBusyChange(true); };
  const end = () => { setBusy(false); setProgress(null); onMediaBusyChange(false); };
  const loadAssets = async () => {
    const response = await writeApi<{ assets: WriteMediaAsset[] }>(`/write/api/guides/${encodeURIComponent(articleId)}/media`);
    setAssets(response.assets);
    return response.assets;
  };
  const openPhoto = async () => {
    if (!editor || disabled || editor.isActive("listItem")) return;
    const attrs = editor.isActive("guideFigure") ? editor.getAttributes("guideFigure") : {};
    const selected = typeof attrs.assetId === "string" ? attrs.assetId : "";
    setAssetId(selected); setAlt(typeof attrs.alt === "string" ? attrs.alt : ""); setPhotoError(""); setPhotoOpen(true);
    try {
      const next = await loadAssets();
      const asset = next.find((item) => item.id === selected);
      setCredit(asset?.publicCredit ?? ""); setConfirmed(asset?.webConfirmed ?? false);
    } catch { setPhotoError("写真一覧を読み込めませんでした。"); }
  };
  const upload = async (file: File | null) => {
    if (!file || busy) return;
    if (!["image/jpeg", "image/png"].includes(file.type) || file.size > 10 * 1024 * 1024) { setPhotoError("JPEG / PNG（10MB以下）を選んでください。"); return; }
    setRetryFile(file); begin(); setPhotoError(""); setProgress(0);
    try {
      const response = await uploadPhoto(articleId, file, setProgress);
      setAssetId(response.asset.id);
      setAssets((items) => [response.asset, ...items.filter((item) => item.id !== response.asset.id)]);
      setCredit(response.asset.publicCredit ?? ""); setConfirmed(response.asset.webConfirmed); setRetryFile(null);
    } catch { setPhotoError("アップロードできませんでした。通信を確認して再試行してください。"); }
    finally { end(); }
  };
  const selectAsset = (value: string) => {
    const asset = assets.find((item) => item.id === value);
    setAssetId(value); setCredit(asset?.publicCredit ?? ""); setConfirmed(asset?.webConfirmed ?? false); setPhotoError("");
  };
  const applyPhoto = async () => {
    if (!editor || !assetId || !credit.trim() || !confirmed || busy) { setPhotoError("写真、公開クレジット、Web掲載許諾を確認してください。"); return; }
    begin(); setPhotoError("");
    try {
      await writeApi(`/write/api/guides/${encodeURIComponent(articleId)}/media/${encodeURIComponent(assetId)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ publicCredit: credit.trim(), webConfirmed: true }) });
      const attrs = { assetId, alt: alt.trim(), originalMarkdown: null };
      if (editor.isActive("guideFigure")) editor.chain().focus().updateAttributes("guideFigure", attrs).run();
      else editor.chain().focus().insertContent({ type: "guideFigure", attrs }).run();
      setPhotoOpen(false); queueMicrotask(() => photoOpener.current?.focus());
    } catch { setPhotoError("写真を配置できませんでした。もう一度お試しください。"); }
    finally { end(); }
  };
  const detach = () => {
    editor?.chain().focus().deleteSelection().run();
    setPhotoOpen(false); queueMicrotask(() => photoOpener.current?.focus());
  };
  const revoke = async () => {
    if (!editor || !assetId || busy) return;
    setBusy(true); setPhotoError("");
    let registered = false;
    try {
      const expectedRevision = await beforeRevisionMutation();
      if (expectedRevision === null) { setPhotoError("保存を完了できないため、権利を取り消せません。"); return; }
      onMediaBusyChange(true); registered = true;
      const response = await writeApi<GuideResponse>(`/write/api/guides/${encodeURIComponent(articleId)}/media/${encodeURIComponent(assetId)}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedRevision }) });
      removeAssetFigures(editor, assetId);
      onRevoked(response.guide, assetId);
      setAssets((items) => items.filter((item) => item.id !== assetId)); setAssetId("");
      setPhotoError("掲載権利を取り消しました。");
    } catch (error) {
      if (error instanceof WriteApiError && error.kind === "conflict") onConflict();
      setPhotoError("掲載権利を取り消せませんでした。最新版を確認してください。");
    }
    finally { setBusy(false); setProgress(null); if (registered) onMediaBusyChange(false); }
  };

  // ---- 表・囲み・確認の印・写真の貼り付け（#923） ----
  const inTable = Boolean(editor?.isActive("table"));
  const inNote = Boolean(editor?.isActive("guideNote"));
  const inList = Boolean(editor?.isActive("listItem"));
  const table = editor && inTable ? tableAt(editor) : null;
  /** 表・囲み・写真は、段落と同じ高さにしか入れない（リストの中・表の中・囲みの中には入れない）。 */
  const blockOk = Boolean(editor) && !disabled && !inList && !inTable && !inNote;
  const openConfirm = () => {
    if (!editor || disabled) return;
    setConfirmValue(editor.isActive("guideConfirm") ? String(editor.getAttributes("guideConfirm").value ?? "") : "");
    setConfirmError(""); setConfirmOpen(true);
  };
  const applyConfirm = () => {
    if (!editor) return;
    const value = confirmValue.replace(/\s+/g, " ").trim();
    if (!value) { setConfirmError("確かめることを入れてください。"); return; }
    if (/[[\]]/.test(value)) { setConfirmError("「[」「]」は使えません。"); return; }
    if (editor.isActive("guideConfirm")) editor.chain().focus().updateAttributes("guideConfirm", { value }).run();
    else editor.chain().focus().insertContent({ type: "guideConfirm", attrs: { value } }).run();
    setConfirmOpen(false);
  };
  const removeConfirm = () => { editor?.chain().focus().deleteSelection().run(); setConfirmOpen(false); };

  const insertPhotos = async (files: readonly File[], at: number) => {
    if (!editor || disabled) return;
    // 入れているあいだに、もう一度貼る・落とすと、2つが並んで走り、数も場所も合わなくなる。終わるまで待ってもらう。
    if (insertingRef.current) { setPasteProblems(["いま写真を入れています。終わってから、もう一度入れてください。"]); return; }
    insertingRef.current = true;
    const problems: string[] = [];
    const accepted = files.filter((file) => {
      if (!file.type.startsWith("image/")) { problems.push(`「${file.name || "ファイル"}」は写真ではありません。JPEG / PNG（10MB以下）を選んでください。`); return false; }
      if (!PHOTO_TYPES.includes(file.type)) { problems.push(`「${file.name || "画像"}」は入れられません。JPEG か PNG にしてください。`); return false; }
      if (file.size > PHOTO_MAX_BYTES) { problems.push(`「${file.name || "画像"}」は大きすぎます。10MB以下にしてください。`); return false; }
      return true;
    });
    // 1つの記事に入れられる写真の数には上限がある（store が、これを超える本文の保存を断る）。
    let existing = 0;
    editor.state.doc.descendants((node) => { if (node.type.name === "guideFigure") existing++; });
    const room = Math.max(0, PHOTO_MAX_COUNT - existing);
    if (accepted.length > room) {
      problems.push(`写真は、1つの記事に${PHOTO_MAX_COUNT}枚までです。${accepted.length - room}枚は入れられませんでした。`);
      accepted.length = room;
    }
    setPasteProblems(problems); setPasteStatus("");
    if (!accepted.length) { insertingRef.current = false; return; }
    // 入れる場所は、上の文章が書き足されても動かないように、変更のたびに写し替える。
    const place = { at };
    const follow = ({ transaction }: { transaction: Transaction }) => { if (transaction.docChanged) place.at = transaction.mapping.map(place.at); };
    editor.on("transaction", follow);
    begin();
    try {
      for (const [index, file] of accepted.entries()) {
        const label = `${index + 1}/${accepted.length}`;
        setPasteStatus(`写真を入れています（${label}）… 0%`);
        try {
          const response = await uploadPhoto(articleId, file, (value) => setPasteStatus(`写真を入れています（${label}）… ${value}%`));
          if (editor.isDestroyed) return;
          // 説明は付けない（任意。空のときは、記事の題を使う）。
          place.at = placePhoto(editor, place.at, { type: "guideFigure", attrs: { assetId: response.asset.id, alt: "", originalMarkdown: null } });
          setAssets((items) => [...items.filter((item) => item.id !== response.asset.id), response.asset]);
        } catch { problems.push(`「${file.name || "画像"}」を送れませんでした。通信を確認して、もう一度入れてください。`); setPasteProblems([...problems]); }
      }
    } finally { editor.off("transaction", follow); setPasteStatus(""); insertingRef.current = false; end(); }
  };
  useEffect(() => { insertPhotosRef.current = (files, at) => { void insertPhotos(files, at); }; });

  return (
    <section className="write-body-field" aria-labelledby="write-body-label">
      <div className="write-toolbars">
      <div className="write-toolbar" role="toolbar" aria-label="本文の書式">
        <Tool label="本文" hint="ふつうの文にする" active={editor?.isActive("paragraph")} disabled={!editor || disabled} onClick={() => editor?.chain().focus().setParagraph().run()} />
        <Tool label="見出し" hint="大きな見出し" active={editor?.isActive("heading", { level: 2 })} disabled={!editor || disabled || inTable || inNote} onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()} />
        <Tool label="小見出し" hint="見出しの下の、小さな見出し" active={editor?.isActive("heading", { level: 3 })} disabled={!editor || disabled || inTable || inNote} onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()} />
        <Tool label="太字" active={editor?.isActive("bold")} disabled={!editor || disabled} onClick={() => { if (editor) toggleTextMark(editor, "bold"); }} />
        <Tool label="斜体" active={editor?.isActive("italic")} disabled={!editor || disabled} onClick={() => { if (editor) toggleTextMark(editor, "italic"); }} />
        <Tool label="リンク" hint="選んだ文字にリンクを付ける（先に文字を選びます）" active={editor?.isActive("link")} disabled={!editor || disabled || editor.state.selection.empty} onClick={() => { if (!editor) return; setLinkValue(String(editor.getAttributes("link").href ?? "")); setLinkError(""); setLinkOpen(true); }} />
        <Tool label="箇条書き" active={editor?.isActive("bulletList")} disabled={!editor || disabled || inTable} onClick={() => editor?.chain().focus().toggleBulletList().run()} />
        <Tool label="番号リスト" hint="番号つきの一覧" active={editor?.isActive("orderedList")} disabled={!editor || disabled || inTable} onClick={() => editor?.chain().focus().toggleOrderedList().run()} />
        <button ref={photoOpener} type="button" className="write-tool" title="写真を本文に入れる（写真は、貼り付けやドラッグでも入れられます）" disabled={!editor || disabled || inList || inTable || inNote} onClick={() => void openPhoto()}>写真</button>
        <Tool label="表" hint="表を入れる（見出しの行と2行、3列）" disabled={!blockOk || !editor?.can().insertTable({ rows: 3, cols: 3, withHeaderRow: true })} onClick={() => editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()} />
        <Tool label="囲み" hint="選んだ段落を、囲みにする（もう一度押すと、囲みをはずす）" active={inNote} disabled={!editor || disabled || inList || inTable || (!inNote && !editor.can().wrapIn("guideNote"))} onClick={() => { if (inNote) editor?.chain().focus().lift("guideNote").run(); else editor?.chain().focus().wrapIn("guideNote").run(); }} />
        <Tool label="確認の印" hint="あとで事実を確かめる印を、文の中に入れる（公開の前にはずします）" active={editor?.isActive("guideConfirm")} disabled={!editor || disabled} onClick={openConfirm} />
        <Tool label="戻す" hint="ひとつ前の状態に戻す" disabled={!editor || disabled || !editor.can().undo()} onClick={() => editor?.chain().focus().undo().run()} />
        <Tool label="やり直す" hint="戻した操作をやり直す" disabled={!editor || disabled || !editor.can().redo()} onClick={() => editor?.chain().focus().redo().run()} />
      </div>
      {table ? <div className="write-toolbar write-table-tools" role="toolbar" aria-label="表の操作">
        <Tool label="下に行を足す" disabled={disabled} onClick={() => editor?.chain().focus().addRowAfter().run()} />
        <Tool label="上に行を足す" hint="見出しの行の上には足せません" disabled={disabled || table.row === 0} onClick={() => editor?.chain().focus().addRowBefore().run()} />
        <Tool label="行を消す" hint="見出しの行と、最後の1行は消せません" disabled={disabled || table.row === 0 || table.rows <= 2} onClick={() => editor?.chain().focus().deleteRow().run()} />
        <Tool label="右に列を足す" disabled={disabled} onClick={() => editor?.chain().focus().addColumnAfter().run()} />
        <Tool label="左に列を足す" disabled={disabled} onClick={() => editor?.chain().focus().addColumnBefore().run()} />
        <Tool label="列を消す" hint="最後の1列は消せません" disabled={disabled || table.columns <= 1} onClick={() => editor?.chain().focus().deleteColumn().run()} />
        <Tool label="表を消す" disabled={disabled} onClick={() => editor?.chain().focus().deleteTable().run()} />
      </div> : null}
      </div>
      <span id="write-body-label" className="sr-only">記事本文</span>
      <EditorContent editor={editor} lang={language} />
      {linkOpen ? <div className="write-popover" role="dialog" aria-label="リンクを設定">
        <label>URL<input autoFocus value={linkValue} onChange={(event) => setLinkValue(event.target.value)} /></label>
        {linkError ? <p role="alert">{linkError}</p> : null}
        <div className="write-popover-actions"><button type="button" onClick={() => setLinkOpen(false)}>キャンセル</button>{editor?.isActive("link") ? <button type="button" onClick={() => { editor.chain().focus().unsetLink().run(); setLinkOpen(false); }}>外す</button> : null}<button type="button" onClick={() => { const href = writeLinkHref(linkValue.trim()); if (!href) { setLinkError("https:// または / で始まる安全なURLを入力してください。"); return; } editor?.chain().focus().extendMarkRange("link").setLink({ href }).run(); setLinkOpen(false); }}>設定</button></div>
      </div> : null}
      {confirmOpen ? <div className="write-popover" role="dialog" aria-label="確認の印を設定">
        <label>あとで確かめること<input autoFocus value={confirmValue} onChange={(event) => setConfirmValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); applyConfirm(); } if (event.key === "Escape") setConfirmOpen(false); }} /></label>
        <p className="write-help">公開する前には、この印をはずします。</p>
        {confirmError ? <p role="alert">{confirmError}</p> : null}
        <div className="write-popover-actions"><button type="button" onClick={() => setConfirmOpen(false)}>キャンセル</button>{editor?.isActive("guideConfirm") ? <button type="button" onClick={removeConfirm}>印をはずす</button> : null}<button type="button" onClick={applyConfirm}>設定</button></div>
      </div> : null}
      {pasteStatus ? <p className="write-help" role="status">{pasteStatus}</p> : null}
      {pasteProblems.length ? <ul className="write-error" role="alert">{pasteProblems.map((problem) => <li key={problem}>{problem}</li>)}</ul> : null}
      {photoOpen ? <div className="write-modal-backdrop"><section className="write-modal" role="dialog" aria-modal="true" aria-labelledby="write-photo-title" onKeyDown={(event) => { if (event.key === "Escape") closePhoto(); }}>
        <h2 id="write-photo-title">本文写真</h2>
        <label>記事専用の写真<select autoFocus value={assetId} disabled={busy} onChange={(event) => selectAsset(event.target.value)}><option value="">選択してください</option>{assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.publicCredit ?? `未確認 ${asset.id.slice(0, 8)}`}</option>)}</select></label>
        <label>JPEG / PNGを追加（10MBまで）<input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={(event) => { const file = event.currentTarget.files?.[0] ?? null; event.currentTarget.value = ""; void upload(file); }} /></label>
        {progress !== null ? <p role="status">アップロード中 {progress}%</p> : null}
        {assetId ? <img src={`/write/api/guides/${encodeURIComponent(articleId)}/media/${encodeURIComponent(assetId)}`} alt="選択中の本文写真" /> : null}
        <label>{altLabel}<input maxLength={300} value={alt} disabled={busy} onChange={(event) => setAlt(event.target.value)} /></label>
        <p className="write-help">説明は書かなくても入れられます。空のときは、記事の題を使います。</p>
        <label>公開クレジット<input maxLength={300} value={credit} disabled={busy || Boolean(assets.find((item) => item.id === assetId)?.webConfirmed)} onChange={(event) => setCredit(event.target.value)} /></label>
        <label className="write-check"><input type="checkbox" checked={confirmed} disabled={busy || Boolean(assets.find((item) => item.id === assetId)?.webConfirmed)} onChange={(event) => setConfirmed(event.target.checked)} />Webサイトへの掲載許諾を確認済み</label>
        <p className="write-help">この同意はWeb記事への掲載だけです。SNS・OG画像への利用許諾とは別です。</p>
        {photoError ? <p className="write-error" role="alert">{photoError} {retryFile ? <button type="button" onClick={() => void upload(retryFile)}>再試行</button> : null}</p> : null}
        <div className="write-modal-actions">{editor?.isActive("guideFigure") ? <button type="button" disabled={busy} onClick={detach}>記事から外す（権利は保持）</button> : null}{assetId ? <button type="button" disabled={busy} onClick={() => setRevokeAsk(true)}>掲載権利を取り消す</button> : null}<button type="button" disabled={busy} onClick={closePhoto}>キャンセル</button><button type="button" className={hostActionClass("primary")} disabled={busy} onClick={() => void applyPhoto()}>配置</button></div>
      </section></div> : null}
      {revokeAsk && assetId ? <WriteRevokePhotoDialog articleId={articleId} assetId={assetId} label={assets.find((item) => item.id === assetId)?.publicCredit?.trim() || "クレジット未設定の写真"} impact={impactOf(assetId)} onConfirm={() => void revoke()} onClose={() => setRevokeAsk(false)} /> : null}
    </section>
  );
}
