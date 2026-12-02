"use client";

import { Fragment, Slice } from "@tiptap/pm/model";
import { NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Node, type Editor, type JSONContent } from "@tiptap/core";
import { ListItem } from "@tiptap/extension-list";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { WriteMediaAsset } from "@/lib/write/client-types";
import { hasEmptyPhotoAlt, legacyPhotoCount, UnsupportedWriteContentError, writeDocumentToMarkdown, writeLinkHref } from "@/lib/write/document";
import { toggleTextMark, WriteKeyboard } from "@/lib/write/keyboard";
import { guidePhotoSrc, PHOTO_MAX_COUNT, photoFileProblem, uploadGuidePhoto } from "@/lib/write/photo-upload";
import { fitToolTop, nextToolIndex, writeToolKind, type WriteToolInput, type WriteToolKind } from "./write-tools";
import { GuideConfirm, GuideNote, WriteTable, WriteTableCell, WriteTableHeader, WriteTableRow, WriteTrailingParagraph } from "./write-nodes";
import { WritePhotoPicker } from "./WritePhotoPicker";

/** store は、記事専用の写真だけを受け付ける（旧形式＝URL の写真がある下書きは保存を断る）。何が足りないかを先に言う。 */
const LEGACY_PHOTO_MESSAGE = "旧形式（URL）の写真が残っています。この写真が本文にある間は、保存できません。写真を押して「入れ替える」で記事専用の写真に入れ替えるか、「はずす」で外してください。";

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
    const image = ["img", { src: guidePhotoSrc(articleId, assetId), alt, draggable: "false" }];
    return alt.trim()
      ? ["figure", { class: "write-figure", "data-asset-id": assetId }, image, ["figcaption", {}, alt]]
      : ["figure", { class: "write-figure", "data-asset-id": assetId }, image];
  },
});

type ToolSpec = { label: string; hint?: string; active?: boolean; disabled?: boolean; onClick: () => void };

/** 道具は、記号ではなく名前を見せる（#870）。見えている文字が、そのまま読み上げの名前になる。`hint` は hover で出す補い。 */
function Tool({ label, hint, active, disabled, onClick }: ToolSpec) {
  return <button type="button" className="write-tool" title={hint ?? label} aria-pressed={active} disabled={disabled} onClick={onClick}>{label}</button>;
}

/** 写真を、いまの段落の切れ目の上下で動かす（いちばん外側の並びの中だけ）。動かしたら、写真を選んだままにする。 */
function moveFigure(editor: Editor, direction: -1 | 1): boolean {
  const { selection, doc } = editor.state;
  if (!(selection instanceof NodeSelection) || selection.node.type.name !== "guideFigure") return false;
  const $pos = doc.resolve(selection.from);
  if ($pos.depth !== 0) return false;
  const index = $pos.index(0);
  const target = index + direction;
  if (target < 0 || target >= doc.childCount) return false;
  const offsets: number[] = [];
  doc.forEach((_node, offset) => offsets.push(offset));
  const node = selection.node;
  const targetNode = doc.child(target);
  let transaction = editor.state.tr.delete(selection.from, selection.from + node.nodeSize);
  const insertAt = direction === -1 ? offsets[target]! : offsets[target]! + targetNode.nodeSize - node.nodeSize;
  transaction = transaction.insert(insertAt, node);
  transaction = transaction.setSelection(NodeSelection.create(transaction.doc, insertAt));
  editor.view.dispatch(transaction.scrollIntoView());
  return true;
}

/** 選んでいる所から、道具が何を出すかを決める入力を作る。 */
function toolInputOf(editor: Editor, flags: { disabled: boolean; narrow: boolean }): WriteToolInput {
  const { selection } = editor.state;
  const { $from } = selection;
  const ancestors: string[] = [];
  for (let depth = $from.depth; depth > 0; depth--) ancestors.push($from.node(depth).type.name);
  const node = selection instanceof NodeSelection;
  return {
    ...flags,
    selection: node ? "node" : selection instanceof TextSelection ? "text" : "other",
    empty: selection.empty,
    nodeName: node ? selection.node.type.name : null,
    ancestors,
    emptyTopParagraph: selection.empty && $from.depth === 1 && $from.parent.type.name === "paragraph" && $from.parent.content.size === 0,
  };
}

/** 道具の置き場所（本文の欄の左上から）。「＋」は空の行の左、文字の道具は選んだ文字の上、表・写真の道具はその上。上に収まらなければ下。 */
function placement(editor: Editor, body: HTMLElement, tool: HTMLElement, kind: WriteToolKind): { top: number; left: number } | null {
  const box = body.getBoundingClientRect();
  const view = editor.view;
  const { selection } = editor.state;
  const { $from } = selection;
  if (kind === "plus") {
    const caret = view.coordsAtPos(selection.from);
    return { top: Math.round((caret.top + caret.bottom) / 2 - box.top - 22), left: -50 };
  }
  let anchor: { left: number; right: number; top: number; bottom: number };
  /** 左右の基準（表は、表の左端にそろえる）。 */
  let across: { left: number; right: number } | null = null;
  if (kind === "table" || kind === "figure") {
    let dom: globalThis.Node | null = null;
    if (kind === "figure") dom = view.nodeDOM(selection.from);
    else {
      // 縦に長い表は、選んでいるセルを基準にする（表全体は、画面より大きいことがある）
      let cell: globalThis.Node | null = null;
      for (let depth = $from.depth; depth > 0; depth--) {
        const name = $from.node(depth).type.name;
        if (!cell && (name === "tableCell" || name === "tableHeader")) cell = view.nodeDOM($from.before(depth));
        if (name === "table") { dom = view.nodeDOM($from.before(depth)); break; }
      }
      if (!dom && selection instanceof NodeSelection) dom = view.nodeDOM(selection.from);
      if (dom instanceof HTMLElement) across = dom.getBoundingClientRect();
      if (cell instanceof HTMLElement) dom = cell;
    }
    if (!(dom instanceof HTMLElement)) return null;
    anchor = dom.getBoundingClientRect();
  } else {
    const start = view.coordsAtPos(selection.from);
    const end = view.coordsAtPos(selection.to);
    anchor = { left: Math.min(start.left, end.left), right: Math.max(start.right, end.right), top: Math.min(start.top, end.top), bottom: Math.max(start.bottom, end.bottom) };
  }
  const header = document.querySelector(".write-editor-header")?.getBoundingClientRect().bottom ?? 64;
  // 見えている範囲：上の行の下〜画面の下端（キーボードがあれば、その上）。スマホは、下の1行の上まで。
  const viewport = window.visualViewport;
  let visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
  const bar = document.querySelector<HTMLElement>(".write-bottom-bar")?.getBoundingClientRect();
  if (bar && bar.height > 0) visibleBottom = Math.min(visibleBottom, bar.top);
  const top = fitToolTop({ anchorTop: anchor.top, anchorBottom: anchor.bottom, toolHeight: tool.offsetHeight, visibleTop: header + 4, visibleBottom: visibleBottom - 4 });
  const base = across ?? anchor;
  const wanted = kind === "table" ? base.left - box.left : (anchor.left + anchor.right) / 2 - tool.offsetWidth / 2 - box.left;
  const left = Math.max(0, Math.min(Math.max(0, box.width - tool.offsetWidth), wanted));
  return { top: Math.round(top - box.top), left: Math.round(left) };
}

export function WriteRichTextEditor({
  articleId,
  language,
  initialContent,
  initialMarkdown,
  photoAlt,
  assets,
  narrow,
  mobileToolsHost,
  disabled,
  onChange,
  onCompositionChange,
  onMediaBusyChange,
  onValidationError,
}: {
  readonly articleId: string;
  /** The article's language. The body carries it as `lang`, so an English article is shown in the English site's type (#615). */
  readonly language: "ja" | "en";
  readonly initialContent: JSONContent;
  /** 開いたときの本文（保存されている Markdown）。変えなかった本文を、書き方の違いだけで保存し直さないために、書き戻した形と照らす。 */
  readonly initialMarkdown: string;
  /** 説明が空の本文の写真に入れる説明（記事の題。題が無ければ「写真」）。保存する形が、空の説明を持てないため。 */
  readonly photoAlt: string;
  /** 上げてある写真（写真選びの、最初の並び）。 */
  readonly assets: readonly WriteMediaAsset[];
  /** 1列の画面。「＋」と文字の道具は、下の1行（`mobileToolsHost`）に置く。 */
  readonly narrow: boolean;
  readonly mobileToolsHost: HTMLElement | null;
  readonly disabled?: boolean;
  readonly onChange: (markdown: string) => void;
  readonly onCompositionChange: (composing: boolean) => void;
  readonly onMediaBusyChange: (busy: boolean) => void;
  readonly onValidationError: (message: string | null) => void;
}) {
  const [version, redraw] = useState(0);
  const body = useRef<HTMLElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const [floatAt, setFloatAt] = useState<{ top: number; left: number } | null>(null);
  /** 本文か、道具のどちらかにフォーカスがあるあいだだけ、道具を出す。 */
  const [focused, setFocused] = useState(false);
  /** 日本語入力の確定前か。確定前は、出ている道具を変えない（出さない・消さない）。 */
  const [composing, setComposing] = useState(false);
  const [heldKind, setHeldKind] = useState<WriteToolKind | null>(null);
  const [plusOpen, setPlusOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  const [linkError, setLinkError] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmValue, setConfirmValue] = useState("");
  const [confirmError, setConfirmError] = useState("");
  const [altOpen, setAltOpen] = useState(false);
  const [altValue, setAltValue] = useState("");
  const [picker, setPicker] = useState<"insert" | "replace" | null>(null);
  /** 貼り付け・ドラッグで写真を入れているあいだの進み具合と、入れられなかった理由。 */
  const [pasteStatus, setPasteStatus] = useState("");
  const [pasteProblems, setPasteProblems] = useState<readonly string[]>([]);
  const insertPhotosRef = useRef<(files: readonly File[], at: number) => void>(() => {});
  const insertingRef = useRef(false);
  const focusToolsRef = useRef<() => void>(() => {});
  /** Esc：開いている「＋」の一覧・小窓を閉じる（開いていなければ、何もしない）。 */
  const closeToolsRef = useRef<() => boolean>(() => false);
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
      handleKeyDown(_view, event) {
        // Ctrl/⌘ + / ：いま出ている道具へ行く（Tab でも、本文の次に道具へ行ける）
        if ((event.metaKey || event.ctrlKey) && event.key === "/") { event.preventDefault(); focusToolsRef.current(); return true; }
        if (event.key === "Escape" && closeToolsRef.current()) { event.preventDefault(); return true; }
        return false;
      },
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
        compositionstart: () => { setComposing(true); onCompositionChange(true); return false; },
        compositionend: () => { setComposing(false); onCompositionChange(false); return false; },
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
    onSelectionUpdate: () => { setPlusOpen(false); redraw((value) => value + 1); },
    onFocus: () => setFocused(true),
    onBlur: ({ event }) => {
      const next = event.relatedTarget;
      if (next instanceof globalThis.Node && (tools.current?.contains(next) || mobileToolsHost?.contains(next))) return;
      setFocused(false);
    },
  });

  // setEditable emits an update by default, which would save an untouched article.
  useEffect(() => { editor?.setEditable(!disabled, false); }, [editor, disabled]);
  useEffect(() => { onChangeRef.current = onChange; });
  // 題を直したら、説明が空の写真は、新しい題を使う（本文を書き直さなくても、保存する Markdown が追いつく）。
  useEffect(() => {
    if (!editor || photoAltRef.current === photoAlt) return;
    photoAltRef.current = photoAlt;
    const document = editor.getJSON();
    if (!hasEmptyPhotoAlt(document) || legacyPhotoCount(document) > 0) return;
    try { onChangeRef.current(writeDocumentToMarkdown(document, { photoAlt })); } catch { /* 本文に直すところがあるときは、書き換えるときに知らせる */ }
  }, [editor, photoAlt]);

  // ---- 道具：どこに何を出すか（日本語入力の確定前は、出すもの・消すものを変えない） ----
  const computed = editor && !editor.isDestroyed ? writeToolKind(toolInputOf(editor, { disabled: Boolean(disabled), narrow })) : null;
  // 確定前でないときの値を覚えておく（描いている最中に、同じ部品の状態として直す）
  if (!composing && heldKind !== computed) setHeldKind(computed);
  const kind = composing ? heldKind : computed;
  const open = Boolean(picker || linkOpen || confirmOpen || altOpen);
  // フォーカスは、本文の DOM が持っているかを、描くたびに見る（`focus` の知らせの順番にたよらない）
  const editorFocused = Boolean(editor && !editor.isDestroyed && editor.view.hasFocus());
  const shown = kind && (focused || editorFocused || open) ? kind : null;
  useLayoutEffect(() => {
    if (!editor || !shown || !body.current || !tools.current) return;
    const next = placement(editor, body.current, tools.current, shown);
    setFloatAt((previous) => (previous && next && previous.top === next.top && previous.left === next.left) || (!previous && !next) ? previous : next);
  }, [editor, shown, version, narrow, plusOpen, linkOpen, confirmOpen, altOpen]);
  useEffect(() => {
    // 画面を巻いても、道具は見えている範囲に残す（巻くたびに、置き直す）
    let frame = 0;
    const update = () => redraw((value) => value + 1);
    const later = () => { if (frame) return; frame = requestAnimationFrame(() => { frame = 0; update(); }); };
    window.addEventListener("resize", update);
    window.addEventListener("scroll", later, { passive: true });
    window.visualViewport?.addEventListener("resize", later);
    return () => {
      window.removeEventListener("resize", update); window.removeEventListener("scroll", later);
      window.visualViewport?.removeEventListener("resize", later);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  useEffect(() => {
    closeToolsRef.current = () => {
      if (!plusOpen && !linkOpen && !confirmOpen && !altOpen) return false;
      setPlusOpen(false); setLinkOpen(false); setConfirmOpen(false); setAltOpen(false);
      return true;
    };
    focusToolsRef.current = () => {
      const root = narrow ? mobileToolsHost : tools.current;
      root?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    };
  });

  const inTable = Boolean(editor?.isActive("table"));
  const inNote = Boolean(editor?.isActive("guideNote"));
  const inList = Boolean(editor?.isActive("listItem"));
  const table = editor && inTable ? tableAt(editor) : null;
  /** 表・囲み・写真は、段落と同じ高さにしか入れない（リストの中・表の中・囲みの中には入れない）。 */
  const blockOk = Boolean(editor) && !disabled && !inList && !inTable && !inNote;
  const photoCount = (() => { let count = 0; editor?.state.doc.descendants((node) => { if (node.type.name === "guideFigure") count++; }); return count; })();
  const photoRoom = photoCount < PHOTO_MAX_COUNT;
  const backToEditor = () => { requestAnimationFrame(() => editor?.commands.focus()); };

  const openLink = () => { if (!editor) return; setLinkValue(String(editor.getAttributes("link").href ?? "")); setLinkError(""); setPlusOpen(false); setLinkOpen(true); };
  const openConfirm = () => {
    if (!editor || disabled) return;
    setConfirmValue(editor.isActive("guideConfirm") ? String(editor.getAttributes("guideConfirm").value ?? "") : "");
    setConfirmError(""); setPlusOpen(false); setConfirmOpen(true);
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
  const applyLink = () => {
    const href = writeLinkHref(linkValue.trim());
    if (!href) { setLinkError("https:// または / で始まる安全なURLを入力してください。"); return; }
    editor?.chain().focus().extendMarkRange("link").setLink({ href }).run();
    setLinkOpen(false);
  };
  const openAlt = () => {
    if (!editor) return;
    setAltValue(String(editor.getAttributes("guideFigure").alt ?? "")); setAltOpen(true);
  };
  const applyAlt = () => { editor?.chain().focus().updateAttributes("guideFigure", { alt: altValue.trim() }).run(); setAltOpen(false); };
  const closePopovers = () => { setLinkOpen(false); setConfirmOpen(false); setAltOpen(false); setPlusOpen(false); backToEditor(); };

  const openPicker = (mode: "insert" | "replace") => {
    if (!editor || disabled) return;
    if (mode === "insert" && !photoRoom) { setPasteProblems([`写真は、1つの記事に${PHOTO_MAX_COUNT}枚までです。`]); return; }
    setPlusOpen(false); setPasteProblems([]); setPicker(mode);
  };
  const choosePhoto = (asset: WriteMediaAsset) => {
    const mode = picker;
    setPicker(null);
    if (!editor || !mode) return;
    if (mode === "replace") editor.chain().updateAttributes("guideFigure", { assetId: asset.id, alt: "", originalMarkdown: null }).run();
    else placePhoto(editor, editor.state.selection.from, { type: "guideFigure", attrs: { assetId: asset.id, alt: "", originalMarkdown: null } });
    backToEditor();
  };
  const closePicker = () => { setPicker(null); backToEditor(); };

  const insertPhotos = async (files: readonly File[], at: number) => {
    if (!editor || disabled) return;
    // 入れているあいだに、もう一度貼る・落とすと、2つが並んで走り、数も場所も合わなくなる。終わるまで待ってもらう。
    if (insertingRef.current) { setPasteProblems(["いま写真を入れています。終わってから、もう一度入れてください。"]); return; }
    insertingRef.current = true;
    const problems: string[] = [];
    const accepted = files.filter((file) => {
      const problem = photoFileProblem(file);
      if (problem) { problems.push(problem); return false; }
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
    onMediaBusyChange(true);
    try {
      for (const [index, file] of accepted.entries()) {
        const label = `${index + 1}/${accepted.length}`;
        setPasteStatus(`写真を入れています（${label}）… 0%`);
        try {
          const response = await uploadGuidePhoto(articleId, file, (value) => setPasteStatus(`写真を入れています（${label}）… ${value}%`));
          if (editor.isDestroyed) return;
          // 説明は付けない（任意。空のときは、記事の題を使う）。
          place.at = placePhoto(editor, place.at, { type: "guideFigure", attrs: { assetId: response.asset.id, alt: "", originalMarkdown: null } });
        } catch { problems.push(`「${file.name || "画像"}」を送れませんでした。通信を確認して、もう一度入れてください。`); setPasteProblems([...problems]); }
      }
    } finally { editor.off("transaction", follow); setPasteStatus(""); insertingRef.current = false; onMediaBusyChange(false); }
  };
  useEffect(() => { insertPhotosRef.current = (files, at) => { void insertPhotos(files, at); }; });

  // ---- 道具の中身 ----
  const run = (action: () => void) => { setPlusOpen(false); action(); };
  const photoItem: ToolSpec = { label: "写真", hint: photoRoom ? "写真を入れる（貼り付けやドラッグでも入ります）" : `写真は1つの記事に${PHOTO_MAX_COUNT}枚までです`, disabled: !blockOk || !photoRoom, onClick: () => openPicker("insert") };
  const headingItem: ToolSpec = { label: "見出し", hint: "大きな見出し", disabled: !editor || disabled || inTable || inNote, active: editor?.isActive("heading", { level: 2 }), onClick: () => run(() => editor?.chain().focus().toggleHeading({ level: 2 }).run()) };
  const subheadingItem: ToolSpec = { label: "小見出し", hint: "見出しの下の、小さな見出し", disabled: !editor || disabled || inTable || inNote, active: editor?.isActive("heading", { level: 3 }), onClick: () => run(() => editor?.chain().focus().toggleHeading({ level: 3 }).run()) };
  const bulletItem: ToolSpec = { label: "箇条書き", disabled: !editor || disabled || inTable, active: editor?.isActive("bulletList"), onClick: () => run(() => editor?.chain().focus().toggleBulletList().run()) };
  const numberedItem: ToolSpec = { label: "番号リスト", hint: "番号つきの一覧", disabled: !editor || disabled || inTable, active: editor?.isActive("orderedList"), onClick: () => run(() => editor?.chain().focus().toggleOrderedList().run()) };
  const tableItem: ToolSpec = { label: "表", hint: "表を入れる（見出しの行と2行、3列）", disabled: !blockOk || !editor?.can().insertTable({ rows: 3, cols: 3, withHeaderRow: true }), onClick: () => run(() => editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()) };
  const noteItem: ToolSpec = { label: "囲み", hint: "段落を、囲みにする（もう一度押すと、囲みをはずす）", disabled: !editor || disabled || inList || inTable || (!inNote && !editor.can().wrapIn("guideNote")), active: inNote, onClick: () => run(() => { if (inNote) editor?.chain().focus().lift("guideNote").run(); else editor?.chain().focus().wrapIn("guideNote").run(); }) };
  const bold: ToolSpec = { label: "太字", disabled: !editor || disabled, active: editor?.isActive("bold"), onClick: () => { if (editor) toggleTextMark(editor, "bold"); } };
  const italic: ToolSpec = { label: "斜体", disabled: !editor || disabled, active: editor?.isActive("italic"), onClick: () => { if (editor) toggleTextMark(editor, "italic"); } };
  const link: ToolSpec = { label: "リンク", hint: "選んだ文字にリンクを付ける（先に文字を選びます）", disabled: !editor || disabled || editor.state.selection.empty, active: editor?.isActive("link"), onClick: openLink };
  const confirmMark: ToolSpec = { label: "確認の印", hint: "あとで事実を確かめる印を、文の中に入れる（公開の前にはずします）", disabled: !editor || disabled, active: editor?.isActive("guideConfirm"), onClick: openConfirm };

  /** 道具の中を、左右の矢印・Home・End で動く。Esc で本文へ戻る。 */
  const toolKeys = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") { event.preventDefault(); if (plusOpen || linkOpen || confirmOpen || altOpen) closePopovers(); else backToEditor(); return; }
    if (event.target instanceof HTMLInputElement) return;
    const bar = (event.target as HTMLElement).closest<HTMLElement>("[role='toolbar'], [role='group']");
    if (!bar) return;
    const buttons = [...bar.querySelectorAll<HTMLButtonElement>("button")];
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    const next = nextToolIndex(event.key, index < 0 ? 0 : index, buttons.map((button) => !button.disabled));
    if (next === null) return;
    event.preventDefault();
    buttons[next]?.focus();
  };
  const keepSelection = (event: React.MouseEvent) => { if (!(event.target instanceof HTMLInputElement)) event.preventDefault(); };

  const popovers = (
    <>
      {linkOpen ? <div className="write-popover" role="dialog" aria-label="リンクを設定">
        <label>URL<input autoFocus value={linkValue} onChange={(event) => setLinkValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); applyLink(); } }} /></label>
        {linkError ? <p role="alert">{linkError}</p> : null}
        <div className="write-popover-actions"><button type="button" onClick={closePopovers}>キャンセル</button>{editor?.isActive("link") ? <button type="button" onClick={() => { editor.chain().focus().unsetLink().run(); setLinkOpen(false); }}>外す</button> : null}<button type="button" onClick={applyLink}>設定</button></div>
      </div> : null}
      {confirmOpen ? <div className="write-popover" role="dialog" aria-label="確認の印を設定">
        <label>あとで確かめること<input autoFocus value={confirmValue} onChange={(event) => setConfirmValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); applyConfirm(); } }} /></label>
        <p className="write-help">公開する前には、この印をはずします。</p>
        {confirmError ? <p role="alert">{confirmError}</p> : null}
        <div className="write-popover-actions"><button type="button" onClick={closePopovers}>キャンセル</button>{editor?.isActive("guideConfirm") ? <button type="button" onClick={removeConfirm}>印をはずす</button> : null}<button type="button" onClick={applyConfirm}>設定</button></div>
      </div> : null}
      {altOpen ? <div className="write-popover" role="dialog" aria-label="写真の説明を設定">
        <label>{altLabel}<input autoFocus maxLength={300} value={altValue} onChange={(event) => setAltValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); applyAlt(); } }} /></label>
        <p className="write-help">空のときは、記事の題を使います。</p>
        <div className="write-popover-actions"><button type="button" onClick={closePopovers}>キャンセル</button><button type="button" onClick={applyAlt}>決める</button></div>
      </div> : null}
    </>
  );

  const plusItems = (
    <>
      {[photoItem, headingItem, subheadingItem, bulletItem, numberedItem, tableItem, noteItem, ...(narrow ? [] : [confirmMark])].map((item) => <Tool key={item.label} {...item} />)}
    </>
  );

  const floating = shown ? (
    <div ref={tools} className="write-float" data-kind={shown} style={floatAt ? { top: floatAt.top, left: floatAt.left } : { visibility: "hidden" }} onMouseDown={keepSelection} onKeyDown={toolKeys}
      onBlur={(event) => { const next = event.relatedTarget; if (!(next instanceof globalThis.Node) || (!tools.current?.contains(next) && !editor?.view.dom.contains(next))) setFocused(false); }}>
      {shown === "plus" ? (
        <div role="toolbar" aria-label="入れるもの" className="write-float-bar">
          <button type="button" className="write-plus" aria-expanded={plusOpen} aria-label="入れるものを選ぶ" onClick={() => setPlusOpen((value) => !value)}>＋</button>
          {plusOpen ? <div role="group" aria-label="入れるものの一覧" className="write-plus-row">{plusItems}</div> : null}
        </div>
      ) : null}
      {shown === "selection" ? (
        <div role="toolbar" aria-label="文字の書式" className="write-float-bar">
          <Tool {...bold} /><Tool {...italic} /><Tool {...link} />
          <Tool {...headingItem} /><Tool {...subheadingItem} /><Tool {...bulletItem} /><Tool {...noteItem} />
          <Tool {...confirmMark} />
        </div>
      ) : null}
      {shown === "table" && table ? (
        <div role="toolbar" aria-label="表の操作" className="write-float-bar write-table-tools">
          <Tool label="下に行を足す" disabled={disabled} onClick={() => editor?.chain().focus().addRowAfter().run()} />
          <Tool label="上に行を足す" hint="見出しの行の上には足せません" disabled={disabled || table.row === 0} onClick={() => editor?.chain().focus().addRowBefore().run()} />
          <Tool label="行を消す" hint="見出しの行と、最後の1行は消せません" disabled={disabled || table.row === 0 || table.rows <= 2} onClick={() => editor?.chain().focus().deleteRow().run()} />
          <Tool label="右に列を足す" disabled={disabled} onClick={() => editor?.chain().focus().addColumnAfter().run()} />
          <Tool label="左に列を足す" disabled={disabled} onClick={() => editor?.chain().focus().addColumnBefore().run()} />
          <Tool label="列を消す" hint="最後の1列は消せません" disabled={disabled || table.columns <= 1} onClick={() => editor?.chain().focus().deleteColumn().run()} />
          <Tool label="表を消す" disabled={disabled} onClick={() => editor?.chain().focus().deleteTable().run()} />
        </div>
      ) : null}
      {shown === "figure" ? (
        <div role="toolbar" aria-label="写真の操作" className="write-float-bar">
          <Tool label="入れ替える" hint="別の写真に入れ替える" disabled={disabled} onClick={() => openPicker("replace")} />
          <Tool label="説明" hint="写真の説明（任意。空のときは、記事の題を使います）" disabled={disabled} onClick={openAlt} />
          <Tool label="上へ" hint="ひとつ上へ動かす" disabled={disabled} onClick={() => { if (editor) moveFigure(editor, -1); }} />
          <Tool label="下へ" hint="ひとつ下へ動かす" disabled={disabled} onClick={() => { if (editor) moveFigure(editor, 1); }} />
          <Tool label="はずす" hint="写真を、本文から外す" disabled={disabled} onClick={() => { editor?.chain().focus().deleteSelection().run(); }} />
        </div>
      ) : null}
      {!narrow ? popovers : null}
    </div>
  ) : null;

  // スマホ：下の1行に、＋・写真・太字・箇条書き・戻す。＋には、ほかの入れるものと、文字の道具が入る。
  const mobile = narrow && mobileToolsHost ? createPortal(
    <div className="write-mobile-tools" onMouseDown={keepSelection} onKeyDown={toolKeys}>
      <div role="toolbar" aria-label="本文の道具" className="write-mobile-bar">
        <button type="button" className="write-tool write-plus" aria-expanded={plusOpen} aria-label="入れるものを選ぶ" disabled={!editor || disabled} onClick={() => setPlusOpen((value) => !value)}>＋</button>
        <Tool {...photoItem} /><Tool {...bold} /><Tool {...bulletItem} />
        <Tool label="戻す" hint="ひとつ前の状態に戻す" disabled={!editor || disabled || !editor.can().undo()} onClick={() => editor?.chain().focus().undo().run()} />
      </div>
    </div>, mobileToolsHost) : null;

  return (
    <section ref={body} className="write-body-field" aria-labelledby="write-body-label">
      <span id="write-body-label" className="sr-only">記事本文</span>
      <EditorContent editor={editor} lang={language} />
      {floating}
      {narrow ? popovers : null}
      {narrow && plusOpen ? (
        <div role="group" aria-label="入れるものの一覧" className="write-plus-row write-plus-sheet" onMouseDown={keepSelection} onKeyDown={toolKeys}>
          {plusItems}
          <Tool {...italic} /><Tool {...link} /><Tool {...confirmMark} />
        </div>
      ) : null}
      {mobile}
      {pasteStatus ? <p className="write-help" role="status">{pasteStatus}</p> : null}
      {pasteProblems.length ? <ul className="write-error" role="alert">{pasteProblems.map((problem) => <li key={problem}>{problem}</li>)}</ul> : null}
      <WritePhotoPicker articleId={articleId} open={picker !== null} heading={picker === "replace" ? "写真を入れ替える" : "本文に写真を入れる"} initialAssets={assets} onClose={closePicker} onPick={choosePhoto} onBusyChange={onMediaBusyChange} />
    </section>
  );
}
