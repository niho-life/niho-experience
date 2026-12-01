import { GUIDE_ASSET_URI_PREFIX } from "@niho-experience/experience-domain";
import type { Translator } from "./anthropic";
import { GUIDE_TRANSLATION_MAX_LENGTH, guideChunkToOtherLanguage } from "./prompts";

/*
 * 記事 (#928): an article of the writing screen translated into the other language, in chunks, and checked against its source before
 * anything is made of it. Nothing here logs or keeps a word of the article: it is text in, text out.
 */

/**
 * A chunk of about this many characters is one request; a long article is several (never cut inside a note or a table). Small enough
 * that one call ends well inside its limit, and that its answer (a Japanese chunk of this size is about twice as many tokens, plus the JSON
 * and the thinking) fits the 16,000 tokens a request may answer in: see `guide-article.test.ts`.
 */
export const GUIDE_CHUNK_CHARACTERS = 3_000;
/** Chunks are translated this many at a time. */
export const GUIDE_TRANSLATION_CONCURRENCY = 4;
/**
 * The whole translation ends within this time or makes nothing: the request must answer before the proxy in front of the server gives up
 * (about 100 seconds). One call takes up to `GUIDE_CALL_LIMIT_MS`, and never past what is left of this.
 */
export const GUIDE_TRANSLATION_DEADLINE_MS = 80_000;
export const GUIDE_CALL_LIMIT_MS = 50_000;
/**
 * An article of more chunks than this is not translated in one go: at the concurrency above this is two rounds of calls, which end
 * inside the deadline. A longer one is written in the other language by hand, or translated in parts.
 */
export const GUIDE_MAX_CHUNKS = 8;

const FIGURE_LINE = /^!\[[^\]]*\]\(niho-guide-asset:[^)]+\)$/;
const NOTE_OPEN = ":::note";
const NOTE_CLOSE = ":::";

/** The article's blocks (paragraphs, headings, lists, tables, notes, photos), as they are separated by blank lines; a note is one block. */
export function guideBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  let current: string[] = [];
  let inNote = false;
  const flush = () => {
    if (current.length > 0) blocks.push(current.join("\n"));
    current = [];
  };
  for (const raw of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (line === NOTE_OPEN && !inNote) {
      flush();
      inNote = true;
      current.push(raw);
      continue;
    }
    if (line === NOTE_CLOSE && inNote) {
      current.push(raw);
      inNote = false;
      flush();
      continue;
    }
    if (!line && !inNote) {
      flush();
      continue;
    }
    current.push(raw);
  }
  flush();
  return blocks;
}

/** The article's text in chunks of about `limit` characters, cut only between blocks, in order. */
export function splitGuideMarkdown(markdown: string, limit = GUIDE_CHUNK_CHARACTERS): string[] {
  const chunks: string[] = [];
  let current: string[] = [];
  let length = 0;
  for (const block of guideBlocks(markdown)) {
    if (current.length > 0 && length + block.length + 2 > limit) {
      chunks.push(current.join("\n\n"));
      current = [];
      length = 0;
    }
    current.push(block);
    length += block.length + 2;
  }
  if (current.length > 0) chunks.push(current.join("\n\n"));
  return chunks;
}

/** What the page and the store read of an article's text, without its words: the kinds of its blocks, its photos, links and [CONFIRM:] markers. */
export type GuideShape = {
  readonly blocks: readonly string[];
  readonly photos: readonly string[];
  readonly links: readonly string[];
  readonly confirms: number;
};

function blockKind(block: string): string {
  const lines = block.split("\n").map((line) => line.trim());
  const first = lines[0] ?? "";
  if (first === NOTE_OPEN) {
    // A note: what is inside it is shaped too (a note holds paragraphs, lists and the like).
    const inner = lines.slice(1, lines.lastIndexOf(NOTE_CLOSE));
    return `note[${guideBlocks(inner.join("\n")).map(blockKind).join(",")}]`;
  }
  const heading = /^(#{1,6})\s/.exec(first);
  if (heading) return `h${heading[1]!.length}`;
  if (FIGURE_LINE.test(first) && lines.length === 1) return "photo";
  if (first.startsWith("|")) return `table:${lines.map((line) => (line.match(/\|/g) ?? []).length).join(",")}`;
  if (/^[-*+]\s/.test(first)) return `ul:${lines.length}`;
  if (/^\d{1,3}[.)]\s/.test(first)) return `ol:${lines.length}`;
  return "p";
}

export function guideShape(markdown: string): GuideShape {
  const blocks = guideBlocks(markdown);
  return {
    blocks: blocks.map(blockKind),
    photos: [...markdown.matchAll(new RegExp(`\\]\\(${GUIDE_ASSET_URI_PREFIX}([^)]+)\\)`, "g"))].map((match) => match[1]!.toLowerCase()),
    links: [...markdown.matchAll(/\]\((?!niho-guide-asset:)([^)\s]+)\)/g)].map((match) => match[1]!),
    confirms: (markdown.match(/\[CONFIRM:/g) ?? []).length,
  };
}

/** Why a translation is not the source's shape (a short reason, never its words), or null when it is. */
export function guideShapeMismatch(source: string, translated: string): string | null {
  const a = guideShape(source);
  const b = guideShape(translated);
  if (a.blocks.length !== b.blocks.length || a.blocks.some((kind, index) => kind !== b.blocks[index])) return "blocks";
  if (a.photos.length !== b.photos.length || a.photos.some((id, index) => id !== b.photos[index])) return "photos";
  if (a.links.length !== b.links.length || a.links.some((url, index) => url !== b.links[index])) return "links";
  if (a.confirms !== b.confirms) return "confirm";
  return null;
}

/** The article's own photos named by `niho-guide-asset:` in the text, in order (each once). */
export function guidePhotoIds(markdown: string): string[] {
  return [...new Set(guideShape(markdown).photos)];
}

/** The text with each photo's id replaced by the id of its copy. */
export function remapGuidePhotos(markdown: string, copies: ReadonlyMap<string, string>): string {
  return markdown.replace(new RegExp(`(\\]\\(${GUIDE_ASSET_URI_PREFIX})([^)]+)\\)`, "g"), (whole, head: string, id: string) => {
    const copy = copies.get(id.toLowerCase());
    return copy === undefined ? whole : `${head}${copy})`;
  });
}

export type GuideTranslation = {
  readonly title: string;
  readonly description: string;
  readonly coverAlt?: string;
  readonly markdown: string;
};
export type GuideTranslationResult =
  | { readonly ok: true; readonly translation: GuideTranslation }
  | { readonly ok: false; readonly failure: "unavailable" | "refused" | "unusable" | "too_long" };

export const GUIDE_LIMITS = { title: 110, description: 160, alt: 300 } as const;

/** The longest start of `text` that ends at the end of a sentence, else of a clause, else of a word, and is at most `max` long; null when none does. */
function fitAtBoundary(text: string, max: number): string | null {
  const window = text.slice(0, max + 1);
  const ends = (pattern: RegExp): number => {
    let found = -1;
    for (const match of window.matchAll(pattern)) {
      const end = match.index! + match[0].length;
      if (end <= max) found = end;
    }
    return found;
  };
  // A sentence: 。！？ at once, or . ! ? followed by a space or the end; then a clause: 、 or , ; then a word: a space.
  for (const pattern of [/[。！？]|[.!?](?=\s|$)/g, /[、，]|[,;](?=\s)/g, /\s+/g]) {
    const end = ends(pattern);
    if (end > 0) {
      const cut = text.slice(0, end).replace(/[\s,;:、，\-–—]+$/u, "");
      if (cut.length > 0) return cut;
    }
  }
  return null;
}

/** A title that fits: whole, or cut at the end of a sentence, a clause or a word (a hard cut only where there is none; a title is never empty). */
export function fitTitle(text: string, max: number = GUIDE_LIMITS.title): string {
  const value = text.trim();
  return value.length <= max ? value : fitAtBoundary(value, max) ?? value.slice(0, max).trimEnd();
}

/** A description that fits: whole, or cut at the end of a sentence, a clause or a word; empty where there is no such place (the writer writes it). */
export function fitDescription(text: string, max: number = GUIDE_LIMITS.description): string {
  const value = text.trim();
  return value.length <= max ? value : fitAtBoundary(value, max) ?? "";
}

/** A photo's description that fits (never empty): cut at a boundary, or hard where there is none. */
export function fitAlt(text: string, max: number = GUIDE_LIMITS.alt): string {
  return fitTitle(text, max);
}

/** What the store's plain-text subset of a photo's description does not allow is left out (it would make the line not a photo). */
function plainAlt(text: string): string {
  return text.replace(/[\\\[\]`_*~<&]/g, "").replace(/\s+/g, " ").trim();
}

const FIGURE_LINE_PARTS = /^!\[(.*)\]\((niho-guide-asset:[^)]+)\)$/;

/** Each photo line's description made to fit (and plain), where the translation made it longer; the rest of the text is not touched. */
export function fitFigureAlts(markdown: string, sourceMarkdown: string): string {
  const sourceAlts = sourceMarkdown.split("\n").flatMap((line) => FIGURE_LINE_PARTS.exec(line.trim())?.[1] ?? []).map(plainAlt);
  let index = 0;
  return markdown.split("\n").map((line) => {
    const parts = FIGURE_LINE_PARTS.exec(line.trim());
    if (parts === null) return line;
    const alt = fitAlt(plainAlt(parts[1]!)) || fitAlt(sourceAlts[index] ?? "") || "photo";
    index += 1;
    return `![${alt}](${parts[2]})`;
  }).join("\n");
}

function textOf(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** One reply's JSON: an object with only the keys asked (all strings). */
function replyFields(text: string, keys: readonly string[]): Record<string, string> | null {
  let value: unknown;
  // The reply is asked to be bare JSON; a fence around it is tolerated, nothing else.
  try { value = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")); } catch { return null; }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== keys.length || !keys.every((key) => textOf(record[key]) !== null)) return null;
  return Object.fromEntries(keys.map((key) => [key, record[key] as string]));
}

export type GuideTranslationOptions = {
  readonly deadlineMs?: number;
  readonly callLimitMs?: number;
  readonly concurrency?: number;
  readonly now?: () => number;
};

/**
 * The article in the other language. The first request carries the title, the description and the cover's alt text with the first
 * chunk of the text; the rest of the text follows, several chunks at a time. The whole thing ends within the deadline or makes nothing
 * (`unavailable`): no call runs past what is left of it, and the first failure ends the rest at once.
 *
 * The title, the description and the photos' descriptions have limits of their own, and a translation is often longer than its source
 * (a Japanese description of 160 characters is about 300 in English). They are asked to fit and, where they do not, cut at the end of a
 * sentence, a clause or a word: a description that cannot be cut there is left empty, to be written; none of it fails the translation.
 * The text is strict: it is used only when its shape is the source's exactly.
 */
export async function translateGuideArticle(
  translator: Translator,
  source: { readonly language: "en" | "ja"; readonly title: string; readonly description: string; readonly coverAlt?: string; readonly markdown: string },
  options: GuideTranslationOptions = {},
): Promise<GuideTranslationResult> {
  const { deadlineMs = GUIDE_TRANSLATION_DEADLINE_MS, callLimitMs = GUIDE_CALL_LIMIT_MS, concurrency = GUIDE_TRANSLATION_CONCURRENCY, now = Date.now } = options;
  const chunks = splitGuideMarkdown(source.markdown);
  if (chunks.length > GUIDE_MAX_CHUNKS) return { ok: false, failure: "too_long" };
  if (chunks.length === 0) chunks.push("");
  const deadline = now() + deadlineMs;
  let failure: "unavailable" | "refused" | "unusable" | null = null;
  let head: { title: string; description: string; coverAlt?: string } | null = null;
  const parts: (string | null)[] = chunks.map(() => null);
  let next = 0;
  let ended!: (reason: "failed") => void;
  const failed = new Promise<"failed">((resolve) => { ended = resolve; });
  const fail = (reason: "unavailable" | "refused" | "unusable") => { failure ??= reason; ended("failed"); };

  const work = async (): Promise<void> => {
    while (failure === null) {
      const index = next++;
      if (index >= chunks.length) return;
      const remaining = deadline - now();
      if (remaining <= 0) return fail("unavailable");
      const first = index === 0;
      const keys = first ? ["title", "description", ...(source.coverAlt === undefined ? [] : ["coverAlt"]), "markdown"] : ["markdown"];
      let result: Awaited<ReturnType<Translator>>;
      try {
        result = await translator(guideChunkToOtherLanguage({
          ...(first ? { title: source.title, description: source.description, ...(source.coverAlt === undefined ? {} : { coverAlt: source.coverAlt }) } : {}),
          markdown: chunks[index]!,
        }, source.language), { maxLength: GUIDE_TRANSLATION_MAX_LENGTH, timeoutMs: Math.min(callLimitMs, remaining) });
      } catch {
        return fail("unavailable");
      }
      if (failure !== null) return;
      if (!result.ok) return fail(result.failure);
      const fields = replyFields(result.text, keys);
      if (fields === null) return fail("unusable");
      if (first) head = { title: fields.title!, description: fields.description!, ...(source.coverAlt === undefined ? {} : { coverAlt: fields.coverAlt! }) };
      parts[index] = fields.markdown!.trim();
    }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => { timer = setTimeout(() => resolve("late"), deadlineMs); });
  try {
    const outcome = await Promise.race([Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, work)).then(() => "done" as const), failed, late]);
    if (outcome === "late") fail("unavailable");
  } finally {
    clearTimeout(timer);
  }
  if (failure !== null) return { ok: false, failure };
  if (head === null || parts.some((part) => part === null)) return { ok: false, failure: "unavailable" };

  const markdown = fitFigureAlts(parts.join("\n\n"), source.markdown);
  if (guideShapeMismatch(source.markdown, markdown) !== null) return { ok: false, failure: "unusable" };
  const title = fitTitle((head as { title: string }).title);
  if (!title) return { ok: false, failure: "unusable" };
  const description = fitDescription((head as { description: string }).description);
  const rawAlt = (head as { coverAlt?: string }).coverAlt;
  const coverAlt = rawAlt === undefined ? undefined : fitAlt(rawAlt) || fitAlt(source.coverAlt ?? "");
  return { ok: true, translation: { title, description, ...(coverAlt === undefined ? {} : { coverAlt }), markdown } };
}
