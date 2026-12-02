import { randomUUID } from "node:crypto";
import { parseGuideAssetFigureLine } from "@niho-experience/experience-domain";
import type { Pool, PoolClient } from "pg";
import {
  StoreAccessDeniedError,
  StoreConflictError,
  StoreGuideProductLinkUnavailableError,
  StoreNotFoundError,
  StorePermissionDeniedError,
  StoreValidationError,
} from "./errors.ts";
import { isAdminActorId } from "./admin-sessions.ts";
import { providerOpenSql } from "./public-publication-scope.ts";
import { isoValue, type DbRow } from "./rows.ts";
import { withTransaction } from "./transaction.ts";
import { assertNonEmptyText, assertStoreIdentifier } from "./validation.ts";

export type GuideArticleStatus = "DRAFT" | "PUBLISHED" | "STOPPED" | "OPS_STOPPED";
export type GuidePublicationVisibility = "PUBLIC" | "UNLISTED";
export type GuideMediaAssetState = "UPLOADING" | "READY" | "REVOKED";

export type GuideActorId = string;

export type GuideSubject =
  | { readonly kind: "WRITER" }
  | { readonly kind: "PROVIDER"; readonly providerId: string };

export interface GuideAuthor {
  readonly name: string;
  readonly role: string;
  readonly bio: string;
}

/** Markdown is stored and returned as Markdown. This store never accepts or returns rendered HTML. */
export interface GuideContent {
  readonly markdown: string;
  /**
   * New Experience-owned drafts declare their publication language explicitly. "en" is the English site's guide;
   * "ja" is a guide written in Japanese for the Japanese site's 読みもの (#154), which the English site never shows.
   */
  readonly language?: "en" | "ja";
  readonly author?: GuideAuthor;
  readonly checkedOn?: string;
}

export interface GuideCategory {
  readonly slug: string;
  readonly labelEn: string;
  readonly labelJa: string;
  readonly displayOrder: number;
}

export interface CreateGuideArticleInput {
  readonly id: string;
  readonly slug: string;
  readonly subject: GuideSubject;
  readonly title: string;
  readonly description?: string;
  readonly categorySlug?: string;
  readonly content?: GuideContent;
}

export interface SaveGuideDraftInput {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly categorySlug?: string;
  readonly content: GuideContent;
  /** undefined preserves the current cover, null removes it. */
  readonly cover?: GuideDraftCover | null;
  /** undefined preserves the current ordered selection. */
  readonly draftProductLinks?: readonly GuideProductLinkInput[];
}

/**
 * The other language's draft of an article (#928, Epic #924): made from empty, or from a translation the caller has already checked.
 * The caller has copied the photos (the cover and every figure of the text) to storage under fresh object keys before it asks;
 * this method records them for the new article in the same transaction that creates it, so it creates everything or nothing.
 */
export interface CreateGuideCounterpartInput {
  /** The new article's id: the caller's idempotency key (the same id again is the same article, or a conflict). */
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  /** In the other language than the source's. Its figures name `newAssetId`s of `assets`; the source's own figure ids never appear. */
  readonly content: GuideContent;
  /** The text is a translation of the source: the source's revision is kept, so the other screen can say the source changed since. */
  readonly translated: boolean;
  /**
   * The revision of the source that the translation was made from: the one the caller read before it began (a long translation may end
   * after the source was saved again, and then it says so from the start). Required when `translated`; a real revision of the source,
   * from 1 up to its current one. Not given for an empty draft.
   */
  readonly sourceRevision?: number;
  /** The cover's alt text in the new language (the source's is kept when absent). */
  readonly coverAlt?: string;
  readonly assets: readonly { readonly sourceAssetId: string; readonly newAssetId: string; readonly objectKey: string }[];
}

export interface GuideDraftCover {
  readonly assetId: string;
  readonly alt: string;
  readonly credit: string;
  readonly webConfirmed: boolean;
}

export interface GuideMediaAssetRecord {
  readonly id: string;
  readonly articleId: string;
  readonly creatorActorId: string;
  readonly uploadedByActorId: string;
  /** Private storage detail. Never serialize this record into a browser response. */
  readonly objectKey: string;
  readonly state: GuideMediaAssetState;
  readonly width?: number;
  readonly height?: number;
  readonly byteSize?: number;
  readonly publicCredit?: string;
  readonly webConfirmedAtUtc?: string;
  readonly webConfirmedByActorId?: string;
}

export interface GuideMediaAssetSummary {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly publicCredit?: string;
  readonly webConfirmed: boolean;
}

export interface GuideProductLinkInput {
  readonly providerId: string;
  readonly productId: string;
}

/**
 * The article this one is tied to (#928, Epic #924): its Japanese or English counterpart. Both are ordinary articles, each with its own
 * status and publications; the tie changes nothing of either.
 */
export interface GuidePairInfo {
  readonly otherArticleId: string;
  readonly otherLanguage: "en" | "ja";
  readonly otherStatus: GuideArticleStatus;
  readonly otherTitle: string;
  /** This article was made by translating the other one (not written from empty). */
  readonly translatedFromOther: boolean;
  /** On a translated article, when the other one was last saved, if that is after the translation (the other screen says so in one line). */
  readonly sourceChangedAtUtc?: string;
}

export interface GuideArticleRecord {
  readonly id: string;
  readonly slug: string;
  readonly subject: GuideSubject;
  readonly title: string;
  readonly description: string;
  readonly categorySlug?: string;
  readonly content: GuideContent;
  readonly cover?: GuideDraftCover;
  readonly draftProductLinks: readonly GuideProductLinkInput[];
  readonly pair?: GuidePairInfo;
  readonly status: GuideArticleStatus;
  readonly opsStopReason?: string;
  readonly opsStopContact?: string;
  readonly revision: number;
  readonly currentPublication?: {
    readonly id: number;
    readonly number: number;
    readonly sourceRevision: number;
    readonly visibility: GuidePublicationVisibility;
    readonly publishedAtUtc: string;
  };
  readonly createdAtUtc: string;
  readonly updatedAtUtc: string;
}

export interface CommitGuidePublicationInput {
  readonly expectedRevision: number;
  readonly visibility: GuidePublicationVisibility;
}

export interface PublicGuideProductLink {
  readonly providerId: string;
  readonly productId: string;
  /** Current public slug, re-read with the product status for public catalogue intersection. */
  readonly productSlug: string;
}

export interface PublicGuideArticle {
  readonly articleId: string;
  readonly publicationId: number;
  readonly publicationNumber: number;
  readonly sourceRevision: number;
  readonly slug: string;
  readonly subject: GuideSubject;
  readonly category: GuideCategory;
  readonly title: string;
  readonly description: string;
  readonly content: GuideContent;
  readonly visibility: GuidePublicationVisibility;
  readonly indexable: boolean;
  readonly productLinks: readonly PublicGuideProductLink[];
  readonly cover?: PublicGuideCover;
  readonly figures: readonly PublicGuideFigure[];
  /**
   * The counterpart in the other language, only while both are published for everyone (PUBLIC, status PUBLISHED): the public page then
   * says it with hreflang and the language switch leads to it. Absent for an unpaired article, an unlisted or stopped one, and when
   * the other is not public.
   */
  readonly pair?: { readonly slug: string; readonly language: "en" | "ja" };
  /** The first sealed publication time, including an earlier UNLISTED publication. */
  readonly firstPublishedAtUtc: string;
  /** The current publication time; a new publication is an article update. */
  readonly publishedAtUtc: string;
}

export interface PublicGuideCover {
  readonly assetId: string;
  readonly alt: string;
  readonly credit: string;
  readonly width: number;
  readonly height: number;
}

export interface PublicGuideFigure {
  readonly slot: number;
  readonly assetId: string;
  readonly alt: string;
  readonly credit: string;
}

export interface GuideWriterAuthorityLink {
  readonly providerId: string;
  readonly inviterNihoUserId: string;
}

export interface GuideWriterAuthority {
  readonly writer: boolean;
  readonly links: readonly GuideWriterAuthorityLink[];
}

export type GuideWriterAuthorityCheck = (
  actorId: GuideActorId,
  providerIds: readonly string[],
  queryable: Pool | PoolClient,
) => Promise<GuideWriterAuthority>;

/** An article about a host shows only while the host is open (#942); a writer's own article is not about a host. */
const OPEN_SUBJECT = (article: string) => `(${article}.subject_kind<>'PROVIDER' OR ${providerOpenSql(`${article}.subject_provider_id`)})`;

const GUIDE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_MARKDOWN_LENGTH = 500_000;
const MAX_GUIDE_FIGURES = 10;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ARTICLE_COLUMNS = `
  a.id, a.slug, a.creator_actor_id, a.subject_kind, a.subject_provider_id,
  a.category_slug, a.title, a.description, a.content,
  a.cover_asset_id::text AS cover_asset_id, a.cover_alt, a.cover_credit, a.cover_web_confirmed,
  a.status, a.ops_stop_reason, a.ops_stop_contact, a.revision,
  a.created_at, a.updated_at, p.id AS current_publication_id,
  p.publication_number AS current_publication_number,
  p.source_revision AS current_publication_source_revision,
  p.visibility AS current_publication_visibility,
  p.published_at AS current_publication_published_at,
  (SELECT coalesce(
     jsonb_agg(
       jsonb_build_object('providerId', draft_link.provider_id, 'productId', draft_link.product_id)
       ORDER BY draft_link.display_order
     ),
     '[]'::jsonb
   ) FROM guide_draft_product_links draft_link WHERE draft_link.article_id=a.id) AS draft_product_links,
  a.translated_from_revision,
  (SELECT jsonb_build_object('id', other.id, 'language', other.content->>'language', 'status', other.status,
                             'title', other.title, 'revision', other.revision, 'updatedAt', other.updated_at)
     FROM guide_articles other WHERE other.pair_id=a.pair_id AND other.id<>a.id) AS pair_other,
  (a.translated_from_article_id IS NOT NULL) AS translated`;
const PUBLICATION_COLUMNS = `
  p.article_id, p.id AS publication_id, p.publication_number, p.source_revision,
  p.slug, p.subject_kind, p.subject_provider_id, p.category_slug,
  p.category_label_en, p.category_label_ja, p.category_display_order,
  p.title, p.description, p.content,
  p.visibility, p.published_at, p.published_by_actor_id`;
/** The other language's article of a pair, only while both are public (see `PublicGuideArticle.pair`). */
const PUBLIC_PAIR_COLUMN = `
  (SELECT jsonb_build_object('slug', other_publication.slug, 'language', other_publication.content->>'language')
     FROM guide_articles other_article
     JOIN guide_publications other_publication
       ON other_publication.id=other_article.current_publication_id AND other_publication.article_id=other_article.id AND other_publication.sealed=true
    WHERE other_article.pair_id=a.pair_id AND other_article.id<>a.id
      AND other_article.status='PUBLISHED' AND other_publication.visibility='PUBLIC'
      AND other_publication.content->>'language' <> p.content->>'language') AS pair_public`;
const FIRST_PUBLICATION_COLUMN = `
  (SELECT min(first_publication.published_at)
     FROM guide_publications first_publication
    WHERE first_publication.article_id=p.article_id AND first_publication.sealed=true) AS first_published_at`;
const MEDIA_ASSET_COLUMNS = `
  id::text AS id, article_id, creator_actor_id, uploaded_by_actor_id, object_key, state,
  width, height, byte_size, public_credit, web_confirmed_at,
  web_confirmed_by_actor_id`;

function stringValue(row: DbRow, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw new StoreValidationError(`Database returned an invalid ${key}.`);
  return value;
}

function optionalString(row: DbRow, key: string): string | undefined {
  const value = row[key];
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "string") throw new StoreValidationError(`Database returned an invalid ${key}.`);
  return value;
}

function integerValue(row: DbRow, key: string): number {
  const value = row[key];
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(parsed)) throw new StoreValidationError(`Database returned an invalid ${key}.`);
  return parsed;
}

function optionalIsoValue(row: DbRow, key: string): string | undefined {
  return row[key] === null || row[key] === undefined ? undefined : isoValue(row, key);
}

function booleanValue(row: DbRow, key: string): boolean {
  const value = row[key];
  if (typeof value !== "boolean") throw new StoreValidationError(`Database returned an invalid ${key}.`);
  return value;
}

function validateActorId(actorId: GuideActorId): void {
  assertStoreIdentifier(actorId, "actorId");
}

function validateSlug(slug: string): void {
  if (!GUIDE_SLUG.test(slug) || slug.length > 160) {
    throw new StoreValidationError("guide.slug must use 1-160 lower-case letters, digits, and single hyphens.");
  }
}

function validateAssetId(assetId: string): void {
  if (!UUID_V4.test(assetId)) throw new StoreValidationError("guide media assetId must be a UUID v4.");
}

function validateRevision(revision: number): void {
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw new StoreValidationError("expectedRevision must be a positive integer.");
  }
}

function validateCategorySlug(slug: string): void {
  if (!GUIDE_SLUG.test(slug) || slug.length > 80) {
    throw new StoreValidationError("guide.categorySlug must be a stable 1-80 character slug.");
  }
}

/**
 * 写真の説明（代替テキスト）が空のとき、公開で使う文：記事の題（#926、オーナー決定 2026-12-02）。下書きに保存する形は変えない（空のまま保存できる）。
 * 公開の行（guide_publication_media.alt_text）は 1〜300 字なので、公開のときだけここを通す。使う所はこの1つ。
 */
export function guidePhotoAlt(alt: string, title: string): string {
  const own = alt.trim();
  return (own === "" ? title.trim() : own).slice(0, 300);
}

function validateCover(cover: GuideDraftCover): GuideDraftCover {
  validateAssetId(cover.assetId);
  assertDraftText(cover.alt, "guide.cover.alt", 300);
  assertDraftText(cover.credit, "guide.cover.credit", 300);
  if (typeof cover.webConfirmed !== "boolean") {
    throw new StoreValidationError("guide.cover.webConfirmed must be a boolean.");
  }
  return cover;
}

function assertDraftText(value: unknown, field: string, maxLength: number): asserts value is string {
  if (typeof value !== "string" || value.length > maxLength) {
    throw new StoreValidationError(`${field} must be a string of at most ${maxLength} characters.`);
  }
}

/** A guide declared Japanese (#154) is written in Japanese: its title and body have kana or kanji. */
function assertPublicationUsesJapaneseScript(title: string, markdown: string): void {
  const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
  if (!japanese.test(title) || !japanese.test(markdown)) {
    throw new StoreValidationError("Guide publication declared Japanese (ja) must have a Japanese title and body.");
  }
}

function assertPublicationUsesLatinScript(title: string, markdown: string): void {
  const nonLatinLetter = /(?!\p{Script=Latin})\p{Letter}/u;
  if (nonLatinLetter.test(title) || nonLatinLetter.test(markdown)) {
    throw new StoreValidationError("Guide publication title and body must use Latin script.");
  }
}

function isCanonicalIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function validateAuthor(value: unknown): GuideAuthor {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new StoreValidationError("guide.content.author must be an object.");
  }
  const author = value as Record<string, unknown>;
  if (Object.keys(author).some((key) => !["name", "role", "bio"].includes(key))) {
    throw new StoreValidationError("guide.content.author contains an unsupported field.");
  }
  const name = author.name;
  const role = author.role;
  const bio = author.bio;
  if (typeof name !== "string" || typeof role !== "string" || typeof bio !== "string") {
    throw new StoreValidationError("guide.content.author name, role, and bio must be strings.");
  }
  assertNonEmptyText(name, "guide.content.author.name", 120);
  assertNonEmptyText(role, "guide.content.author.role", 160);
  assertNonEmptyText(bio, "guide.content.author.bio", 500);
  return { name, role, bio };
}

export function parseGuideContent(value: unknown): GuideContent {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new StoreValidationError("guide.content must be a JSON object.");
  }
  const content = value as Record<string, unknown>;
  if (Object.keys(content).some((key) => !["markdown", "language", "author", "checkedOn"].includes(key))) {
    throw new StoreValidationError("guide.content contains an unsupported field.");
  }
  if (typeof content.markdown !== "string" || content.markdown.length > MAX_MARKDOWN_LENGTH) {
    throw new StoreValidationError(`guide.content.markdown must be a string of at most ${MAX_MARKDOWN_LENGTH} characters.`);
  }
  const author = content.author === undefined ? undefined : validateAuthor(content.author);
  const language = content.language;
  if (language !== undefined && language !== "en" && language !== "ja") {
    throw new StoreValidationError("guide.content.language must be en or ja.");
  }
  const checkedOn = content.checkedOn;
  if (checkedOn !== undefined && (typeof checkedOn !== "string" || !isCanonicalIsoDate(checkedOn))) {
    throw new StoreValidationError("guide.content.checkedOn must be an ISO date (YYYY-MM-DD).");
  }
  return {
    markdown: content.markdown,
    ...(language === undefined ? {} : { language }),
    ...(author === undefined ? {} : { author }),
    ...(checkedOn === undefined ? {} : { checkedOn: checkedOn as string }),
  };
}

function validateProductLinks(links: readonly GuideProductLinkInput[]): void {
  if (links.length > 3) throw new StoreValidationError("A guide may link at most three products.");
  const keys = new Set<string>();
  for (const link of links) {
    assertStoreIdentifier(link.providerId, "guide.productLink.providerId");
    assertStoreIdentifier(link.productId, "guide.productLink.productId");
    const key = `${link.providerId}\u0000${link.productId}`;
    if (keys.has(key)) throw new StoreValidationError("Guide product links must be unique.");
    keys.add(key);
  }
}

function draftProductLinksFromRow(row: DbRow): readonly GuideProductLinkInput[] {
  const value = row.draft_product_links;
  if (!Array.isArray(value)) throw new StoreValidationError("Database returned invalid draft product links.");
  const links = value.map((candidate) => {
    if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
      throw new StoreValidationError("Database returned an invalid draft product link.");
    }
    const providerId = (candidate as Record<string, unknown>).providerId;
    const productId = (candidate as Record<string, unknown>).productId;
    if (typeof providerId !== "string" || typeof productId !== "string") {
      throw new StoreValidationError("Database returned an invalid draft product link.");
    }
    return { providerId, productId };
  });
  validateProductLinks(links);
  return links;
}

/** The tie of an article to its counterpart, from the columns `ARTICLE_COLUMNS` selects (nothing when it is not paired). */
function pairFromRow(row: DbRow): { readonly pair?: GuidePairInfo } {
  const other = row.pair_other;
  if (typeof other !== "object" || other === null || Array.isArray(other)) return {};
  const value = other as Record<string, unknown>;
  const language = value.language;
  const status = value.status;
  if ((language !== "en" && language !== "ja") || typeof value.id !== "string" || typeof value.title !== "string"
    || (status !== "DRAFT" && status !== "PUBLISHED" && status !== "STOPPED" && status !== "OPS_STOPPED")) return {};
  const translated = row.translated === true;
  const translatedRevision = row.translated_from_revision === null || row.translated_from_revision === undefined ? undefined : Number(row.translated_from_revision);
  const changed = translated && translatedRevision !== undefined && typeof value.revision === "number" && value.revision > translatedRevision
    && typeof value.updatedAt === "string" && !Number.isNaN(Date.parse(value.updatedAt));
  return {
    pair: {
      otherArticleId: value.id,
      otherLanguage: language,
      otherStatus: status,
      otherTitle: value.title,
      translatedFromOther: translated,
      ...(changed ? { sourceChangedAtUtc: new Date(value.updatedAt as string).toISOString() } : {}),
    },
  };
}

function articleFromRow(row: DbRow): GuideArticleRecord {
  const subjectKind = stringValue(row, "subject_kind");
  if (subjectKind !== "PROVIDER" && subjectKind !== "WRITER") throw new StoreAccessDeniedError();
  const categorySlug = optionalString(row, "category_slug");
  const currentPublicationId = row.current_publication_id === null || row.current_publication_id === undefined
    ? undefined
    : integerValue(row, "current_publication_id");
  const coverAssetId = optionalString(row, "cover_asset_id");
  const status = stringValue(row, "status") as GuideArticleStatus;
  return {
    id: stringValue(row, "id"),
    slug: stringValue(row, "slug"),
    subject: subjectKind === "PROVIDER" ? { kind: "PROVIDER", providerId: stringValue(row, "subject_provider_id") } : { kind: "WRITER" },
    title: stringValue(row, "title"),
    description: stringValue(row, "description"),
    ...(categorySlug === undefined ? {} : { categorySlug }),
    content: parseGuideContent(row.content),
    ...(coverAssetId === undefined
      ? {}
      : {
          cover: {
            assetId: coverAssetId,
            alt: stringValue(row, "cover_alt"),
            credit: stringValue(row, "cover_credit"),
            webConfirmed: booleanValue(row, "cover_web_confirmed"),
          },
        }),
    draftProductLinks: draftProductLinksFromRow(row),
    ...pairFromRow(row),
    status,
    ...(status === "OPS_STOPPED"
      ? {
          opsStopReason: stringValue(row, "ops_stop_reason"),
          opsStopContact: stringValue(row, "ops_stop_contact"),
        }
      : {}),
    revision: integerValue(row, "revision"),
    ...(currentPublicationId === undefined
      ? {}
      : {
          currentPublication: {
            id: currentPublicationId,
            number: integerValue(row, "current_publication_number"),
            sourceRevision: integerValue(row, "current_publication_source_revision"),
            visibility: stringValue(row, "current_publication_visibility") as GuidePublicationVisibility,
            publishedAtUtc: isoValue(row, "current_publication_published_at"),
          },
        }),
    createdAtUtc: isoValue(row, "created_at"),
    updatedAtUtc: isoValue(row, "updated_at"),
  };
}

type GuideFigureReference = { readonly assetId: string; readonly alt: string };
type GuideMarkdownReview = {
  readonly figures: readonly GuideFigureReference[];
  readonly paragraphs: readonly string[];
  readonly hasLevelTwoHeading: boolean;
};

function validateGuideHref(value: string): boolean {
  if (!value || /[\s\\<>"'`]/.test(value) || /[\u0000-\u001f\u007f]/.test(value)) return false;
  if (value.startsWith("/")) return !value.startsWith("//");
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

function plainGuideInline(source: string): string {
  return source
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/\[CONFIRM:\s*([^\]]+)\]/gi, "$1")
    .replace(/[*_~`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function validateGuideInline(source: string, lineNumber: number): void {
  const emphasis: number[] = [];
  for (let index = 0; index < source.length; index++) {
    const character = source[index]!;
    const next = source[index + 1] ?? "";
    if (character === "\\") {
      if (!next || !/[!-/:-@[-`{-~]/.test(next)) {
        throw new StoreValidationError(`guide.content.markdown line ${lineNumber} has an invalid escape.`);
      }
      index++;
      continue;
    }
    if (character === "`" || character === "_"
      || (character === "~" && next === "~")
      || (character === "<" && /[A-Za-z/!?]/.test(next))
      || (character === "&" && /^&#?[A-Za-z0-9]+;/.test(source.slice(index)))) {
      throw new StoreValidationError(`guide.content.markdown line ${lineNumber} contains unsupported inline markup.`);
    }
    if (character === "!" && next === "[") {
      throw new StoreValidationError("Guide photos must use the canonical niho-guide-asset UUID format on their own line.");
    }
    if (character === "]") {
      throw new StoreValidationError(`guide.content.markdown line ${lineNumber} has an unmatched ].`);
    }
    if (character === "[") {
      const close = source.indexOf("]", index + 1);
      if (close === -1 || source.slice(index + 1, close).includes("[")) {
        throw new StoreValidationError(`guide.content.markdown line ${lineNumber} has an unclosed or nested link.`);
      }
      if (source.slice(index, index + 9).toUpperCase() === "[CONFIRM:") {
        if (!source.slice(index + 9, close).trim()) {
          throw new StoreValidationError(`guide.content.markdown line ${lineNumber} has an empty CONFIRM marker.`);
        }
        index = close;
        continue;
      }
      if (source[close + 1] !== "(") {
        throw new StoreValidationError(`guide.content.markdown line ${lineNumber} uses an unsupported link form.`);
      }
      const end = source.indexOf(")", close + 2);
      if (end === -1 || source.slice(close + 2, end).includes("(")) {
        throw new StoreValidationError(`guide.content.markdown line ${lineNumber} has a malformed link.`);
      }
      const label = source.slice(index + 1, close);
      const href = source.slice(close + 2, end);
      if (!label.trim() || !validateGuideHref(href)) {
        throw new StoreValidationError(`guide.content.markdown line ${lineNumber} contains an unsafe or empty link.`);
      }
      validateGuideInline(label, lineNumber);
      index = end;
      continue;
    }
    if (character === "*") {
      let run = 1;
      while (source[index + run] === "*") run++;
      if (run > 3) throw new StoreValidationError(`guide.content.markdown line ${lineNumber} has invalid emphasis.`);
      if (run === 3 && emphasis.length >= 2 && emphasis.at(-1)! + emphasis.at(-2)! === 3) {
        emphasis.pop();
        emphasis.pop();
      } else if (emphasis.at(-1) === run) {
        emphasis.pop();
      } else if (emphasis.includes(run)) {
        throw new StoreValidationError(`guide.content.markdown line ${lineNumber} crosses emphasis markers.`);
      } else {
        emphasis.push(run);
      }
      index += run - 1;
    }
  }
  if (emphasis.length > 0) {
    throw new StoreValidationError(`guide.content.markdown line ${lineNumber} has unclosed emphasis.`);
  }
}

function guideTableCells(row: string): string[] {
  const cells: string[] = [];
  let cell = "";
  for (let index = 1; index < row.length; index++) {
    const character = row[index]!;
    if (character === "\\" && index + 1 < row.length) {
      cell += character + row[index + 1]!;
      index++;
    } else if (character === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += character;
    }
  }
  if (cell.trim()) cells.push(cell.trim());
  return cells;
}

function validateGuideTables(lines: readonly string[]): void {
  for (let index = 0; index < lines.length; index++) {
    if (!lines[index]!.trim().startsWith("|")) continue;
    const start = index;
    const rows: string[][] = [];
    while (index < lines.length && lines[index]!.trim().startsWith("|")) {
      rows.push(guideTableCells(lines[index]!.trim()));
      index++;
    }
    index--;
    const width = rows[0]?.length ?? 0;
    const separator = rows[1];
    if (rows.length < 3 || width === 0 || separator === undefined
      || separator.length !== width || !separator.every((cell) => /^:?-+:?$/.test(cell))
      || rows.some((row) => row.length !== width)
      || rows.slice(2).some((row) => !row[0])) {
      throw new StoreValidationError(`guide.content.markdown line ${start + 1} has a malformed table.`);
    }
  }
}

/**
 * Fail-closed validation for the same storage boundary consumed by the Web guide renderer.
 * It deliberately accepts only headings, paragraphs, flat lists, canonical article assets,
 * pipe tables and :::note blocks; HTML, code, quotes and unsafe links never enter a snapshot.
 */
function reviewGuideMarkdown(markdown: string): GuideMarkdownReview {
  const figures: GuideFigureReference[] = [];
  const paragraphs: string[] = [];
  let paragraph: string[] = [];
  let hasLevelTwoHeading = false;
  let inNote = false;

  const closeParagraph = () => {
    const value = plainGuideInline(paragraph.join(" "));
    if (value && !inNote) paragraphs.push(value);
    paragraph = [];
  };

  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  validateGuideTables(lines);
  for (let index = 0; index < lines.length; index++) {
    const original = lines[index]!;
    const line = original.trim();
    if (!line) {
      closeParagraph();
      continue;
    }
    if (line === ":::note") {
      closeParagraph();
      if (inNote) throw new StoreValidationError(`guide.content.markdown line ${index + 1} nests a note.`);
      inNote = true;
      continue;
    }
    if (line === ":::") {
      closeParagraph();
      if (!inNote) throw new StoreValidationError(`guide.content.markdown line ${index + 1} closes no note.`);
      inNote = false;
      continue;
    }
    if (/^(?:```|~~~|>|<|####|[*+]\s|\d{1,3}\)\s)/.test(line)
      || /^(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|=+\s*)$/.test(line)) {
      throw new StoreValidationError(`guide.content.markdown line ${index + 1} uses unsupported Markdown.`);
    }
    if (line.includes("![")) {
      closeParagraph();
      if (inNote) throw new StoreValidationError(`guide.content.markdown line ${index + 1} puts a photo in a note.`);
      const figure = parseGuideAssetFigureLine(line);
      if (figure === null) {
        throw new StoreValidationError("Guide photos must use the canonical niho-guide-asset UUID format on their own line.");
      }
      figures.push(figure);
      continue;
    }
    validateGuideInline(line, index + 1);

    const heading = /^(#{2,3})\s+(.+)$/.exec(line);
    if (heading) {
      closeParagraph();
      if (inNote) throw new StoreValidationError(`guide.content.markdown line ${index + 1} puts a heading in a note.`);
      if (!plainGuideInline(heading[2]!)) {
        throw new StoreValidationError(`guide.content.markdown line ${index + 1} has an empty heading.`);
      }
      if (heading[1] === "##") hasLevelTwoHeading = true;
      continue;
    }
    if (/^#{1,6}(?:\s|$)/.test(line)) {
      throw new StoreValidationError(`guide.content.markdown line ${index + 1} uses an unsupported heading level.`);
    }
    if (/^(?:-\s+|\d{1,3}\.\s+)/.test(line) || line.startsWith("|")) {
      closeParagraph();
      if (inNote && line.startsWith("|")) {
        throw new StoreValidationError(`guide.content.markdown line ${index + 1} puts a table in a note.`);
      }
      continue;
    }
    paragraph.push(line);
  }
  closeParagraph();
  if (inNote) throw new StoreValidationError("guide.content.markdown has an unclosed note.");
  if (figures.length > MAX_GUIDE_FIGURES) {
    throw new StoreValidationError(`A guide may contain at most ${MAX_GUIDE_FIGURES} figure placements.`);
  }
  return { figures, paragraphs, hasLevelTwoHeading };
}

function seoDescription(value: string): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= 160) return text;
  const prefix = text.slice(0, 159);
  const sentenceEnds = [...prefix.matchAll(/[.!?](?=\s|$)/g)];
  const sentenceEnd = sentenceEnds.at(-1)?.index;
  if (sentenceEnd !== undefined && sentenceEnd >= 80) return prefix.slice(0, sentenceEnd + 1);
  const wordEnd = prefix.lastIndexOf(" ");
  return `${prefix.slice(0, wordEnd > 0 ? wordEnd : 159).trimEnd()}…`;
}

function publicationDescription(description: string, paragraphs: readonly string[]): string {
  if (description.trim()) return description.trim();
  let combined = "";
  for (const paragraph of paragraphs) {
    combined = combined ? `${combined} ${paragraph}` : paragraph;
    if (combined.length > 160) break;
  }
  const derived = seoDescription(combined);
  if (!derived) throw new StoreValidationError("A guide without a lead needs an opening body paragraph.");
  return derived;
}

function validateDraft(input: SaveGuideDraftInput): SaveGuideDraftInput {
  validateSlug(input.slug);
  assertDraftText(input.title, "guide.title", 110);
  if (typeof input.description !== "string" || input.description.length > 160) {
    throw new StoreValidationError("guide.description must be at most 160 characters.");
  }
  if (input.categorySlug !== undefined) validateCategorySlug(input.categorySlug);
  if (input.draftProductLinks !== undefined) validateProductLinks(input.draftProductLinks);
  const content = parseGuideContent(input.content);
  reviewGuideMarkdown(content.markdown);
  return {
    ...input,
    content,
    ...(input.cover === undefined || input.cover === null ? {} : { cover: validateCover(input.cover) }),
  };
}

function subjectFromRow(row: DbRow): GuideSubject {
  const kind = stringValue(row, "subject_kind");
  if (kind === "WRITER") return { kind };
  if (kind === "PROVIDER") return { kind, providerId: stringValue(row, "subject_provider_id") };
  throw new StoreValidationError("Database returned an invalid guide subject.");
}

function publicPairFromRow(row: DbRow, visibility: GuidePublicationVisibility): { readonly pair?: { readonly slug: string; readonly language: "en" | "ja" } } {
  const pair = row.pair_public;
  if (visibility !== "PUBLIC" || typeof pair !== "object" || pair === null || Array.isArray(pair)) return {};
  const value = pair as Record<string, unknown>;
  if (typeof value.slug !== "string" || (value.language !== "en" && value.language !== "ja")) return {};
  return { pair: { slug: value.slug, language: value.language } };
}

function publicArticleFromRow(
  row: DbRow,
  productLinks: readonly PublicGuideProductLink[],
  cover?: PublicGuideCover,
  figures: readonly PublicGuideFigure[] = [],
): PublicGuideArticle {
  const visibility = stringValue(row, "visibility") as GuidePublicationVisibility;
  const publishedAtUtc = isoValue(row, "published_at");
  return {
    articleId: stringValue(row, "article_id"),
    publicationId: integerValue(row, "publication_id"),
    publicationNumber: integerValue(row, "publication_number"),
    sourceRevision: integerValue(row, "source_revision"),
    slug: stringValue(row, "slug"),
    subject: subjectFromRow(row),
    category: {
      slug: stringValue(row, "category_slug"),
      labelEn: stringValue(row, "category_label_en"),
      labelJa: stringValue(row, "category_label_ja"),
      displayOrder: integerValue(row, "category_display_order"),
    },
    title: stringValue(row, "title"),
    description: stringValue(row, "description"),
    content: parseGuideContent(row.content),
    visibility,
    indexable: visibility === "PUBLIC",
    productLinks,
    ...(cover === undefined ? {} : { cover }),
    figures,
    ...publicPairFromRow(row, visibility),
    firstPublishedAtUtc: optionalIsoValue(row, "first_published_at") ?? publishedAtUtc,
    publishedAtUtc,
  };
}

function mediaAssetFromRow(row: DbRow): GuideMediaAssetRecord {
  const width = row.width === null || row.width === undefined ? undefined : integerValue(row, "width");
  const height = row.height === null || row.height === undefined ? undefined : integerValue(row, "height");
  const byteSize = row.byte_size === null || row.byte_size === undefined ? undefined : integerValue(row, "byte_size");
  const publicCredit = optionalString(row, "public_credit");
  const webConfirmedAtUtc = optionalIsoValue(row, "web_confirmed_at");
  const webConfirmedByActorId = optionalString(row, "web_confirmed_by_actor_id");
  return {
    id: stringValue(row, "id"),
    articleId: stringValue(row, "article_id"),
    creatorActorId: stringValue(row, "creator_actor_id"),
    uploadedByActorId: stringValue(row, "uploaded_by_actor_id"),
    objectKey: stringValue(row, "object_key"),
    state: stringValue(row, "state") as GuideMediaAssetState,
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    ...(byteSize === undefined ? {} : { byteSize }),
    ...(publicCredit === undefined ? {} : { publicCredit }),
    ...(webConfirmedAtUtc === undefined ? {} : { webConfirmedAtUtc }),
    ...(webConfirmedByActorId === undefined ? {} : { webConfirmedByActorId }),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

/** The unique violation is on the address (`guide_articles.slug`, or a code-backed article reserving it), not on another constraint. */
function isGuideSlugViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { constraint, message } = error as { constraint?: unknown; message?: unknown };
  return constraint === "guide_articles_slug_key" || (typeof message === "string" && message.includes("guide slug is reserved"));
}

function isGuideCategoryForeignKeyViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null
    && "code" in error && error.code === "23503"
    && "constraint" in error && error.constraint === "guide_articles_category_slug_fkey";
}

async function requireCurrentOwner(
  client: PoolClient,
  providerId: string,
  actorId: GuideActorId,
  office = false,
): Promise<void> {
  if (office) {
    // 運営の CLI (#576 ⑤): the office writes for a provider. The web layer has verified an Admin session (the actor is an `adm_` ID,
    // which no provider membership carries); only the provider has to exist.
    if (!isAdminActorId(actorId)) throw new StoreAccessDeniedError();
    const provider = await client.query("SELECT 1 FROM experience_providers WHERE id=$1 FOR SHARE", [providerId]);
    if (provider.rows[0] === undefined) throw new StoreAccessDeniedError();
    return;
  }
  const result = await client.query(
    `SELECT 1 FROM provider_memberships
      WHERE provider_id=$1 AND member_identity_id=$2 AND active=true AND role='OWNER'
      FOR SHARE`,
    [providerId, actorId],
  );
  if (result.rows[0] === undefined) throw new StoreAccessDeniedError();
}

async function selectOwnedArticle(
  client: PoolClient,
  actorId: GuideActorId,
  articleId: string,
  office = false,
): Promise<GuideArticleRecord> {
  const result = await client.query<DbRow>(
    `SELECT ${ARTICLE_COLUMNS}
      FROM guide_articles a
       LEFT JOIN guide_publications p ON p.id=a.current_publication_id
      WHERE a.id=$1`,
    [articleId],
  );
  const row = result.rows[0];
  if (row === undefined) throw new StoreAccessDeniedError();
  const article = articleFromRow(row);
  if (article.subject.kind === "PROVIDER") await requireCurrentOwner(client, article.subject.providerId, actorId, office);
  else if (stringValue(row, "creator_actor_id") !== actorId || office) throw new StoreAccessDeniedError();
  return article;
}

async function getOwnedArticleForUpdate(
  client: PoolClient,
  actorId: GuideActorId,
  articleId: string,
  office = false,
): Promise<GuideArticleRecord> {
  const result = await client.query<DbRow>(
    `SELECT ${ARTICLE_COLUMNS}
      FROM guide_articles a
       LEFT JOIN guide_publications p ON p.id=a.current_publication_id
      WHERE a.id=$1
      FOR UPDATE OF a`,
    [articleId],
  );
  const row = result.rows[0];
  if (row === undefined) throw new StoreAccessDeniedError();
  const article = articleFromRow(row);
  if (article.subject.kind === "PROVIDER") await requireCurrentOwner(client, article.subject.providerId, actorId, office);
  else if (stringValue(row, "creator_actor_id") !== actorId || office) throw new StoreAccessDeniedError();
  return article;
}

async function currentWriterAuthority(
  check: GuideWriterAuthorityCheck | undefined,
  actorId: GuideActorId,
  providerIds: readonly string[],
  queryable: Pool | PoolClient,
): Promise<GuideWriterAuthority> {
  if (!check) throw new StorePermissionDeniedError();
  const authority = await check(actorId, [...new Set(providerIds)].sort(), queryable);
  if (!authority.writer) throw new StorePermissionDeniedError();
  return authority;
}

async function authorizeCurrentProductLink(
  client: PoolClient,
  article: GuideArticleRecord,
  link: GuideProductLinkInput,
  writerAuthority?: GuideWriterAuthority,
): Promise<{ readonly productSlug: string }> {
  if (article.subject.kind === "PROVIDER") {
    if (link.providerId !== article.subject.providerId) throw new StoreAccessDeniedError();
  } else {
    const authority = writerAuthority?.links.find((candidate) => candidate.providerId === link.providerId);
    if (!authority) throw new StoreGuideProductLinkUnavailableError();
    const owner = await client.query(
      `SELECT 1
         FROM provider_memberships membership
        WHERE membership.provider_id=$1 AND membership.role='OWNER' AND membership.active
          AND (
            membership.member_identity_id=$2
            OR EXISTS (
              SELECT 1 FROM host_account_identities identity
                JOIN host_accounts account ON account.id=identity.host_account_id AND account.status='ACTIVE'
               WHERE identity.host_account_id=membership.member_identity_id
                 AND identity.provider='NIHO' AND identity.subject=$2 AND identity.unlinked_at IS NULL
            )
          )
        LIMIT 1 FOR SHARE`,
      [link.providerId, authority.inviterNihoUserId],
    );
    if (owner.rows[0] === undefined) throw new StoreGuideProductLinkUnavailableError();
  }
  const result = await client.query<DbRow>(
    `SELECT slug FROM experience_products
      WHERE provider_id=$1 AND id=$2 AND status='PUBLISHED'
      FOR SHARE`,
    [link.providerId, link.productId],
  );
  const row = result.rows[0];
  if (row === undefined) {
    if (article.subject.kind === "WRITER") throw new StoreGuideProductLinkUnavailableError();
    throw new StoreNotFoundError("published product for guide link");
  }
  return { productSlug: stringValue(row, "slug") };
}

async function lockReadyAssets(
  client: PoolClient,
  article: GuideArticleRecord,
  figures: readonly GuideFigureReference[],
  lock: "SHARE" | "UPDATE",
  requirePublicationRights: boolean,
  additionalAssetIds: readonly string[] = [],
): Promise<ReadonlyMap<string, GuideMediaAssetRecord>> {
  const assets = new Map<string, GuideMediaAssetRecord>();
  const figureAssetIds = new Set(figures.map((figure) => figure.assetId.toLowerCase()));
  const assetIds = [...new Set([...figureAssetIds, ...additionalAssetIds.map((id) => id.toLowerCase())])].sort();
  for (const assetId of assetIds) {
    const result = await client.query<DbRow>(
      `SELECT ${MEDIA_ASSET_COLUMNS}
         FROM guide_media_assets
        WHERE id=$1::uuid AND article_id=$2
          AND creator_actor_id=(SELECT creator_actor_id FROM guide_articles WHERE id=$2)
          AND state='READY'
        FOR ${lock}`,
      [assetId, article.id],
    );
    const row = result.rows[0];
    if (row === undefined) throw new StoreAccessDeniedError();
    const asset = mediaAssetFromRow(row);
    if (
      requirePublicationRights
      && figureAssetIds.has(assetId)
      && (asset.publicCredit === undefined || asset.webConfirmedAtUtc === undefined)
    ) {
      throw new StoreValidationError("Every guide figure must have confirmed Web publication rights and a public credit.");
    }
    assets.set(assetId, asset);
  }
  return assets;
}

function markdownReferencesAsset(markdown: string, assetId: string): boolean {
  return markdown.toLowerCase().includes(`](niho-guide-asset:${assetId.toLowerCase()})`);
}

async function activePublicLinksByPublication(
  client: PoolClient,
  publicationIds: readonly number[],
  writerAuthorityCheck?: GuideWriterAuthorityCheck,
): Promise<ReadonlyMap<number, readonly PublicGuideProductLink[]>> {
  const links = new Map<number, PublicGuideProductLink[]>();
  for (const publicationId of publicationIds) links.set(publicationId, []);
  if (publicationIds.length === 0) return links;
  const result = await client.query<DbRow>(
    `SELECT l.publication_id, l.provider_id, l.product_id, product.slug AS product_slug,
            publication.subject_kind, article.creator_actor_id
       FROM guide_publication_product_links l
       JOIN guide_publications publication ON publication.id=l.publication_id
       JOIN guide_articles article ON article.id=publication.article_id
       JOIN experience_products product
         ON product.provider_id=l.provider_id AND product.id=l.product_id AND product.status='PUBLISHED'
      WHERE l.publication_id=ANY($1::bigint[])
        -- A closed host's experiences are gone from the site (#942): no link to them.
        AND ${providerOpenSql("l.provider_id")}
        -- The public experience API exposes only a slug. If another product can
        -- resolve to that slug, the caller cannot prove which product its card
        -- represents. Hide the link until the slug identifies this exact product.
        AND NOT EXISTS (
          SELECT 1 FROM experience_products other_product
           WHERE other_product.slug=product.slug
             AND (other_product.provider_id, other_product.id)<>(l.provider_id, l.product_id)
        )
        AND (
          (l.permission_basis='GUIDE_PRODUCT_LINK_MEMBERSHIP' AND publication.subject_kind='WRITER')
          OR (
            l.permission_basis='PROVIDER_MEMBERSHIP'
            AND publication.subject_kind='PROVIDER'
            AND publication.subject_provider_id=l.provider_id
            AND (
          -- 運営の CLI (#576 ⑤): a link made when the office published (the creator is an Admin actor ID, which only a verified
          -- Admin session and the office repository can write, and no provider membership carries) stays with that publication.
          l.link_created_by_actor_id ~ '^adm_[0-9a-f]{32}$'
          OR EXISTS (
            SELECT 1 FROM provider_memberships membership
             WHERE membership.provider_id=l.provider_id
               AND membership.member_identity_id=l.link_created_by_actor_id
               AND membership.active=true
               AND membership.role='OWNER'
          )
            )
          )
        )
      ORDER BY l.publication_id, l.display_order NULLS LAST, l.provider_id, l.product_id`,
    [publicationIds],
  );
  const writerRows = new Map<number, DbRow[]>();
  for (const row of result.rows) {
    if (row.subject_kind !== "WRITER") continue;
    const publicationId = integerValue(row, "publication_id");
    const rows = writerRows.get(publicationId) ?? [];
    rows.push(row);
    writerRows.set(publicationId, rows);
  }
  const writerAuthorities = new Map<number, GuideWriterAuthority>();
  if (writerAuthorityCheck) {
    for (const [publicationId, rows] of writerRows) {
      try {
        const actorId = stringValue(rows[0]!, "creator_actor_id");
        const authority = await writerAuthorityCheck(actorId, [...new Set(rows.map((row) => stringValue(row, "provider_id")))].sort(), client);
        if (authority.writer) writerAuthorities.set(publicationId, authority);
      } catch {
        // Public article text remains available; an unavailable/revoked authority hides only its experience association.
      }
    }
  }
  for (const row of result.rows) {
    const publicationId = integerValue(row, "publication_id");
    if (row.subject_kind === "WRITER") {
      const providerId = stringValue(row, "provider_id");
      const authority = writerAuthorities.get(publicationId)?.links.find((candidate) => candidate.providerId === providerId);
      if (!authority) continue;
      const currentOwner = await client.query(
        `SELECT 1 FROM provider_memberships membership
          WHERE membership.provider_id=$1 AND membership.role='OWNER' AND membership.active
            AND (membership.member_identity_id=$2 OR EXISTS (
              SELECT 1 FROM host_account_identities identity
                JOIN host_accounts account ON account.id=identity.host_account_id AND account.status='ACTIVE'
               WHERE identity.host_account_id=membership.member_identity_id AND identity.provider='NIHO'
                 AND identity.subject=$2 AND identity.unlinked_at IS NULL
            )) LIMIT 1`,
        [providerId, authority.inviterNihoUserId],
      );
      if (currentOwner.rows[0] === undefined) continue;
    }
    links.get(publicationId)!.push({
      providerId: stringValue(row, "provider_id"),
      productId: stringValue(row, "product_id"),
      productSlug: stringValue(row, "product_slug"),
    });
  }
  return links;
}

type PublicGuideMedia = Readonly<{ cover?: PublicGuideCover; figures: readonly PublicGuideFigure[] }>;

async function activePublicMediaByPublication(
  client: PoolClient,
  publicationIds: readonly number[],
): Promise<ReadonlyMap<number, PublicGuideMedia>> {
  const mutable = new Map<number, { cover?: PublicGuideCover; figures: PublicGuideFigure[] }>();
  for (const publicationId of publicationIds) mutable.set(publicationId, { figures: [] });
  if (publicationIds.length === 0) return mutable;
  const result = await client.query<DbRow>(
    `SELECT media.publication_id, media.slot, media.placement,
            media.asset_id::text AS asset_id, media.alt_text, media.public_credit,
            asset.width, asset.height
       FROM guide_publication_media media
       JOIN guide_media_assets asset
         ON asset.id=media.asset_id
        AND asset.article_id=media.article_id
        AND asset.creator_actor_id=(
          SELECT creator_actor_id FROM guide_articles WHERE id=media.article_id
        )
        AND asset.state='READY'
      WHERE media.publication_id=ANY($1::bigint[])
      ORDER BY media.publication_id, media.slot`,
    [publicationIds],
  );
  for (const row of result.rows) {
    const media = mutable.get(integerValue(row, "publication_id"))!;
    const placement = stringValue(row, "placement");
    if (placement === "COVER") {
      media.cover = {
        assetId: stringValue(row, "asset_id"),
        alt: stringValue(row, "alt_text"),
        credit: stringValue(row, "public_credit"),
        width: integerValue(row, "width"),
        height: integerValue(row, "height"),
      };
    } else if (placement === "FIGURE") {
      media.figures.push({
        slot: integerValue(row, "slot"),
        assetId: stringValue(row, "asset_id"),
        alt: stringValue(row, "alt_text"),
        credit: stringValue(row, "public_credit"),
      });
    } else {
      throw new StoreValidationError("Database returned an invalid guide media placement.");
    }
  }
  return mutable;
}

export class GuideRepository {
  readonly #pool: Pool;
  readonly #office: boolean;
  readonly #writerAuthority: GuideWriterAuthorityCheck | undefined;

  /**
   * `office: true` (運営の CLI, #576 ⑤) is for code that has verified an Admin session: the actor is an `adm_` ID and writes for
   * any provider's articles instead of a provider OWNER's own. The host-facing repository is never built with it.
   */
  constructor(pool: Pool, options: { readonly office?: boolean; readonly writerAuthority?: GuideWriterAuthorityCheck } = {}) {
    this.#pool = pool;
    this.#office = options.office === true;
    this.#writerAuthority = options.writerAuthority;
  }

  async listActiveCategories(): Promise<readonly GuideCategory[]> {
    const result = await this.#pool.query<DbRow>(
      `SELECT slug, label_en, label_ja, display_order
         FROM guide_categories WHERE active=true ORDER BY display_order, slug`,
    );
    return result.rows.map((row) => ({
      slug: stringValue(row, "slug"),
      labelEn: stringValue(row, "label_en"),
      labelJa: stringValue(row, "label_ja"),
      displayOrder: integerValue(row, "display_order"),
    }));
  }

  async createArticle(actorId: GuideActorId, input: CreateGuideArticleInput): Promise<GuideArticleRecord> {
    validateActorId(actorId);
    assertStoreIdentifier(input.id, "guide.id");
    validateSlug(input.slug);
    if (input.subject.kind !== "PROVIDER" && input.subject.kind !== "WRITER") throw new StoreValidationError("Guide article subject is invalid.");
    if (input.subject.kind === "PROVIDER") assertStoreIdentifier(input.subject.providerId, "guide.subject.providerId");
    else await currentWriterAuthority(this.#writerAuthority, actorId, [], this.#pool);
    assertDraftText(input.title, "guide.title", 110);
    const description = input.description ?? "";
    if (description.length > 160) throw new StoreValidationError("guide.description must be at most 160 characters.");
    if (input.categorySlug !== undefined) validateCategorySlug(input.categorySlug);
    const content = parseGuideContent(input.content ?? { markdown: "" });
    if (reviewGuideMarkdown(content.markdown).figures.length > 0) {
      throw new StoreValidationError("Create the guide before attaching article-scoped figure assets.");
    }
    try {
      return await withTransaction(this.#pool, async (client) => {
        if (input.subject.kind === "PROVIDER") await requireCurrentOwner(client, input.subject.providerId, actorId, this.#office);
        else if (this.#office) throw new StoreAccessDeniedError();
        const inserted = await client.query(
          `INSERT INTO guide_articles (
             id, slug, creator_actor_id, subject_kind, subject_provider_id,
             category_slug, title, description, content
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [
            input.id,
            input.slug,
            actorId,
            input.subject.kind,
            input.subject.kind === "PROVIDER" ? input.subject.providerId : null,
            input.categorySlug ?? null,
            input.title,
            description,
            JSON.stringify(content),
          ],
        );
        if (inserted.rows[0] === undefined) throw new StoreConflictError("The guide ID or global slug is already in use.");
        return selectOwnedArticle(client, actorId, input.id, this.#office);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new StoreConflictError("The guide ID or global slug is already in use.");
      if (isGuideCategoryForeignKeyViolation(error)) throw new StoreValidationError("The guide category does not exist.");
      throw error;
    }
  }

  async listArticles(actorId: GuideActorId): Promise<readonly GuideArticleRecord[]> {
    validateActorId(actorId);
    return withTransaction(this.#pool, async (client) => {
      if (this.#office) {
        if (!isAdminActorId(actorId)) throw new StoreAccessDeniedError();
        const all = await client.query<DbRow>(
          `SELECT ${ARTICLE_COLUMNS}
             FROM guide_articles a
             LEFT JOIN guide_publications p ON p.id=a.current_publication_id
            WHERE a.subject_kind='PROVIDER'
            ORDER BY a.updated_at DESC, a.id
            LIMIT 500`,
        );
        return all.rows.map(articleFromRow);
      }
      const owners = await client.query<DbRow>(
        `SELECT provider_id FROM provider_memberships
          WHERE member_identity_id=$1 AND active=true AND role='OWNER'
          ORDER BY provider_id
          FOR SHARE`,
        [actorId],
      );
      const providerIds = owners.rows.map((row) => stringValue(row, "provider_id"));
      const result = await client.query<DbRow>(
        `SELECT ${ARTICLE_COLUMNS}
           FROM guide_articles a
           LEFT JOIN guide_publications p ON p.id=a.current_publication_id
          WHERE (a.subject_kind='PROVIDER' AND a.subject_provider_id=ANY($1::text[]))
             OR (a.subject_kind='WRITER' AND a.creator_actor_id=$2)
          ORDER BY a.updated_at DESC, a.id`,
        [providerIds, actorId],
      );
      return result.rows.map(articleFromRow);
    });
  }

  async getArticle(actorId: GuideActorId, articleId: string): Promise<GuideArticleRecord> {
    validateActorId(actorId);
    assertStoreIdentifier(articleId, "articleId");
    return withTransaction(this.#pool, (client) => selectOwnedArticle(client, actorId, articleId, this.#office));
  }

  async saveDraft(
    actorId: GuideActorId,
    articleId: string,
    rawInput: SaveGuideDraftInput,
    expectedRevision: number,
  ): Promise<GuideArticleRecord> {
    validateActorId(actorId);
    assertStoreIdentifier(articleId, "articleId");
    validateRevision(expectedRevision);
    const input = validateDraft(rawInput);
    const review = reviewGuideMarkdown(input.content.markdown);
    try {
      return await withTransaction(this.#pool, async (client) => {
        const article = await getOwnedArticleForUpdate(client, actorId, articleId, this.#office);
        const writerAuthority = article.subject.kind === "WRITER"
          ? await currentWriterAuthority(this.#writerAuthority, actorId, input.draftProductLinks?.map((link) => link.providerId) ?? article.draftProductLinks.map((link) => link.providerId), client)
          : undefined;
        if (article.revision !== expectedRevision) throw new StoreConflictError("Guide draft revision mismatch.");
        // The two articles of a pair stay in the two languages (the database holds one of each): a paired article keeps its own.
        if (article.pair !== undefined && input.content.language !== article.content.language) {
          throw new StoreConflictError("The language of a paired guide article does not change.", { reason: "GUIDE_LANGUAGE_LOCKED" });
        }
        const cover = input.cover === undefined ? article.cover : input.cover ?? undefined;
        if (input.draftProductLinks !== undefined) {
          for (const link of input.draftProductLinks) await authorizeCurrentProductLink(client, article, link, writerAuthority);
        }
        await lockReadyAssets(client, article, review.figures, "SHARE", false, cover === undefined ? [] : [cover.assetId]);
        // A language the article never declared reads as English; the CMS declares it at creation and publication requires it.
        const languageChanged = (article.content.language ?? "en") !== (input.content.language ?? "en");
        if (article.slug !== input.slug || languageChanged) {
          const published = await client.query("SELECT 1 FROM guide_publications WHERE article_id=$1 LIMIT 1", [articleId]);
          if (published.rows[0] !== undefined) {
            // The language is checked first: it has its own reason code, and a refused language never reaches the slug message.
            if (languageChanged) throw new StoreConflictError("A guide language cannot change after its first publication.", { reason: "GUIDE_LANGUAGE_LOCKED" });
            throw new StoreConflictError("A guide slug cannot change after its first publication.");
          }
        }
        await client.query(
          `UPDATE guide_articles
              SET slug=$2, title=$3, description=$4, category_slug=$5, content=$6::jsonb,
                  cover_asset_id=$7::uuid, cover_alt=$8, cover_credit=$9, cover_web_confirmed=$10,
                  revision=revision+1, updated_at=clock_timestamp()
            WHERE id=$1`,
          [
            articleId,
            input.slug,
            input.title,
            input.description,
            input.categorySlug ?? null,
            JSON.stringify(input.content),
            cover?.assetId ?? null,
            cover?.alt ?? null,
            cover?.credit ?? null,
            cover?.webConfirmed ?? false,
          ],
        );
        if (input.draftProductLinks !== undefined) {
          await client.query("DELETE FROM guide_draft_product_links WHERE article_id=$1", [articleId]);
          for (const [index, link] of input.draftProductLinks.entries()) {
            await client.query(
              `INSERT INTO guide_draft_product_links (article_id, provider_id, product_id, display_order)
               VALUES ($1,$2,$3,$4)`,
              [articleId, link.providerId, link.productId, index + 1],
            );
          }
        }
        return selectOwnedArticle(client, actorId, articleId, this.#office);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new StoreConflictError("The global guide slug is already in use.", isGuideSlugViolation(error) ? { reason: "GUIDE_SLUG_TAKEN" } : undefined);
      if (isGuideCategoryForeignKeyViolation(error)) throw new StoreValidationError("The guide category does not exist.");
      throw error;
    }
  }


  /**
   * Ties a new draft in the other language to `sourceArticleId` (#928). The new draft keeps the source's subject, category, related
   * experiences and cover (its photos are copies with their rights records carried over); its URL is the caller's. The source is not
   * edited, published or stopped by this: only its `pair_id` is set. A source already paired, or with no declared language, is refused.
   */
  async createCounterpart(
    actorId: GuideActorId,
    sourceArticleId: string,
    rawInput: CreateGuideCounterpartInput,
  ): Promise<{ readonly article: GuideArticleRecord; readonly created: boolean }> {
    validateActorId(actorId);
    assertStoreIdentifier(sourceArticleId, "articleId");
    assertStoreIdentifier(rawInput.id, "guide.id");
    if (rawInput.id === sourceArticleId) throw new StoreValidationError("The counterpart needs an ID of its own.");
    validateSlug(rawInput.slug);
    assertDraftText(rawInput.title, "guide.title", 110);
    if (typeof rawInput.description !== "string" || rawInput.description.length > 160) {
      throw new StoreValidationError("guide.description must be at most 160 characters.");
    }
    const content = parseGuideContent(rawInput.content);
    if (content.language !== "en" && content.language !== "ja") throw new StoreValidationError("The counterpart must declare its language.");
    const review = reviewGuideMarkdown(content.markdown);
    if (rawInput.coverAlt !== undefined) assertDraftText(rawInput.coverAlt, "guide.cover.alt", 300);
    if (rawInput.translated) validateRevision(rawInput.sourceRevision as number);
    else if (rawInput.sourceRevision !== undefined) throw new StoreValidationError("An empty counterpart has no source revision.");
    if (rawInput.assets.length > 40) throw new StoreValidationError("A guide may copy at most 40 photos.");
    const newIds = new Set<string>();
    const sourceIds = new Set<string>();
    const objectKeys = new Set<string>();
    for (const asset of rawInput.assets) {
      validateAssetId(asset.sourceAssetId);
      validateAssetId(asset.newAssetId);
      assertNonEmptyText(asset.objectKey, "guide media objectKey", 512);
      if (/[\u0000-\u001f\u007f]/.test(asset.objectKey)) throw new StoreValidationError("guide media objectKey contains control characters.");
      const newId = asset.newAssetId.toLowerCase();
      const sourceId = asset.sourceAssetId.toLowerCase();
      if (newIds.has(newId) || sourceIds.has(sourceId) || objectKeys.has(asset.objectKey)) throw new StoreValidationError("Guide photos are copied once each.");
      newIds.add(newId);
      sourceIds.add(sourceId);
      objectKeys.add(asset.objectKey);
    }
    for (const figure of review.figures) {
      if (!newIds.has(figure.assetId.toLowerCase())) throw new StoreValidationError("A figure of the counterpart names a photo that was not copied.");
    }
    try {
      return await withTransaction(this.#pool, async (client) => {
        const source = await getOwnedArticleForUpdate(client, actorId, sourceArticleId, this.#office);
        const writerAuthority = source.subject.kind === "WRITER"
          ? await currentWriterAuthority(this.#writerAuthority, actorId, source.draftProductLinks.map((link) => link.providerId), client)
          : undefined;
        if (source.subject.kind === "PROVIDER") await requireCurrentOwner(client, source.subject.providerId, actorId, this.#office);
        else if (this.#office) throw new StoreAccessDeniedError();
        // The same id again: the counterpart already made for this source (a retry after a lost answer), or someone else's id.
        const existing = await client.query<DbRow>(
          `SELECT a.id, a.pair_id::text AS pair_id, a.slug, a.title, a.description, a.content, a.subject_kind, a.subject_provider_id
             FROM guide_articles a WHERE a.id=$1`,
          [rawInput.id],
        );
        if (existing.rows[0] !== undefined) {
          const row = existing.rows[0];
          const sourcePair = await client.query<DbRow>("SELECT pair_id::text AS pair_id FROM guide_articles WHERE id=$1", [sourceArticleId]);
          const samePair = sourcePair.rows[0]?.pair_id !== null && sourcePair.rows[0]?.pair_id === row.pair_id;
          if (!samePair || row.slug !== rawInput.slug || row.title !== rawInput.title || row.description !== rawInput.description
            || JSON.stringify(parseGuideContent(row.content)) !== JSON.stringify(content)) {
            throw new StoreConflictError("The guide ID is already in use.");
          }
          return { article: await selectOwnedArticle(client, actorId, rawInput.id, this.#office), created: false };
        }
        const sourceLanguage = source.content.language;
        if (sourceLanguage !== "en" && sourceLanguage !== "ja") throw new StoreConflictError("The article declares no language, so it cannot be paired.");
        if (content.language === sourceLanguage) throw new StoreValidationError("The counterpart must be in the other language.");
        if (source.pair !== undefined) throw new StoreConflictError("The article already has a counterpart.");
        // The revision the text was translated from is one the source has had (never ahead of it).
        if (rawInput.translated && (rawInput.sourceRevision as number) > source.revision) {
          throw new StoreValidationError("The source revision is ahead of the source.");
        }
        const pairedId = await client.query<DbRow>("SELECT pair_id FROM guide_articles WHERE id=$1", [sourceArticleId]);
        if (pairedId.rows[0]?.pair_id !== null) throw new StoreConflictError("The article already has a counterpart.");

        // The photos of the source that the counterpart copies must be the source's own, ready ones; its cover and each figure must be among them.
        const sourceAssets = new Map<string, DbRow>();
        for (const asset of rawInput.assets) {
          const found = await client.query<DbRow>(
            `SELECT width, height, byte_size, public_credit, web_confirmed_at, web_confirmed_by_actor_id
               FROM guide_media_assets
              WHERE id=$1::uuid AND article_id=$2 AND creator_actor_id=(SELECT creator_actor_id FROM guide_articles WHERE id=$2) AND state='READY'
              FOR SHARE`,
            [asset.sourceAssetId, sourceArticleId],
          );
          if (found.rows[0] === undefined) throw new StoreAccessDeniedError();
          sourceAssets.set(asset.sourceAssetId.toLowerCase(), found.rows[0]);
        }
        let cover: { readonly assetId: string; readonly alt: string; readonly credit: string; readonly webConfirmed: boolean } | undefined;
        if (source.cover !== undefined) {
          const copied = rawInput.assets.find((asset) => asset.sourceAssetId.toLowerCase() === source.cover!.assetId.toLowerCase());
          if (copied === undefined) throw new StoreValidationError("The cover's photo must be copied with the article.");
          cover = { assetId: copied.newAssetId, alt: rawInput.coverAlt ?? source.cover.alt, credit: source.cover.credit, webConfirmed: source.cover.webConfirmed };
        }
        const used = new Set([...review.figures.map((figure) => figure.assetId.toLowerCase()), ...(cover === undefined ? [] : [cover.assetId.toLowerCase()])]);
        for (const id of newIds) if (!used.has(id)) throw new StoreValidationError("A copied photo is neither the cover nor a figure.");

        // The source is tied first (no revision or time change: it is not edited), so the counterpart's own row can name it.
        const pairId = randomUUID();
        await client.query("UPDATE guide_articles SET pair_id=$2::uuid WHERE id=$1 AND pair_id IS NULL", [sourceArticleId, pairId]);
        await client.query(
          `INSERT INTO guide_articles (
             id, slug, creator_actor_id, subject_kind, subject_provider_id, category_slug, title, description, content,
             cover_asset_id, cover_alt, cover_credit, cover_web_confirmed,
             pair_id, translated_from_article_id, translated_from_revision
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::uuid,$11,$12,$13,$14::uuid,$15,$16)`,
          [
            rawInput.id, rawInput.slug, actorId, source.subject.kind,
            source.subject.kind === "PROVIDER" ? source.subject.providerId : null,
            source.categorySlug ?? null, rawInput.title, rawInput.description, JSON.stringify(content),
            cover?.assetId ?? null, cover?.alt ?? null, cover?.credit ?? null, cover?.webConfirmed ?? false,
            pairId, rawInput.translated ? sourceArticleId : null, rawInput.translated ? rawInput.sourceRevision! : null,
          ],
        );
        for (const asset of rawInput.assets) {
          const row = sourceAssets.get(asset.sourceAssetId.toLowerCase())!;
          await client.query(
            `INSERT INTO guide_media_assets (
               id, article_id, creator_actor_id, uploaded_by_actor_id, object_key, state, width, height, byte_size, ready_at,
               public_credit, web_confirmed_at, web_confirmed_by_actor_id
             ) VALUES ($1::uuid,$2,$3,$3,$4,'READY',$5,$6,$7,clock_timestamp(),$8,$9,$10)`,
            [asset.newAssetId, rawInput.id, actorId, asset.objectKey, row.width, row.height, row.byte_size,
              row.public_credit, row.web_confirmed_at, row.web_confirmed_by_actor_id],
          );
        }
        // The related experiences carry over (the ones the source's author may still link; a lapsed one is left out).
        let order = 0;
        const created = await selectOwnedArticle(client, actorId, rawInput.id, this.#office);
        for (const link of source.draftProductLinks) {
          try {
            await authorizeCurrentProductLink(client, created, link, writerAuthority);
          } catch (error) {
            if (error instanceof StoreGuideProductLinkUnavailableError || error instanceof StoreNotFoundError || error instanceof StoreAccessDeniedError) continue;
            throw error;
          }
          order += 1;
          await client.query(
            `INSERT INTO guide_draft_product_links (article_id, provider_id, product_id, display_order) VALUES ($1,$2,$3,$4)`,
            [rawInput.id, link.providerId, link.productId, order],
          );
        }
        await lockReadyAssets(client, created, review.figures, "SHARE", false, cover === undefined ? [] : [cover.assetId]);
        return { article: await selectOwnedArticle(client, actorId, rawInput.id, this.#office), created: true };
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new StoreConflictError("The guide ID or global slug is already in use.");
      if (isGuideCategoryForeignKeyViolation(error)) throw new StoreValidationError("The guide category does not exist.");
      throw error;
    }
  }

  async commitPublication(
    actorId: GuideActorId,
    articleId: string,
    input: CommitGuidePublicationInput,
  ): Promise<PublicGuideArticle> {
    validateActorId(actorId);
    assertStoreIdentifier(articleId, "articleId");
    validateRevision(input.expectedRevision);
    if (input.visibility !== "PUBLIC" && input.visibility !== "UNLISTED") {
      throw new StoreValidationError("guide publication visibility is invalid.");
    }
    return withTransaction(this.#pool, async (client) => {
      const article = await getOwnedArticleForUpdate(client, actorId, articleId, this.#office);
      const writerAuthority = article.subject.kind === "WRITER"
        ? await currentWriterAuthority(this.#writerAuthority, actorId, article.draftProductLinks.map((link) => link.providerId), client)
        : undefined;
      if (article.status === "OPS_STOPPED") {
        throw new StoreConflictError("An operations-stopped guide must be released before publication.");
      }
      if (article.revision !== input.expectedRevision) {
        if (
          article.status === "PUBLISHED"
          && article.currentPublication !== undefined
          && article.revision === input.expectedRevision + 1
          && article.currentPublication.visibility === input.visibility
        ) {
          const retryResult = await client.query<DbRow>(
            `SELECT ${PUBLICATION_COLUMNS}, ${FIRST_PUBLICATION_COLUMN}
               FROM guide_publications p
              WHERE p.id=$1 AND p.article_id=$2 AND p.sealed=true
                AND p.source_revision=$3 AND p.visibility=$4
                AND p.published_by_actor_id=$5`,
            [article.currentPublication.id, articleId, input.expectedRevision, input.visibility, actorId],
          );
          const publication = retryResult.rows[0];
          if (publication !== undefined) {
            const publicationId = integerValue(publication, "publication_id");
            const [links, media] = await Promise.all([
              activePublicLinksByPublication(client, [publicationId], this.#writerAuthority),
              activePublicMediaByPublication(client, [publicationId]),
            ]);
            const publicationMedia = media.get(publicationId)!;
            return publicArticleFromRow(
              publication,
              links.get(publicationId)!,
              publicationMedia.cover,
              publicationMedia.figures,
            );
          }
        }
        throw new StoreConflictError("Guide draft revision mismatch.");
      }
      if (article.content.language !== "en" && article.content.language !== "ja") {
        throw new StoreValidationError("Guide publication content must declare its language: English (en) or Japanese (ja).");
      }
      if (article.content.author === undefined) throw new StoreValidationError("A public author is required before guide publication.");
      assertNonEmptyText(article.title, "guide.title", 110);
      if (article.content.language === "ja") assertPublicationUsesJapaneseScript(article.title, article.content.markdown);
      else assertPublicationUsesLatinScript(article.title, article.content.markdown);
      const review = reviewGuideMarkdown(article.content.markdown);
      if (!review.hasLevelTwoHeading) throw new StoreValidationError("Guide publication Markdown needs at least one ## heading.");
      if (/\[CONFIRM/i.test([article.title, article.description, JSON.stringify(article.content)].join("\n"))) {
        throw new StoreValidationError("Guide publication still contains a CONFIRM marker.");
      }
      if (article.categorySlug === undefined) throw new StoreValidationError("A category is required before publication.");
      const description = publicationDescription(article.description, review.paragraphs);
      validateProductLinks(article.draftProductLinks);

      // 説明が空なら題を使う（保存の形は変えず、公開のときだけ。guidePhotoAlt）。
      const coverAlt = article.cover === undefined ? undefined : guidePhotoAlt(article.cover.alt, article.title);
      if (article.cover !== undefined) {
        assertNonEmptyText(coverAlt!, "guide.cover.alt", 300);
        assertNonEmptyText(article.cover.credit, "guide.cover.credit", 300);
        if (!article.cover.webConfirmed) {
          throw new StoreValidationError("Guide cover Web publication permission must be confirmed.");
        }
      }
      let assets: ReadonlyMap<string, GuideMediaAssetRecord>;
      try {
        assets = await lockReadyAssets(
          client,
          article,
          review.figures,
          "UPDATE",
          true,
          article.cover === undefined ? [] : [article.cover.assetId],
        );
      } catch (error) {
        if (error instanceof StoreAccessDeniedError && article.cover !== undefined) {
          throw new StoreConflictError("A selected guide photo is no longer available.");
        }
        throw error;
      }

      const categoryResult = await client.query<DbRow>(
        `SELECT slug, label_en, label_ja, display_order
           FROM guide_categories WHERE slug=$1 AND active=true FOR SHARE`,
        [article.categorySlug],
      );
      const category = categoryResult.rows[0];
      if (category === undefined) throw new StoreConflictError("The selected guide category is no longer active.");

      const links: Array<GuideProductLinkInput & { readonly productSlug: string }> = [];
      for (const link of article.draftProductLinks) {
        links.push({ ...link, ...await authorizeCurrentProductLink(client, article, link, writerAuthority) });
      }

      const numberResult = await client.query<DbRow>(
        "SELECT coalesce(max(publication_number),0)+1 AS next_number FROM guide_publications WHERE article_id=$1",
        [articleId],
      );
      const publicationNumber = integerValue(numberResult.rows[0]!, "next_number");
      const publicationResult = await client.query<DbRow>(
        `INSERT INTO guide_publications (
           article_id, publication_number, source_revision, slug, subject_kind, subject_provider_id,
           category_slug, category_label_en, category_label_ja, category_display_order,
           title, description, content, visibility, published_by_actor_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15)
         RETURNING ${PUBLICATION_COLUMNS.replaceAll("p.", "")}`,
        [
          articleId,
          publicationNumber,
          article.revision,
          article.slug,
          article.subject.kind,
          article.subject.kind === "PROVIDER" ? article.subject.providerId : null,
          article.categorySlug,
          stringValue(category, "label_en"),
          stringValue(category, "label_ja"),
          integerValue(category, "display_order"),
          article.title,
          description,
          JSON.stringify(article.content),
          input.visibility,
          actorId,
        ],
      );
      const publication = publicationResult.rows[0]!;
      const publicationId = integerValue(publication, "publication_id");

      for (const [index, link] of links.entries()) {
        await client.query(
          `INSERT INTO guide_publication_product_links (
             article_id, publication_id, provider_id, product_id, display_order,
             link_created_by_actor_id, permission_basis
           ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [articleId, publicationId, link.providerId, link.productId, index + 1, actorId, article.subject.kind === "WRITER" ? "GUIDE_PRODUCT_LINK_MEMBERSHIP" : "PROVIDER_MEMBERSHIP"],
        );
      }
      if (article.cover !== undefined) {
        await client.query(
          `INSERT INTO guide_publication_media (
             article_id, publication_id, slot, placement, asset_id, alt_text, public_credit
           ) VALUES ($1,$2,0,'COVER',$3::uuid,$4,$5)`,
          [articleId, publicationId, article.cover.assetId, coverAlt, article.cover.credit],
        );
      }
      for (const [index, figure] of review.figures.entries()) {
        const asset = assets.get(figure.assetId.toLowerCase());
        if (asset?.publicCredit === undefined) {
          throw new StoreConflictError("A guide figure is no longer available for publication.");
        }
        await client.query(
          `INSERT INTO guide_publication_media (
             article_id, publication_id, slot, placement, asset_id, alt_text, public_credit
           ) VALUES ($1,$2,$3,'FIGURE',$4::uuid,$5,$6)`,
          [articleId, publicationId, index + 1, figure.assetId, guidePhotoAlt(figure.alt, article.title), asset.publicCredit],
        );
      }
      await client.query("UPDATE guide_publications SET sealed=true WHERE id=$1", [publicationId]);
      const firstPublication = await client.query<DbRow>(
        "SELECT min(published_at) AS first_published_at FROM guide_publications WHERE article_id=$1 AND sealed=true",
        [articleId],
      );
      publication.first_published_at = firstPublication.rows[0]?.first_published_at;
      await client.query(
        `UPDATE guide_articles
            SET status='PUBLISHED', current_publication_id=$2,
                revision=revision+1, updated_at=clock_timestamp()
          WHERE id=$1`,
        [articleId, publicationId],
      );
      return publicArticleFromRow(
        publication,
        links.map(({ providerId, productId, productSlug }) => ({ providerId, productId, productSlug })),
        article.cover === undefined
          ? undefined
          : {
              assetId: article.cover.assetId,
              alt: coverAlt!,
              credit: article.cover.credit,
              width: assets.get(article.cover.assetId.toLowerCase())!.width!,
              height: assets.get(article.cover.assetId.toLowerCase())!.height!,
            },
        review.figures.map((figure, index) => ({
          slot: index + 1,
          assetId: figure.assetId,
          alt: guidePhotoAlt(figure.alt, article.title),
          credit: assets.get(figure.assetId.toLowerCase())!.publicCredit!,
        })),
      );
    });
  }

  async stopPublication(actorId: GuideActorId, articleId: string, expectedRevision: number): Promise<GuideArticleRecord> {
    validateActorId(actorId);
    assertStoreIdentifier(articleId, "articleId");
    validateRevision(expectedRevision);
    return withTransaction(this.#pool, async (client) => {
      const article = await getOwnedArticleForUpdate(client, actorId, articleId, this.#office);
      if (article.subject.kind === "WRITER") await currentWriterAuthority(this.#writerAuthority, actorId, [], client);
      if (article.revision !== expectedRevision) throw new StoreConflictError("Guide draft revision mismatch.");
      if (article.status !== "PUBLISHED") throw new StoreConflictError("The guide has no current publication to stop.");
      await client.query(
        `UPDATE guide_articles
            SET status='STOPPED', current_publication_id=NULL,
                revision=revision+1, updated_at=clock_timestamp()
          WHERE id=$1`,
        [articleId],
      );
      return selectOwnedArticle(client, actorId, articleId, this.#office);
    });
  }

  async createMediaAsset(
    actorId: GuideActorId,
    articleId: string,
    input: { readonly id: string; readonly objectKey: string },
  ): Promise<GuideMediaAssetRecord> {
    validateActorId(actorId);
    assertStoreIdentifier(articleId, "articleId");
    validateAssetId(input.id);
    assertNonEmptyText(input.objectKey, "guide media objectKey", 512);
    if (/[\u0000-\u001f\u007f]/.test(input.objectKey)) throw new StoreValidationError("guide media objectKey contains control characters.");
    return withTransaction(this.#pool, async (client) => {
      const article = await getOwnedArticleForUpdate(client, actorId, articleId, this.#office);
      if (article.subject.kind === "WRITER") await currentWriterAuthority(this.#writerAuthority, actorId, [], client);
      const result = await client.query<DbRow>(
        `INSERT INTO guide_media_assets (
           id, article_id, creator_actor_id, uploaded_by_actor_id, object_key
         )
         SELECT $1::uuid, article.id, article.creator_actor_id, $3, $4
           FROM guide_articles article
          WHERE article.id=$2
         RETURNING ${MEDIA_ASSET_COLUMNS}`,
        [input.id, articleId, actorId, input.objectKey],
      );
      return mediaAssetFromRow(result.rows[0]!);
    });
  }

  async markMediaAssetReady(
    actorId: GuideActorId,
    articleId: string,
    assetId: string,
    input: { readonly width: number; readonly height: number; readonly byteSize: number; readonly publicCredit?: string },
  ): Promise<GuideMediaAssetRecord> {
    validateActorId(actorId);
    assertStoreIdentifier(articleId, "articleId");
    validateAssetId(assetId);
    if (
      !Number.isSafeInteger(input.width) || input.width < 1 || input.width > 2400
      || !Number.isSafeInteger(input.height) || input.height < 1 || input.height > 2400
      || !Number.isSafeInteger(input.byteSize) || input.byteSize < 1 || input.byteSize > 10 * 1024 * 1024
    ) throw new StoreValidationError("guide media output dimensions or size are invalid.");
    const publicCredit = input.publicCredit?.trim();
    if (publicCredit !== undefined) assertNonEmptyText(publicCredit, "guide media publicCredit", 300);
    return withTransaction(this.#pool, async (client) => {
      const article = await getOwnedArticleForUpdate(client, actorId, articleId, this.#office);
      if (article.subject.kind === "WRITER") await currentWriterAuthority(this.#writerAuthority, actorId, [], client);
      const result = await client.query<DbRow>(
        `UPDATE guide_media_assets
            SET state='READY', width=$3, height=$4, byte_size=$5, ready_at=clock_timestamp(),
                public_credit=$6,
                web_confirmed_at=CASE WHEN $6::text IS NULL THEN NULL ELSE clock_timestamp() END,
                web_confirmed_by_actor_id=CASE WHEN $6::text IS NULL THEN NULL ELSE $7::text END
          WHERE id=$1::uuid AND article_id=$2
            AND creator_actor_id=(SELECT creator_actor_id FROM guide_articles WHERE id=$2)
            AND state='UPLOADING'
          RETURNING ${MEDIA_ASSET_COLUMNS}`,
        [assetId, articleId, input.width, input.height, input.byteSize, publicCredit ?? null, actorId],
      );
      if (result.rows[0] === undefined) throw new StoreConflictError("Guide media asset is no longer uploading.");
      return mediaAssetFromRow(result.rows[0]);
    });
  }

  async getReadyMediaAsset(actorId: GuideActorId, articleId: string, assetId: string): Promise<GuideMediaAssetRecord> {
    validateActorId(actorId);
    assertStoreIdentifier(articleId, "articleId");
    validateAssetId(assetId);
    return withTransaction(this.#pool, async (client) => {
      await selectOwnedArticle(client, actorId, articleId, this.#office);
      const result = await client.query<DbRow>(
        `SELECT ${MEDIA_ASSET_COLUMNS}
           FROM guide_media_assets
          WHERE id=$1::uuid AND article_id=$2
            AND creator_actor_id=(SELECT creator_actor_id FROM guide_articles WHERE id=$2)
            AND state='READY'
          FOR SHARE`,
        [assetId, articleId],
      );
      if (result.rows[0] === undefined) throw new StoreAccessDeniedError();
      return mediaAssetFromRow(result.rows[0]);
    });
  }

  async listReadyMediaAssets(actorId: GuideActorId, articleId: string): Promise<readonly GuideMediaAssetSummary[]> {
    validateActorId(actorId);
    assertStoreIdentifier(articleId, "articleId");
    return withTransaction(this.#pool, async (client) => {
      await selectOwnedArticle(client, actorId, articleId, this.#office);
      const result = await client.query<DbRow>(
        `SELECT ${MEDIA_ASSET_COLUMNS}
           FROM guide_media_assets
          WHERE article_id=$1
            AND creator_actor_id=(SELECT creator_actor_id FROM guide_articles WHERE id=$1)
            AND state='READY'
          ORDER BY created_at DESC, id
          FOR SHARE`,
        [articleId],
      );
      return result.rows.map((row) => {
        const asset = mediaAssetFromRow(row);
        if (asset.width === undefined || asset.height === undefined) {
          throw new StoreValidationError("Database returned incomplete guide media dimensions.");
        }
        return {
          id: asset.id,
          width: asset.width,
          height: asset.height,
          ...(asset.publicCredit === undefined ? {} : { publicCredit: asset.publicCredit }),
          webConfirmed: asset.webConfirmedAtUtc !== undefined,
        };
      });
    });
  }

  async confirmMediaAssetWebRights(
    actorId: GuideActorId,
    articleId: string,
    assetId: string,
    publicCredit: string,
  ): Promise<GuideMediaAssetSummary> {
    validateActorId(actorId);
    assertStoreIdentifier(articleId, "articleId");
    validateAssetId(assetId);
    assertNonEmptyText(publicCredit, "guide media publicCredit", 300);
    const normalizedCredit = publicCredit.trim();
    return withTransaction(this.#pool, async (client) => {
      const article = await getOwnedArticleForUpdate(client, actorId, articleId, this.#office);
      if (article.subject.kind === "WRITER") await currentWriterAuthority(this.#writerAuthority, actorId, [], client);
      const currentResult = await client.query<DbRow>(
        `SELECT ${MEDIA_ASSET_COLUMNS}
           FROM guide_media_assets
          WHERE id=$1::uuid AND article_id=$2
            AND creator_actor_id=(SELECT creator_actor_id FROM guide_articles WHERE id=$2)
            AND state='READY'
          FOR UPDATE`,
        [assetId, articleId],
      );
      const row = currentResult.rows[0];
      if (row === undefined) throw new StoreAccessDeniedError();
      let asset = mediaAssetFromRow(row);
      if (asset.publicCredit !== undefined && asset.publicCredit !== normalizedCredit) {
        throw new StoreConflictError("Guide media rights were already confirmed with a different public credit.");
      }
      if (asset.publicCredit === undefined) {
        const updated = await client.query<DbRow>(
          `UPDATE guide_media_assets
              SET public_credit=$4, web_confirmed_at=clock_timestamp(), web_confirmed_by_actor_id=$3
            WHERE id=$1::uuid AND article_id=$2
              AND creator_actor_id=(SELECT creator_actor_id FROM guide_articles WHERE id=$2)
              AND state='READY'
            RETURNING ${MEDIA_ASSET_COLUMNS}`,
          [assetId, articleId, actorId, normalizedCredit],
        );
        asset = mediaAssetFromRow(updated.rows[0]!);
      }
      return {
        id: asset.id,
        width: asset.width!,
        height: asset.height!,
        publicCredit: asset.publicCredit!,
        webConfirmed: true,
      };
    });
  }

  async revokeMediaAsset(
    actorId: GuideActorId,
    articleId: string,
    assetId: string,
    expectedRevision?: number,
  ): Promise<GuideArticleRecord> {
    validateActorId(actorId);
    assertStoreIdentifier(articleId, "articleId");
    validateAssetId(assetId);
    if (expectedRevision !== undefined) validateRevision(expectedRevision);
    return withTransaction(this.#pool, async (client) => {
      const article = await getOwnedArticleForUpdate(client, actorId, articleId, this.#office);
      if (article.subject.kind === "WRITER") await currentWriterAuthority(this.#writerAuthority, actorId, [], client);
      if (expectedRevision !== undefined && article.revision !== expectedRevision) {
        throw new StoreConflictError("Guide draft revision mismatch.");
      }
      const currentResult = await client.query<DbRow>(
        `SELECT ${MEDIA_ASSET_COLUMNS}
           FROM guide_media_assets
          WHERE id=$1::uuid AND article_id=$2
            AND creator_actor_id=(SELECT creator_actor_id FROM guide_articles WHERE id=$2)
          FOR UPDATE`,
        [assetId, articleId],
      );
      const row = currentResult.rows[0];
      if (row === undefined) throw new StoreAccessDeniedError();
      const current = mediaAssetFromRow(row);
      if (expectedRevision === undefined && current.state !== "UPLOADING") throw new StoreAccessDeniedError();
      const newlyRevoked = current.state !== "REVOKED";
      if (newlyRevoked) {
        await client.query(
          `UPDATE guide_media_assets SET state='REVOKED', revoked_at=clock_timestamp() WHERE id=$1::uuid`,
          [assetId],
        );
      }
      const coverReferencesAsset = article.cover?.assetId.toLowerCase() === assetId.toLowerCase();
      const bodyReferencesAsset = markdownReferencesAsset(article.content.markdown, assetId);
      if (newlyRevoked && (coverReferencesAsset || bodyReferencesAsset)) {
        await client.query(
          `UPDATE guide_articles
              SET cover_asset_id=CASE WHEN cover_asset_id=$2::uuid THEN NULL ELSE cover_asset_id END,
                  cover_alt=CASE WHEN cover_asset_id=$2::uuid THEN NULL ELSE cover_alt END,
                  cover_credit=CASE WHEN cover_asset_id=$2::uuid THEN NULL ELSE cover_credit END,
                  cover_web_confirmed=CASE WHEN cover_asset_id=$2::uuid THEN false ELSE cover_web_confirmed END,
                  revision=revision+1, updated_at=clock_timestamp()
            WHERE id=$1`,
          [articleId, assetId],
        );
      }
      return selectOwnedArticle(client, actorId, articleId, this.#office);
    });
  }

  async getPublicArticleBySlug(slug: string): Promise<PublicGuideArticle | null> {
    validateSlug(slug);
    return withTransaction(this.#pool, async (client) => {
      const result = await client.query<DbRow>(
        `SELECT ${PUBLICATION_COLUMNS}, ${FIRST_PUBLICATION_COLUMN}, ${PUBLIC_PAIR_COLUMN}
           FROM guide_articles a
           JOIN guide_publications p ON p.id=a.current_publication_id AND p.article_id=a.id AND p.sealed=true
          WHERE a.status='PUBLISHED' AND p.slug=$1 AND ${OPEN_SUBJECT("a")}`,
        [slug],
      );
      const row = result.rows[0];
      if (row === undefined) return null;
      const publicationId = integerValue(row, "publication_id");
      const [links, media] = await Promise.all([
        activePublicLinksByPublication(client, [publicationId], this.#writerAuthority),
        activePublicMediaByPublication(client, [publicationId]),
      ]);
      const articleMedia = media.get(publicationId)!;
      return publicArticleFromRow(
        row,
        links.get(publicationId)!,
        articleMedia.cover,
        articleMedia.figures,
      );
    });
  }

  async listPublicArticles(): Promise<readonly PublicGuideArticle[]> {
    return withTransaction(this.#pool, async (client) => {
      const result = await client.query<DbRow>(
        `SELECT ${PUBLICATION_COLUMNS}, ${FIRST_PUBLICATION_COLUMN}, ${PUBLIC_PAIR_COLUMN}
           FROM guide_articles a
           JOIN guide_publications p ON p.id=a.current_publication_id AND p.article_id=a.id AND p.sealed=true
          WHERE a.status='PUBLISHED' AND p.visibility='PUBLIC' AND ${OPEN_SUBJECT("a")}
          ORDER BY p.published_at DESC, p.id DESC`,
      );
      const publicationIds = result.rows.map((row) => integerValue(row, "publication_id"));
      const [links, media] = await Promise.all([
        activePublicLinksByPublication(client, publicationIds, this.#writerAuthority),
        activePublicMediaByPublication(client, publicationIds),
      ]);
      return result.rows.map((row) => {
        const publicationId = integerValue(row, "publication_id");
        const articleMedia = media.get(publicationId)!;
        return publicArticleFromRow(
          row,
          links.get(publicationId)!,
          articleMedia.cover,
          articleMedia.figures,
        );
      });
    });
  }

  /** Server-only lookup for the JPEG relay. Old publications and revoked assets deliberately return null. */
  async getPublicMediaAsset(assetId: string): Promise<GuideMediaAssetRecord | null> {
    validateAssetId(assetId);
    const result = await this.#pool.query<DbRow>(
      `SELECT ${MEDIA_ASSET_COLUMNS}
         FROM guide_media_assets
        WHERE id=$1::uuid AND state='READY'
          AND EXISTS (
            SELECT 1
              FROM guide_articles article
              JOIN guide_publications publication
                ON publication.id=article.current_publication_id
               AND publication.article_id=article.id
               AND publication.sealed=true
              JOIN guide_publication_media media
                ON media.publication_id=publication.id
               AND media.article_id=article.id
               AND media.asset_id=guide_media_assets.id
             WHERE article.id=guide_media_assets.article_id
               AND guide_media_assets.creator_actor_id=article.creator_actor_id
               AND article.status='PUBLISHED'
               AND ${OPEN_SUBJECT("article")}
          )
        LIMIT 1`,
      [assetId],
    );
    return result.rows[0] === undefined ? null : mediaAssetFromRow(result.rows[0]);
  }
}
