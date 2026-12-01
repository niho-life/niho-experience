import { GUIDE_ASSET_URI_PREFIX } from "@niho-experience/experience-domain";
import type { Translator } from "./anthropic";
import { GUIDE_TRANSLATION_MAX_LENGTH, guideChunkToOtherLanguage } from "./prompts";

/*
 * 記事 (#928): an article of the writing screen translated into the other language, in chunks, and checked against its source before
 * anything is made of it. Nothing here logs or keeps a word of the article: it is text in, text out.
 */

/** A chunk of about this many characters is one request; a long article is several (never cut inside a note or a table). */
export const GUIDE_CHUNK_CHARACTERS = 5_000;
/** An article that needs more chunks than this is not translated in one go (the time limit would end it). */
export const GUIDE_MAX_CHUNKS = 12;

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

/**
 * The article in the other language. The first request carries the title, the description and the cover's alt text with the first
 * chunk of the text; the rest of the text follows in order. The result is used only when its shape is the source's exactly.
 * One attempt per chunk (the translator never retries); the first failure ends it.
 */
export async function translateGuideArticle(
  translator: Translator,
  source: { readonly language: "en" | "ja"; readonly title: string; readonly description: string; readonly coverAlt?: string; readonly markdown: string },
): Promise<GuideTranslationResult> {
  const chunks = splitGuideMarkdown(source.markdown);
  if (chunks.length > GUIDE_MAX_CHUNKS) return { ok: false, failure: "too_long" };
  if (chunks.length === 0) chunks.push("");
  let head: { title: string; description: string; coverAlt?: string } | null = null;
  const parts: string[] = [];
  for (const [index, chunk] of chunks.entries()) {
    const first = index === 0;
    const keys = first ? ["title", "description", ...(source.coverAlt === undefined ? [] : ["coverAlt"]), "markdown"] : ["markdown"];
    const result = await translator(guideChunkToOtherLanguage({
      ...(first ? { title: source.title, description: source.description, ...(source.coverAlt === undefined ? {} : { coverAlt: source.coverAlt }) } : {}),
      markdown: chunk,
    }, source.language), { maxLength: GUIDE_TRANSLATION_MAX_LENGTH });
    if (!result.ok) return { ok: false, failure: result.failure };
    const fields = replyFields(result.text, keys);
    if (fields === null) return { ok: false, failure: "unusable" };
    if (first) head = { title: fields.title!.trim(), description: fields.description!.trim(), ...(source.coverAlt === undefined ? {} : { coverAlt: fields.coverAlt!.trim() }) };
    parts.push(fields.markdown!.trim());
  }
  const markdown = parts.join("\n\n");
  if (head === null || !head.title || head.title.length > 110 || head.description.length > 160 || (source.description && !head.description)) return { ok: false, failure: "unusable" };
  if (head.coverAlt !== undefined && (!head.coverAlt || head.coverAlt.length > 300)) return { ok: false, failure: "unusable" };
  if (guideShapeMismatch(source.markdown, markdown) !== null) return { ok: false, failure: "unusable" };
  return { ok: true, translation: { title: head.title, description: head.description, ...(head.coverAlt === undefined ? {} : { coverAlt: head.coverAlt }), markdown } };
}
