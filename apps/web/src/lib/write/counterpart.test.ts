import { describe, expect, it, vi } from "vitest";
import { StoreAccessDeniedError, StoreConflictError } from "@niho-experience/experience-store";
import type { GuideArticleRecord, GuideMediaAssetRecord } from "@niho-experience/experience-store";
import type { GuideCoverStorage } from "@/lib/guide-cover-storage";
import type { Translator } from "@/lib/translation/anthropic";
import { counterpartSlugs, makeGuideCounterpart } from "./counterpart";

/** 日本語と英語の記事の対 (#928): the orchestration with fakes; synthetic text only. */
const PHOTO = "0f8fad5b-d9cb-4469-a165-70867728950e";
const COVER = "1f8fad5b-d9cb-4469-a165-70867728950e";
const JA = `## 雨の日の鎌倉\n\n雨の日は、屋根の下がいいです。\n\n![石畳の道](niho-guide-asset:${PHOTO})`;
const EN = `## Kamakura on a rainy day\n\nOn a rainy day, stay under a roof.\n\n![A stone path](niho-guide-asset:${PHOTO})`;
const author = { name: "合成 花子", role: "合成のホスト", bio: "使い捨てのテスト用の紹介です。" };
const source = (patch: Partial<GuideArticleRecord> = {}): GuideArticleRecord => ({
  id: "ja-article", slug: "amenohi", subject: { kind: "PROVIDER", providerId: "provider-a" }, title: "雨の日の鎌倉", description: "雨の日の過ごし方。", categorySlug: "walks",
  content: { language: "ja", markdown: JA, author }, cover: { assetId: COVER, alt: "雨の鎌倉", credit: "写真：合成", webConfirmed: true }, draftProductLinks: [],
  status: "DRAFT", revision: 3, createdAtUtc: "2026-12-01T00:00:00.000Z", updatedAtUtc: "2026-12-01T00:00:00.000Z", ...patch,
}) as GuideArticleRecord;
const NEW_ID = "2f8fad5b-d9cb-4469-a165-70867728950e";

function fakes(options: { article?: GuideArticleRecord; translatorReply?: string | null; conflicts?: number; commitThenLose?: boolean; lookupBreaks?: boolean; failWith?: Error; revisionAfterFirstRead?: number } = {}) {
  const article = options.article ?? source();
  const created: unknown[] = [];
  let conflicts = options.conflicts ?? 0;
  let ids = 0;
  const objects = new Map<string, Buffer>([["guide-media/source-cover.jpg", Buffer.from("cover")], ["guide-media/source-photo.jpg", Buffer.from("photo")]]);
  const storage: GuideCoverStorage = {
    write: vi.fn(async (key: string, bytes: Buffer) => { objects.set(key, bytes); }),
    read: vi.fn(async (key: string) => { const bytes = objects.get(key); if (!bytes) throw new Error("missing"); return bytes; }),
    remove: vi.fn(async (key: string) => { objects.delete(key); }),
  };
  let sourceReads = 0;
  let attempted = false;
  const repository = {
    getArticle: vi.fn(async (_actor: string, id: string) => {
      if (options.lookupBreaks && attempted && created.length === 0 && id !== article.id) throw new Error("database down");
      if (id === article.id) {
        sourceReads += 1;
        // The source is saved again after it was first read (the translation is long): later reads see the newer revision.
        return sourceReads > 1 && options.revisionAfterFirstRead !== undefined ? { ...article, revision: options.revisionAfterFirstRead } : article;
      }
      const madeIt = created.length > 0 && (created[created.length - 1] as { id: string }).id === id;
      if (madeIt) return { ...article, id, pair: { otherArticleId: article.id, otherLanguage: "ja", otherStatus: "DRAFT", otherTitle: article.title, translatedFromOther: true } } as unknown as GuideArticleRecord;
      throw new StoreAccessDeniedError();
    }),
    getReadyMediaAsset: vi.fn(async (_actor: string, _article: string, assetId: string) => ({ objectKey: assetId === COVER ? "guide-media/source-cover.jpg" : "guide-media/source-photo.jpg" }) as GuideMediaAssetRecord),
    createCounterpart: vi.fn(async (_actor: string, _source: string, input: { id: string }) => {
      attempted = true;
      if (options.failWith) throw options.failWith;
      if (conflicts > 0) { conflicts -= 1; throw new StoreConflictError("slug"); }
      created.push(input);
      if (options.commitThenLose) throw new Error("connection lost after commit");
      return { article: { ...article, id: input.id } as GuideArticleRecord, created: true };
    }),
  };
  const asked: string[] = [];
  const translator: Translator | null = options.translatorReply === null ? null : async (request) => {
    asked.push(String((request.messages[0] as { content: string }).content));
    return { ok: true, text: options.translatorReply ?? JSON.stringify({ title: "Kamakura in the rain", description: "How to spend a rainy day.", coverAlt: "Rainy Kamakura", markdown: EN }) };
  };
  return { repository, storage, translator, objects, created, asked, deps: { repository, storage, translator, newAssetId: () => `${(++ids).toString(16).padStart(8, "0")}-d9cb-4469-a165-70867728950e` } };
}

describe("the URL of the other language's article", () => {
  it("is -ja for the Japanese one and the same without it (or -en) for the English one, with numbers after it", () => {
    expect(counterpartSlugs("rainy-kamakura", "ja")).toEqual(["rainy-kamakura-ja", "rainy-kamakura-ja-2", "rainy-kamakura-ja-3", "rainy-kamakura-ja-4", "rainy-kamakura-ja-5"]);
    expect(counterpartSlugs("rainy-kamakura-ja", "en")[0]).toBe("rainy-kamakura");
    expect(counterpartSlugs("amenohi", "en")[0]).toBe("amenohi-en");
    expect(counterpartSlugs("x".repeat(160), "ja")[0]).toHaveLength(160);
    expect(counterpartSlugs("x".repeat(160), "ja")[0]!.endsWith("-ja")).toBe(true);
  });
});

describe("making the other language's draft", () => {
  it("translates, copies the cover and the text's photo under fresh keys, and makes the article with the photos' new ids in its text", async () => {
    const f = fakes();
    const result = await makeGuideCounterpart(f.deps, "actor", "ja-article", { id: NEW_ID, mode: "TRANSLATE" });
    expect(result.ok && result.created && result.translated).toBe(true);
    const input = f.created[0] as { slug: string; title: string; content: { language: string; markdown: string }; assets: { sourceAssetId: string; newAssetId: string; objectKey: string }[]; translated: boolean; coverAlt: string };
    expect(input.slug).toBe("amenohi-en");
    expect(input).toMatchObject({ title: "Kamakura in the rain", translated: true, coverAlt: "Rainy Kamakura" });
    expect(input.content.language).toBe("en");
    expect(input.assets.map((asset) => asset.sourceAssetId).sort()).toEqual([COVER, PHOTO].sort());
    for (const asset of input.assets) {
      expect(asset.objectKey).toBe(`guide-media/${asset.newAssetId}.jpg`);
      expect(f.objects.get(asset.objectKey)).toBeDefined();
      expect(input.content.markdown.includes(asset.sourceAssetId)).toBe(false);
    }
    expect(input.content.markdown).toContain(`niho-guide-asset:${input.assets.find((asset) => asset.sourceAssetId === PHOTO)!.newAssetId})`);
    expect(f.storage.remove).not.toHaveBeenCalled();
  });

  it("makes an empty draft with the cover only, with no translator asked", async () => {
    const f = fakes({ translatorReply: null });
    const result = await makeGuideCounterpart({ ...f.deps, translator: null }, "actor", "ja-article", { id: NEW_ID, mode: "EMPTY" });
    expect(result.ok && result.translated).toBe(false);
    const input = f.created[0] as { title: string; description: string; content: { markdown: string }; assets: unknown[]; translated: boolean };
    expect(input).toMatchObject({ title: "雨の日の鎌倉", description: "", translated: false });
    expect(input.content.markdown).toBe("");
    expect(input.assets).toHaveLength(1);
  });

  it("makes nothing when the translation cannot be used, and removes nothing it did not write", async () => {
    const f = fakes({ translatorReply: "not json" });
    expect(await makeGuideCounterpart(f.deps, "actor", "ja-article", { id: NEW_ID, mode: "TRANSLATE" })).toEqual({ ok: false, failure: { status: 422, error: "translation_unusable" } });
    expect(f.created).toHaveLength(0);
    expect(f.storage.write).not.toHaveBeenCalled();
    // No translator: 503 before the article's photos are read.
    const none = fakes();
    expect(await makeGuideCounterpart({ ...none.deps, translator: null }, "actor", "ja-article", { id: NEW_ID, mode: "TRANSLATE" })).toEqual({ ok: false, failure: { status: 503, error: "translation_unavailable" } });
    expect(none.storage.read).not.toHaveBeenCalled();
  });

  it("records the revision of the source it read before translating, not the latest at the end", async () => {
    const f = fakes({ revisionAfterFirstRead: 9 });
    await makeGuideCounterpart(f.deps, "actor", "ja-article", { id: NEW_ID, mode: "TRANSLATE" });
    expect((f.created[0] as { sourceRevision?: number }).sourceRevision).toBe(3);
    // An empty draft is read from no revision.
    const empty = fakes();
    await makeGuideCounterpart({ ...empty.deps, translator: null }, "actor", "ja-article", { id: NEW_ID, mode: "EMPTY" });
    expect(empty.created[0]).not.toHaveProperty("sourceRevision");
  });

  it("does not remove the photos of an article that was made when the answer was lost, and answers with it", async () => {
    const f = fakes({ commitThenLose: true });
    const result = await makeGuideCounterpart(f.deps, "actor", "ja-article", { id: NEW_ID, mode: "TRANSLATE" });
    expect(result.ok && !result.created && result.article.id === NEW_ID).toBe(true);
    expect(f.storage.remove).not.toHaveBeenCalled();
    expect([...f.objects.keys()].filter((key) => !key.includes("source"))).toHaveLength(2);
  });

  it("removes nothing when it cannot tell whether the article was made, and rethrows; removes the copies once it is sure there is none", async () => {
    const unsure = fakes({ lookupBreaks: true, failWith: new Error("timeout") });
    await expect(makeGuideCounterpart(unsure.deps, "actor", "ja-article", { id: NEW_ID, mode: "TRANSLATE" })).rejects.toThrow("timeout");
    expect(unsure.storage.remove).not.toHaveBeenCalled();
    expect([...unsure.objects.keys()].filter((key) => !key.includes("source"))).toHaveLength(2);
    const sure = fakes({ failWith: new Error("timeout") });
    await expect(makeGuideCounterpart(sure.deps, "actor", "ja-article", { id: NEW_ID, mode: "TRANSLATE" })).rejects.toThrow("timeout");
    expect(sure.storage.remove).toHaveBeenCalledTimes(2);
    // A decision of the store (it refused) is sure: the copies go at once, without looking.
    const refused = fakes();
    refused.repository.createCounterpart.mockRejectedValueOnce(new StoreAccessDeniedError());
    await expect(makeGuideCounterpart(refused.deps, "actor", "ja-article", { id: NEW_ID, mode: "TRANSLATE" })).rejects.toBeInstanceOf(StoreAccessDeniedError);
    expect(refused.storage.remove).toHaveBeenCalledTimes(2);
  });

  it("removes the copies it wrote when the transaction fails, and when a copy cannot be written", async () => {
    const failing = fakes();
    failing.repository.createCounterpart.mockRejectedValueOnce(new Error("database down"));
    await expect(makeGuideCounterpart(failing.deps, "actor", "ja-article", { id: NEW_ID, mode: "TRANSLATE" })).rejects.toThrow("database down");
    expect(failing.storage.remove).toHaveBeenCalledTimes(2);
    expect([...failing.objects.keys()].filter((key) => !key.includes("source"))).toEqual([]);
    const half = fakes();
    let writes = 0;
    half.storage.write = vi.fn(async (key: string, bytes: Buffer) => { writes += 1; if (writes === 2) throw new Error("bucket"); half.objects.set(key, bytes); });
    expect(await makeGuideCounterpart(half.deps, "actor", "ja-article", { id: NEW_ID, mode: "TRANSLATE" })).toEqual({ ok: false, failure: { status: 503, error: "media_storage_unavailable" } });
    expect([...half.objects.keys()].filter((key) => !key.includes("source"))).toEqual([]);
    expect(half.created).toHaveLength(0);
  });

  it("tries the next URL when one is taken, and says so when all are", async () => {
    const f = fakes({ conflicts: 2 });
    const result = await makeGuideCounterpart(f.deps, "actor", "ja-article", { id: NEW_ID, mode: "EMPTY" });
    expect(result.ok).toBe(true);
    expect((f.created[0] as { slug: string }).slug).toBe("amenohi-en-3");
    const all = fakes({ conflicts: 9 });
    expect(await makeGuideCounterpart(all.deps, "actor", "ja-article", { id: NEW_ID, mode: "EMPTY" })).toEqual({ ok: false, failure: { status: 409, error: "slug_taken" } });
    expect(all.storage.remove).toHaveBeenCalled();
  });

  it("answers a second press with the article already made, and refuses a source already paired or with no language", async () => {
    const f = fakes();
    await makeGuideCounterpart(f.deps, "actor", "ja-article", { id: NEW_ID, mode: "EMPTY" });
    const again = await makeGuideCounterpart(f.deps, "actor", "ja-article", { id: NEW_ID, mode: "EMPTY" });
    expect(again.ok && again.created).toBe(false);
    expect(f.repository.createCounterpart).toHaveBeenCalledTimes(1);
    const paired = fakes({ article: source({ pair: { otherArticleId: "x", otherLanguage: "en", otherStatus: "DRAFT", otherTitle: "T", translatedFromOther: false } }) });
    expect(await makeGuideCounterpart(paired.deps, "actor", "ja-article", { id: NEW_ID, mode: "EMPTY" })).toEqual({ ok: false, failure: { status: 409, error: "already_paired" } });
    const undeclared = fakes({ article: source({ content: { markdown: JA, author } }) });
    expect(await makeGuideCounterpart(undeclared.deps, "actor", "ja-article", { id: NEW_ID, mode: "EMPTY" })).toEqual({ ok: false, failure: { status: 409, error: "language_undeclared" } });
  });
});
