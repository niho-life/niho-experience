import type { JSONContent } from "@tiptap/core";
import {
  GUIDE_ASSET_URI_PREFIX,
  GUIDE_ASSET_UUID_V4,
  GuideMarkdownError,
  guideLinkHref,
  parseGuideMarkdown,
  type GuideBlock,
  type GuideInline,
  type GuideTextBlock,
} from "@/lib/guide-markdown";

/**
 * 記事を書く画面の本文（TipTap の文書）と、保存する Markdown（docs/content/guides.md の小さな部分集合）の往復。
 *
 * 決めごと（#923）:
 * - 公開ページが読む形 `parseGuideMarkdown` が正。本文を開くとき、書き戻した Markdown を同じ読み方で読み直し、
 *   意味（文字・太字・斜体・リンク・確認の印・表・囲み・写真）が変わるなら、開かずに理由を言う（`UnsupportedWriteContentError`）。
 *   往復で意味が変わる本文を、黙って書き換えることはない。
 * - 開いて何も変えなければ、保存は起きない。編集器は、利用者が変えたときだけ Markdown を作る（WriteRichTextEditor）。
 */

export type UnsupportedWriteDetail = {
  /** 読み取れなかった行（1 から）。Markdown の読み取りで見つかったときだけ。 */
  readonly line?: number;
  /** その行の頭の部分。画面に出して、どこかを示す。 */
  readonly excerpt?: string;
};

export class UnsupportedWriteContentError extends Error {
  readonly line: number | null;
  readonly excerpt: string | null;
  constructor(message = "この本文には現在の編集画面で安全に扱えない内容があります。", detail: UnsupportedWriteDetail = {}) {
    super(message);
    this.name = "UnsupportedWriteContentError";
    this.line = detail.line ?? null;
    this.excerpt = detail.excerpt ?? null;
  }
}

export function writeLinkHref(value: string): string | null {
  if (value.includes("(") || value.includes(")")) return null;
  return guideLinkHref(value)?.href ?? null;
}

/** 表の列揃え（`:---` `:---:` `---:`）。公開ページには出ないが、書いた人の指定なので、往復で失わない。 */
export type WriteTableAlign = "left" | "center" | "right" | null;
const CELL_TYPES = ["tableHeader", "tableCell"] as const;

/**
 * 本文の写真の説明は任意（オーナー決定 2026-12-02）。保存する Markdown の写真の行 `![説明](niho-guide-asset:…)` は、説明が空だと
 * store も公開ページの読み取りも受け付けない。そこで、Markdown にするときは、説明が空の写真に `photoAlt`（記事の題。題が無ければ「写真」／
 * 「Photo」）を入れ、開くときは、説明が `photoAlt` と同じ写真を「空」として見せる。往復で同じ文字になるので、何も失わない。
 */
export type WriteDocumentOptions = { readonly photoAlt?: string };

export function photoAltFor(title: string, language: "ja" | "en"): string {
  const text = title.replace(/\s+/g, " ").trim().slice(0, 300).trim();
  return text || (language === "en" ? "Photo" : "写真");
}

/** 説明が空の（記事の題を使う）記事専用の写真が、本文にあるか。 */
export function hasEmptyPhotoAlt(document: JSONContent): boolean {
  let found = false;
  const visit = (node: JSONContent) => {
    if (node.type === "guideFigure" && typeof node.attrs?.assetId === "string" && !String(node.attrs.alt ?? "").trim()) found = true;
    for (const child of node.content ?? []) visit(child);
  };
  visit(document);
  return found;
}

type Marks = NonNullable<JSONContent["marks"]>;

function inlineToContent(inline: readonly GuideInline[], marks: Marks = []): JSONContent[] {
  return inline.flatMap((node): JSONContent[] => {
    if (node.type === "confirm") return [{ type: "guideConfirm", attrs: { value: node.value }, ...(marks.length ? { marks } : {}) }];
    if (node.type === "text") return node.value ? [{ type: "text", text: node.value, ...(marks.length ? { marks } : {}) }] : [];
    const mark = node.type === "strong" ? { type: "bold" }
      : node.type === "em" ? { type: "italic" }
        : { type: "link", attrs: { href: node.href } };
    return inlineToContent(node.children, [...marks, mark]);
  });
}

function textNode(block: GuideTextBlock): JSONContent {
  if (block.type === "paragraph") return { type: "paragraph", content: inlineToContent(block.children) };
  return {
    type: block.ordered ? "orderedList" : "bulletList",
    content: block.items.map((item) => ({ type: "listItem", content: [{ type: "paragraph", content: inlineToContent(item) }] })),
  };
}

/** 表の区切りの行（`| :--- | ---: |`）から、列ごとの揃え。 */
function separatorAligns(row: string): WriteTableAlign[] {
  return row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell): WriteTableAlign => {
    const value = cell.trim();
    const start = value.startsWith(":");
    const end = value.endsWith(":") && value.length > 1;
    return start && end ? "center" : start ? "left" : end ? "right" : null;
  });
}

/** 本文にある表を上から順に、列揃えの並びで。表は本文の直下にしかなく、`|` で始まる連続した行がひとつの表。 */
function tableAlignments(markdown: string): WriteTableAlign[][] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n").map((line) => line.trimEnd());
  const found: WriteTableAlign[][] = [];
  for (let index = 0; index < lines.length; index++) {
    if (!lines[index]!.startsWith("|")) continue;
    found.push(separatorAligns(lines[index + 1] ?? ""));
    while (index < lines.length && lines[index]!.startsWith("|")) index++;
    index--;
  }
  return found;
}

function tableToContent(block: Extract<GuideBlock, { type: "table" }>, aligns: readonly WriteTableAlign[]): JSONContent {
  const cell = (type: (typeof CELL_TYPES)[number], inline: readonly GuideInline[], column: number): JSONContent => ({
    type, attrs: { align: aligns[column] ?? null }, content: [{ type: "paragraph", content: inlineToContent(inline) }],
  });
  return {
    type: "table",
    content: [
      { type: "tableRow", content: block.head.map((inline, column) => cell("tableHeader", inline, column)) },
      ...block.rows.map((row): JSONContent => ({ type: "tableRow", content: row.map((inline, column) => cell("tableCell", inline, column)) })),
    ],
  };
}

function excerptOf(line: string | undefined): string | undefined {
  const text = line?.trim();
  if (!text) return undefined;
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}

export function markdownToWriteDocument(markdown: string, options: WriteDocumentOptions = {}): JSONContent {
  let blocks: GuideBlock[];
  try { blocks = parseGuideMarkdown(markdown); }
  catch (error) {
    if (!(error instanceof GuideMarkdownError)) throw error;
    const excerpt = excerptOf(markdown.replace(/\r\n?/g, "\n").split("\n")[error.line - 1]);
    throw new UnsupportedWriteContentError(error.message, { line: error.line, ...(excerpt ? { excerpt } : {}) });
  }
  const aligns = tableAlignments(markdown);
  let tables = 0;
  const content = blocks.map((block): JSONContent => {
    if (block.type === "heading") return { type: "heading", attrs: { level: block.level }, content: inlineToContent(block.children) };
    if (block.type === "paragraph" || block.type === "list") return textNode(block);
    if (block.type === "note") return { type: "guideNote", content: block.blocks.map(textNode) };
    if (block.type === "table") return tableToContent(block, aligns[tables++] ?? []);
    return {
      type: "guideFigure",
      // 写真の説明つきの本文写真は、公開ページ側の読み取りが受け付けない（写真は説明を「alt」だけで持つ）。旧形式（URL）の写真は、行をそのまま持つ。
      attrs: block.assetId
        ? { assetId: block.assetId, alt: options.photoAlt !== undefined && block.alt === options.photoAlt ? "" : block.alt }
        : { assetId: null, alt: block.alt, originalMarkdown: block.source },
    };
  });
  // 表・囲み・写真で終わる本文には、続きを書ける空の段落を置く（空の段落は、Markdown には出ない）。
  if (!content.length || ["table", "guideNote", "guideFigure"].includes(content.at(-1)!.type ?? "")) content.push({ type: "paragraph" });
  const document = { type: "doc", content } satisfies JSONContent;
  const saved = writeDocumentToMarkdown(document, options);
  if (!sameMeaning(blocks, parseGuideMarkdown(saved))) {
    throw new UnsupportedWriteContentError("この本文は、この画面で書き直すと意味が変わるおそれがあります。");
  }
  return document;
}

// ---- Markdown へ -------------------------------------------------------------------------------------------------

const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/g;
function escapeText(value: string): string {
  if (value.includes("\n") || value.includes("\r")) throw new UnsupportedWriteContentError("本文内の改行を保存できません。段落を分けてください。");
  return value.replace(ASCII_PUNCTUATION, "\\$&");
}

type Mark = Marks[number];
type Run = { text: string; raw: boolean; marks: Mark[] };
type Piece = { readonly text: string; readonly raw: boolean; readonly bold: boolean; readonly italic: boolean };

function markKey(marks: readonly Mark[]) {
  return marks.map((mark) => `${mark.type}:${mark.type === "link" ? String(mark.attrs?.href ?? "") : ""}`).sort().join("|");
}

/** 確認の印 `[CONFIRM: …]`。中は文字だけ。`[` `]` は、保存の側（store）が正しく読めないので使わない。 */
function confirmText(node: JSONContent): string {
  const value = node.attrs?.value;
  if (typeof value !== "string" || !value.trim()) throw new UnsupportedWriteContentError("確認の印に、確かめることを入れてください。");
  const text = value.replace(/\s+/g, " ").trim();
  if (/[[\]]/.test(text)) throw new UnsupportedWriteContentError("確認の印の中には、「[」「]」は使えません。");
  return `[CONFIRM: ${escapeText(text)}]`;
}

function runsOf(content: JSONContent[]): Run[] {
  const runs: Run[] = [];
  for (const node of content) {
    const marks = node.marks ?? [];
    const types = marks.map((mark) => mark.type);
    if (new Set(types).size !== types.length || types.some((type) => !["bold", "italic", "link"].includes(type))) throw new UnsupportedWriteContentError("未対応の文字装飾があります。");
    if (node.type === "guideConfirm") {
      if (types.includes("link")) throw new UnsupportedWriteContentError("確認の印は、リンクの中には入れられません。");
      runs.push({ text: confirmText(node), raw: true, marks: [...marks] });
      continue;
    }
    if (node.type !== "text" || typeof node.text !== "string" || node.content?.length) throw new UnsupportedWriteContentError("本文に未対応の要素があります。");
    const previous = runs.at(-1);
    if (previous && !previous.raw && markKey(previous.marks) === markKey(marks)) previous.text += node.text;
    else runs.push({ text: node.text, raw: false, marks: [...marks] });
  }
  return runs;
}

const hrefOf = (run: Run): string | null => {
  const link = run.marks.find((mark) => mark.type === "link");
  return link === undefined ? null : typeof link.attrs?.href === "string" ? link.attrs.href : "";
};

const piece = (run: Run): Piece => ({ text: run.text, raw: run.raw, bold: run.marks.some((mark) => mark.type === "bold"), italic: run.marks.some((mark) => mark.type === "italic") });

/** 印の外に出す前後の空白を取り除く（`**` や `*` の内側は、文字に触れていないと読めない）。 */
function peel(group: readonly Piece[]): { lead: string; core: Piece[]; trail: string } {
  const core = [...group];
  let lead = "";
  let trail = "";
  while (core.length && !core[0]!.raw && !core[0]!.text.trim()) lead += core.shift()!.text;
  if (core.length && !core[0]!.raw) {
    const space = core[0]!.text.match(/^\s+/)?.[0] ?? "";
    lead += space;
    core[0] = { ...core[0]!, text: core[0]!.text.slice(space.length) };
  }
  while (core.length && !core.at(-1)!.raw && !core.at(-1)!.text.trim()) trail = core.pop()!.text + trail;
  if (core.length && !core.at(-1)!.raw) {
    const space = core.at(-1)!.text.match(/\s+$/)?.[0] ?? "";
    trail = space + trail;
    core[core.length - 1] = { ...core.at(-1)!, text: core.at(-1)!.text.slice(0, core.at(-1)!.text.length - space.length) };
  }
  return { lead, core, trail };
}

/**
 * 太字と斜体。同じ文字の太字と斜体の重ねは、長く続くほうを外にして入れ子にする（`**a *b* c**`、`***a***`、`*a **b***`）。
 * 交差する（片方が、もう片方の途中で終わる）重なりは、この形では書けない。そのときは書いたあとの読み直しで見つけて断る。
 */
function emphasis(pieces: readonly Piece[]): string {
  let out = "";
  let index = 0;
  while (index < pieces.length) {
    const first = pieces[index]!;
    if (!first.bold && !first.italic) { out += first.raw ? first.text : escapeText(first.text); index++; continue; }
    const spanEnd = (mark: "bold" | "italic") => { let end = index; while (end < pieces.length && pieces[end]![mark]) end++; return end; };
    const boldEnd = first.bold ? spanEnd("bold") : 0;
    const italicEnd = first.italic ? spanEnd("italic") : 0;
    const mark = boldEnd >= italicEnd ? "bold" : "italic";
    const end = mark === "bold" ? boldEnd : italicEnd;
    const { lead, core, trail } = peel(pieces.slice(index, end).map((item) => ({ ...item, [mark]: false })));
    if (!core.length) out += escapeText(lead + trail);
    else {
      const body = emphasis(core);
      out += `${escapeText(lead)}${mark === "bold" ? `**${body}**` : `*${body}*`}${escapeText(trail)}`;
    }
    index = end;
  }
  return out;
}

function linkGroup(group: readonly Run[], href: string): string {
  const safe = writeLinkHref(href);
  if (!safe) throw new UnsupportedWriteContentError("安全でないリンクがあります。");
  if (group.some((run) => run.raw)) throw new UnsupportedWriteContentError("確認の印は、リンクの中には入れられません。");
  const { lead, core, trail } = peel(group.map(piece));
  if (!core.length) return escapeText(lead + trail);
  return `${escapeText(lead)}[${emphasis(core)}](${safe})${escapeText(trail)}`;
}

/** 文字の並び。続くリンクの文字は、太字や斜体をはさんでも、ひとつのリンクにまとめて書く。 */
function inline(content: JSONContent[] | undefined): string {
  if (!content?.length) return "";
  const runs = runsOf(content);
  let out = "";
  for (let index = 0; index < runs.length;) {
    const href = hrefOf(runs[index]!);
    let end = index;
    while (end < runs.length && hrefOf(runs[end]!) === href) end++;
    const group = runs.slice(index, end);
    out += href === null ? emphasis(group.map(piece)) : linkGroup(group, href);
    index = end;
  }
  return out;
}

function list(node: JSONContent, ordered: boolean): string {
  if (!node.content?.length) throw new UnsupportedWriteContentError("空のリストは保存できません。");
  return node.content.map((item, index) => {
    if (item.type !== "listItem" || item.content?.length !== 1 || item.content[0]?.type !== "paragraph") throw new UnsupportedWriteContentError("入れ子のリストは保存できません。");
    const text = inline(item.content[0].content);
    if (!text.trim()) throw new UnsupportedWriteContentError("空のリスト項目は保存できません。");
    return `${ordered ? `${index + 1}.` : "-"} ${text}`;
  }).join("\n");
}

function figure(node: JSONContent, options: WriteDocumentOptions): string {
  const assetId = node.attrs?.assetId;
  const alt: unknown = node.attrs?.alt;
  if (assetId === null && typeof node.attrs?.originalMarkdown === "string") return node.attrs.originalMarkdown;
  if (typeof assetId !== "string" || !GUIDE_ASSET_UUID_V4.test(assetId) || typeof alt !== "string") throw new UnsupportedWriteContentError("本文の写真の情報が正しくありません。");
  // 説明が空なら、記事の題を使う（保存する形が、空の説明を持てないため）。
  const text = alt.trim() || options.photoAlt?.trim() || "";
  if (!text) throw new UnsupportedWriteContentError("本文の写真の説明文を、入れられませんでした。");
  if (text.length > 300) throw new UnsupportedWriteContentError("本文の写真の説明文は300文字以内にしてください。");
  return `![${escapeText(text)}](${GUIDE_ASSET_URI_PREFIX}${assetId})`;
}

const SEPARATOR: Record<"left" | "center" | "right" | "none", string> = { left: ":---", center: ":---:", right: "---:", none: "---" };

/** 公開ページと store が読める表（見出しの行・区切りの行・本文の行。各行の列の数が同じ、行の先頭は空にしない）。 */
function table(node: JSONContent): string {
  const rows = node.content ?? [];
  if (rows.length < 2) throw new UnsupportedWriteContentError("表には、見出しの行のほかに、少なくとも1行が要ります。");
  const cells = rows.map((row) => {
    if (row.type !== "tableRow") throw new UnsupportedWriteContentError("表の中に未対応の要素があります。");
    return (row.content ?? []).map((cell) => {
      if (!CELL_TYPES.includes(cell.type as (typeof CELL_TYPES)[number])) throw new UnsupportedWriteContentError("表の中に未対応の要素があります。");
      const spans = [cell.attrs?.colspan ?? 1, cell.attrs?.rowspan ?? 1];
      if (spans.some((span) => span !== 1)) throw new UnsupportedWriteContentError("セルを結合した表は保存できません。");
      if (cell.content?.length !== 1 || cell.content[0]?.type !== "paragraph") throw new UnsupportedWriteContentError("表のセルには、文字だけを入れてください。");
      const align: unknown = cell.attrs?.align;
      const kind: keyof typeof SEPARATOR = align === "left" || align === "center" || align === "right" ? align : "none";
      return { text: inline(cell.content[0].content), align: kind };
    });
  });
  const width = cells[0]!.length;
  if (!width) throw new UnsupportedWriteContentError("表には、少なくとも1列が要ります。");
  if (cells.some((row) => row.length !== width)) throw new UnsupportedWriteContentError("表の各行の、列の数をそろえてください。");
  if (cells[0]!.some((cell, column) => column > 0 && !cell.text.trim())) throw new UnsupportedWriteContentError("表の見出しの行に、空の列があります。左はしの角のほかは、見出しの文字が要ります。");
  if (cells.slice(1).some((row) => !row[0]!.text.trim())) throw new UnsupportedWriteContentError("表の各行の左はし（行の見出し）は、空にできません。");
  const line = (row: readonly string[]) => `| ${row.join(" | ")} |`;
  return [
    line(cells[0]!.map((cell) => cell.text)),
    line(cells[0]!.map((cell) => SEPARATOR[cell.align])),
    ...cells.slice(1).map((row) => line(row.map((cell) => cell.text))),
  ].join("\n");
}

type Context = { readonly inNote: boolean; readonly options: WriteDocumentOptions };

function blockToMarkdown(node: JSONContent, context: Context): string[] {
  if (node.type === "paragraph") { const text = inline(node.content); return text ? [text] : []; }
  if (node.type === "bulletList") return [list(node, false)];
  if (node.type === "orderedList") return [list(node, true)];
  if (context.inNote) throw new UnsupportedWriteContentError("囲みの中には、文章と箇条書きだけを入れられます。");
  if (node.type === "heading") {
    const level = node.attrs?.level;
    if (level !== 2 && level !== 3) throw new UnsupportedWriteContentError("本文の見出しは H2 または H3 にしてください。");
    const text = inline(node.content);
    if (!text.trim()) throw new UnsupportedWriteContentError("空の見出しは保存できません。");
    return [`${"#".repeat(level)} ${text}`];
  }
  if (node.type === "guideFigure") return [figure(node, context.options)];
  if (node.type === "table") return [table(node)];
  if (node.type === "guideNote") {
    const inner = (node.content ?? []).flatMap((child) => blockToMarkdown(child, { inNote: true, options: context.options }));
    // 空の囲みは、何も書かれていないのと同じ（空の段落と同じ扱い）。
    return inner.length ? [`:::note\n${inner.join("\n\n")}\n:::`] : [];
  }
  throw new UnsupportedWriteContentError();
}

export function writeDocumentToMarkdown(document: JSONContent, options: WriteDocumentOptions = {}): string {
  if (document.type !== "doc") throw new UnsupportedWriteContentError();
  const markdown = (document.content ?? []).flatMap((node) => blockToMarkdown(node, { inNote: false, options })).join("\n\n");
  try { parseGuideMarkdown(markdown); }
  catch (error) {
    if (!(error instanceof GuideMarkdownError)) throw error;
    throw new UnsupportedWriteContentError("太字・斜体・リンクの重なりが、保存できる書き方に収まりません。重なる範囲をそろえてください。");
  }
  return markdown;
}

// ---- 意味が同じか ------------------------------------------------------------------------------------------------

type Meaning = { text: string; bold: boolean; italic: boolean; href: string | null; confirm: boolean };

function meaningRuns(children: readonly GuideInline[], state: Omit<Meaning, "text" | "confirm"> = { bold: false, italic: false, href: null }): Meaning[] {
  return children.flatMap((node): Meaning[] => {
    if (node.type === "text") return [{ ...state, text: node.value, confirm: false }];
    if (node.type === "confirm") return [{ ...state, text: node.value, confirm: true }];
    if (node.type === "strong") return meaningRuns(node.children, { ...state, bold: true });
    if (node.type === "em") return meaningRuns(node.children, { ...state, italic: true });
    return meaningRuns(node.children, { ...state, href: node.href });
  });
}

/** 文字・太字・斜体・リンク・確認の印。空白の文字には、印の有無を問わない（見た目に出ない）。 */
function inlineMeaning(children: readonly GuideInline[]): string {
  const pieces: Meaning[] = [];
  for (const run of meaningRuns(children)) {
    const parts = run.confirm ? [run.text] : run.text.split(/(\s+)/).filter(Boolean);
    for (const part of parts) {
      const blank = !run.confirm && !part.trim();
      const next: Meaning = blank ? { text: part, bold: false, italic: false, href: null, confirm: false } : { ...run, text: part };
      const last = pieces.at(-1);
      if (last && !next.confirm && !last.confirm && last.bold === next.bold && last.italic === next.italic && last.href === next.href) last.text += next.text;
      else pieces.push(next);
    }
  }
  return JSON.stringify(pieces);
}

function textBlockMeaning(block: GuideTextBlock): unknown {
  return block.type === "paragraph"
    ? { p: inlineMeaning(block.children) }
    : { l: block.ordered, items: block.items.map(inlineMeaning) };
}

function blockMeaning(block: GuideBlock): unknown {
  switch (block.type) {
    case "heading": return { h: block.level, text: inlineMeaning(block.children) };
    case "paragraph":
    case "list": return textBlockMeaning(block);
    case "note": return { note: block.blocks.map(textBlockMeaning) };
    case "table": return { table: [block.head.map(inlineMeaning), ...block.rows.map((row) => row.map(inlineMeaning))] };
    case "figure": return { figure: block.src, alt: block.alt, caption: block.caption ? inlineMeaning(block.caption) : null };
  }
}

function sameMeaning(before: readonly GuideBlock[], after: readonly GuideBlock[]): boolean {
  return JSON.stringify(before.map(blockMeaning)) === JSON.stringify(after.map(blockMeaning));
}

/** 本文に、旧形式（URL）の写真があるか。store は、この形の写真がある下書きの保存を断る（記事専用の写真だけを受け付ける）。 */
export function legacyPhotoCount(document: JSONContent): number {
  let count = 0;
  const visit = (node: JSONContent) => {
    if (node.type === "guideFigure" && node.attrs?.assetId === null) count++;
    for (const child of node.content ?? []) visit(child);
  };
  visit(document);
  return count;
}

/** 読み取れない本文の理由を、画面に出す文にする。 */
export function unsupportedBodyReason(error: UnsupportedWriteContentError): string {
  return error.line === null
    ? error.message
    : `${error.line} 行目${error.excerpt ? `「${error.excerpt}」` : ""}の書き方を、この画面では扱えません。`;
}

/** 本文を編集器で開く。開けない本文は、何が読めないかを返す（本文は変えない）。 */
export function openWriteBody(markdown: string, options: WriteDocumentOptions = {}): { readonly document: JSONContent | null; readonly problem: string | null } {
  try { return { document: markdownToWriteDocument(markdown, options), problem: null }; }
  catch (error) {
    if (error instanceof UnsupportedWriteContentError) return { document: null, problem: unsupportedBodyReason(error) };
    throw error;
  }
}

/** 題の ASCII の部分から作る URL の語。ASCII が無ければ空（日本語の題など）。 */
export function asciiSlugOf(title: string): string {
  return title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 160).replace(/-+$/g, "");
}

export function slugFromTitle(title: string, fallback: string): string {
  return asciiSlugOf(title) || `draft-${fallback.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "article"}`;
}

export function createSlugFallback(id: string, now = new Date()): string {
  const date = now.toISOString().slice(0, 10).replaceAll("-", "");
  const suffix = id.replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 12);
  return `${date}-${suffix}`;
}
