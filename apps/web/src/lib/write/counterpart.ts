import { randomUUID } from "node:crypto";
import {
  StoreAccessDeniedError,
  StoreConflictError,
  StoreValidationError,
  type CreateGuideCounterpartInput,
  type GuideArticleRecord,
  type GuideRepository,
} from "@niho-experience/experience-store";
import type { GuideCoverStorage } from "@/lib/guide-cover-storage";
import type { Translator } from "@/lib/translation/anthropic";
import { guidePhotoIds, remapGuidePhotos, translateGuideArticle } from "@/lib/translation/guide-article";

/*
 * 記事を書く画面 (#928, Epic #924): the other language's draft of an article, translated ("〇〇から下書きを作る") or from empty
 * ("空から書く"). Everything that can fail runs before anything is made: the translation and its check, the reading of the photos and
 * their copies in storage. Then one store transaction makes the article, the tie and the photos' records together; if it fails the
 * copies are removed, so a failure leaves nothing. No word of the article reaches a log.
 */

export type CounterpartMode = "TRANSLATE" | "EMPTY";
export type CounterpartFailure =
  | { readonly status: 409; readonly error: "already_paired" | "language_undeclared" | "slug_taken" | "conflict" }
  | { readonly status: 422; readonly error: "translation_unusable" | "translation_too_long" | "translation_refused" | "invalid_input" }
  | { readonly status: 503; readonly error: "translation_unavailable" | "media_storage_unavailable" };
export type CounterpartResult =
  | { readonly ok: true; readonly article: GuideArticleRecord; readonly created: boolean; readonly translated: boolean }
  | { readonly ok: false; readonly failure: CounterpartFailure };

type Repository = Pick<GuideRepository, "getArticle" | "getReadyMediaAsset" | "createCounterpart">;

export type CounterpartDeps = {
  readonly repository: Repository;
  readonly translator: Translator | null;
  readonly storage: GuideCoverStorage | null;
  /** A fresh photo id; random in production. */
  readonly newAssetId?: () => string;
};

const fail = (status: 409 | 422 | 503, error: string): CounterpartResult => ({ ok: false, failure: { status, error } as CounterpartFailure });

/** The other language's URL: `-ja` for the Japanese one (the form the Japanese articles already have), the same without it for the English one. */
export function counterpartSlugs(sourceSlug: string, target: "en" | "ja"): string[] {
  const base = target === "ja"
    ? sourceSlug.replace(/-en$/, "")
    : sourceSlug.replace(/-ja$/, "");
  const suffix = target === "ja" ? "-ja" : base === sourceSlug ? "-en" : "";
  const stem = (extra: string) => `${base.slice(0, 160 - suffix.length - extra.length).replace(/-+$/, "")}${suffix}${extra}`;
  return [stem(""), stem("-2"), stem("-3"), stem("-4"), stem("-5")];
}

export async function makeGuideCounterpart(
  deps: CounterpartDeps,
  actorId: string,
  sourceId: string,
  input: { readonly id: string; readonly mode: CounterpartMode },
): Promise<CounterpartResult> {
  const { repository } = deps;
  // The same id again (a retry after a lost answer, a second press): the article already made for this one, as it is.
  try {
    const existing = await repository.getArticle(actorId, input.id);
    if (existing.pair?.otherArticleId === sourceId) return { ok: true, article: existing, created: false, translated: existing.pair.translatedFromOther };
    return fail(409, "conflict");
  } catch (error) {
    if (!(error instanceof StoreAccessDeniedError)) throw error;
  }

  const source = await repository.getArticle(actorId, sourceId);
  if (source.pair !== undefined) return fail(409, "already_paired");
  const language = source.content.language;
  if (language !== "en" && language !== "ja") return fail(409, "language_undeclared");
  const target = language === "ja" ? "en" : "ja";
  const translate = input.mode === "TRANSLATE";
  if (translate && deps.translator === null) return fail(503, "translation_unavailable");

  // 1. The text. A translation is used only when it has the source's shape; nothing is made from one that does not.
  let title = source.title;
  let description = "";
  let markdown = "";
  let coverAlt: string | undefined;
  if (translate) {
    const result = await translateGuideArticle(deps.translator!, {
      language, title: source.title, description: source.description, ...(source.cover === undefined ? {} : { coverAlt: source.cover.alt }), markdown: source.content.markdown,
    });
    if (!result.ok) {
      if (result.failure === "unavailable") return fail(503, "translation_unavailable");
      if (result.failure === "refused") return fail(422, "translation_refused");
      if (result.failure === "too_long") return fail(422, "translation_too_long");
      return fail(422, "translation_unusable");
    }
    ({ title, description, markdown } = result.translation);
    coverAlt = result.translation.coverAlt;
  }

  // 2. The photos: the cover, and (translated) every photo of the text. Read all of them first, then write the copies.
  const sourceIds = [...new Set([...(source.cover === undefined ? [] : [source.cover.assetId.toLowerCase()]), ...(translate ? guidePhotoIds(markdown) : [])])];
  if (sourceIds.length > 0 && deps.storage === null) return fail(503, "media_storage_unavailable");
  const newAssetId = deps.newAssetId ?? randomUUID;
  const copies = new Map<string, string>();
  const read: { readonly sourceAssetId: string; readonly newAssetId: string; readonly objectKey: string; readonly bytes: Buffer }[] = [];
  try {
    for (const sourceAssetId of sourceIds) {
      const asset = await repository.getReadyMediaAsset(actorId, sourceId, sourceAssetId);
      const id = newAssetId();
      copies.set(sourceAssetId, id);
      read.push({ sourceAssetId, newAssetId: id, objectKey: `guide-media/${id}.jpg`, bytes: await deps.storage!.read(asset.objectKey) });
    }
  } catch (error) {
    if (error instanceof StoreAccessDeniedError) return fail(422, "invalid_input");
    return fail(503, "media_storage_unavailable");
  }
  const written: string[] = [];
  const removeWritten = () => Promise.all(written.map((key) => deps.storage!.remove(key).catch(() => undefined)));
  try {
    for (const item of read) {
      await deps.storage!.write(item.objectKey, item.bytes);
      written.push(item.objectKey);
    }
  } catch {
    await removeWritten();
    return fail(503, "media_storage_unavailable");
  }

  // 3. One transaction. A URL that is taken is tried again with a number; anything else ends here and the copies are removed.
  const content: CreateGuideCounterpartInput["content"] = {
    language: target,
    markdown: remapGuidePhotos(markdown, copies),
    ...(source.content.author === undefined ? {} : { author: source.content.author }),
    ...(source.content.checkedOn === undefined ? {} : { checkedOn: source.content.checkedOn }),
  };
  const assets = read.map(({ sourceAssetId, newAssetId: id, objectKey }) => ({ sourceAssetId, newAssetId: id, objectKey }));
  const candidates = counterpartSlugs(source.slug, target);
  try {
    for (const [index, slug] of candidates.entries()) {
      try {
        const made = await repository.createCounterpart(actorId, sourceId, {
          id: input.id, slug, title, description, content, translated: translate, ...(coverAlt === undefined ? {} : { coverAlt }), assets,
          // The revision the text was translated from is the one read before the (long) translation began, not the latest at the end of it.
          ...(translate ? { sourceRevision: source.revision } : {}),
        });
        return { ok: true, article: made.article, created: made.created, translated: translate };
      } catch (error) {
        if (!(error instanceof StoreConflictError)) throw error;
        // Somebody tied this article meanwhile, or the id is taken: not a URL problem.
        const current = await repository.getArticle(actorId, sourceId);
        if (current.pair !== undefined) {
          await removeWritten();
          return current.pair.otherArticleId === input.id ? { ok: true, article: await repository.getArticle(actorId, input.id), created: false, translated: translate } : fail(409, "already_paired");
        }
        if (index === candidates.length - 1) {
          await removeWritten();
          return fail(409, "slug_taken");
        }
      }
    }
  } catch (error) {
    // A decision of the store (it refused, nothing was made): the copies go. Anything else (a connection lost around the commit, a timeout)
    // leaves it unknown whether the article was made, and an article without its photos is worse than a stray file: look first.
    if (error instanceof StoreValidationError || error instanceof StoreConflictError || error instanceof StoreAccessDeniedError) {
      await removeWritten();
      if (error instanceof StoreValidationError) return fail(422, "invalid_input");
      throw error;
    }
    const known = await articleMade(repository, actorId, sourceId, input.id);
    if (known.state === "made") return { ok: true, article: known.article, created: false, translated: translate };
    if (known.state === "absent") await removeWritten();
    throw error;
  }
  await removeWritten();
  return fail(409, "slug_taken");
}

/** Whether the counterpart `id` of `sourceId` exists now: made (with it), not there, or not known (it could not be read). */
async function articleMade(
  repository: Repository, actorId: string, sourceId: string, id: string,
): Promise<{ readonly state: "made"; readonly article: GuideArticleRecord } | { readonly state: "absent" | "unknown" }> {
  try {
    const article = await repository.getArticle(actorId, id);
    return article.pair?.otherArticleId === sourceId ? { state: "made", article } : { state: "absent" };
  } catch (error) {
    return { state: error instanceof StoreAccessDeniedError ? "absent" : "unknown" };
  }
}
