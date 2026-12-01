import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { StoreAccessDeniedError, StoreConflictError, StoreValidationError } from "../src/errors.ts";
import { GuideRepository, parseGuideContent, type CreateGuideCounterpartInput } from "../src/guides.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";

/** 日本語と英語の記事の対 (#928, Epic #924) against a real schema, synthetic data only. */
const databaseUrl = process.env.TEST_DATABASE_URL;
const skip = databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false;
const owner = "hst_synthetic_pair_owner";
const otherOwner = "hst_synthetic_pair_other";
const author = { name: "合成 花子", role: "合成のホスト", bio: "使い捨てのDBテスト用の紹介です。" } as const;
const subject = { kind: "PROVIDER", providerId: "provider-a" } as const;
const JA_BODY = "## 屋根の下で\n\n雨の日は、手を動かす体験がいいです。";
const EN_BODY = "## Under a roof\n\nA hands-on experience suits a rainy day.";

async function withDb(run: (context: { readonly pool: import("pg").Pool; readonly repository: GuideRepository }) => Promise<void>): Promise<void> {
  const db = await createIsolatedDatabase(databaseUrl, "guide_pairs", { max: 4 });
  const pool = db.pool;
  try {
    await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-a'), ('provider-b')");
    await pool.query(
      "INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ('provider-a',$1,'OWNER',true), ('provider-b',$2,'OWNER',true)",
      [owner, otherOwner],
    );
    await pool.query("INSERT INTO guide_categories (slug,label_en,label_ja,display_order,active) VALUES ('walks','Walks','歩く',10,true)");
    await pool.query(
      `INSERT INTO experience_products
         (provider_id,id,slug,status,public_title,content,currency,unit_amount,cancellation_terms_ref,seller_niho_account_ref,stripe_connect_account_ref,seller_display_name)
       VALUES ('provider-a','walk','sample-walk','PUBLISHED','Synthetic walk','{}','JPY',3000,'terms-v1','seller-provider-a','acct_SampleA0001','Sample Seller A')`,
    );
    await run({ pool, repository: new GuideRepository(pool) });
  } finally {
    await db.dispose();
  }
}

type Context = Parameters<Parameters<typeof withDb>[0]>[0];

/** A Japanese article with a category, a related experience and a cover photo (a ready asset with its rights confirmed), and a figure in its text. */
async function japaneseArticle(context: Context, id = "ja-article") {
  const { repository, pool } = context;
  const draft = await repository.createArticle(owner, { id, slug: `${id}-slug`, subject, title: "雨の日の鎌倉", categorySlug: "walks", content: { language: "ja", markdown: JA_BODY, author } });
  const coverId = randomUUID();
  const figureId = randomUUID();
  for (const [assetId, credit] of [[coverId, "写真：合成 太郎"], [figureId, "写真：合成 次郎"]] as const) {
    await repository.createMediaAsset(owner, id, { id: assetId, objectKey: `guide-media/${assetId}.jpg` });
    await repository.markMediaAssetReady(owner, id, assetId, { width: 1200, height: 800, byteSize: 90_000 });
    await repository.confirmMediaAssetWebRights(owner, id, assetId, credit);
  }
  const markdown = `${JA_BODY}\n\n![石畳の道](niho-guide-asset:${figureId})`;
  const saved = await repository.saveDraft(owner, id, {
    slug: draft.slug, title: draft.title, description: "雨の日の過ごし方。", categorySlug: "walks",
    content: { language: "ja", markdown, author },
    cover: { assetId: coverId, alt: "雨の鎌倉", credit: "写真：合成 太郎", webConfirmed: true },
    draftProductLinks: [{ providerId: "provider-a", productId: "walk" }],
  }, draft.revision);
  void pool;
  return { article: saved, coverId, figureId, markdown };
}

function counterpartOf(source: Awaited<ReturnType<typeof japaneseArticle>>, patch: Partial<CreateGuideCounterpartInput> = {}): CreateGuideCounterpartInput {
  const coverCopy = randomUUID();
  const figureCopy = randomUUID();
  const input: CreateGuideCounterpartInput = {
    id: "en-article", slug: "rainy-kamakura", title: "Rainy Kamakura", description: "How to spend a rainy day.", translated: true, sourceRevision: source.article.revision,
    content: { language: "en", markdown: `${EN_BODY}\n\n![A stone path](niho-guide-asset:${figureCopy})`, author },
    coverAlt: "Kamakura in the rain",
    assets: [
      { sourceAssetId: source.coverId, newAssetId: coverCopy, objectKey: `guide-media/${coverCopy}.jpg` },
      { sourceAssetId: source.figureId, newAssetId: figureCopy, objectKey: `guide-media/${figureCopy}.jpg` },
    ],
    ...patch,
  };
  // An empty draft is not read from a revision of the source.
  if (!input.translated) { const { sourceRevision: _omitted, ...rest } = input; void _omitted; return rest; }
  return input;
}

describe("tying a Japanese and an English article (#928)", { skip }, () => {
  it("makes the other language's draft with the category, the related experience and the cover carried over, and ties both", async () => {
    await withDb(async (context) => {
      const { repository, pool } = context;
      const source = await japaneseArticle(context);
      const before = (await pool.query("SELECT revision, updated_at FROM guide_articles WHERE id='ja-article'")).rows[0]!;
      const input = counterpartOf(source);
      const made = await repository.createCounterpart(owner, "ja-article", input);
      assert.equal(made.created, true);
      const english = made.article;
      assert.equal(english.content.language, "en");
      assert.equal(english.status, "DRAFT");
      assert.equal(english.categorySlug, "walks");
      assert.deepEqual(english.draftProductLinks, [{ providerId: "provider-a", productId: "walk" }]);
      // The cover: a copy, with its own photo, the new alt text, and the credit and rights carried over.
      assert.notEqual(english.cover?.assetId, source.coverId);
      assert.equal(english.cover?.alt, "Kamakura in the rain");
      assert.equal(english.cover?.credit, "写真：合成 太郎");
      assert.equal(english.cover?.webConfirmed, true);
      const copies = (await pool.query("SELECT id::text, article_id, state, public_credit, web_confirmed_at IS NOT NULL AS confirmed, object_key FROM guide_media_assets WHERE article_id='en-article' ORDER BY public_credit")).rows;
      assert.equal(copies.length, 2);
      assert.deepEqual(copies.map((row) => [row.state, row.confirmed, row.public_credit]), [["READY", true, "写真：合成 太郎"], ["READY", true, "写真：合成 次郎"]]);
      assert.deepEqual(copies.map((row) => row.object_key).sort(), input.assets.map((asset) => asset.objectKey).sort());
      // The tie, both ways; the translated one remembers its source, and the source is untouched (no new revision, no new time).
      const reread = await repository.getArticle(owner, "ja-article");
      assert.deepEqual(reread.pair, { otherArticleId: "en-article", otherLanguage: "en", otherStatus: "DRAFT", otherTitle: "Rainy Kamakura", translatedFromOther: false });
      assert.deepEqual(english.pair, { otherArticleId: "ja-article", otherLanguage: "ja", otherStatus: "DRAFT", otherTitle: "雨の日の鎌倉", translatedFromOther: true });
      const after = (await pool.query("SELECT revision, updated_at FROM guide_articles WHERE id='ja-article'")).rows[0]!;
      assert.equal(after.revision, before.revision);
      assert.equal(new Date(after.updated_at).getTime(), new Date(before.updated_at).getTime());
      // Nothing was written into content: the version before this one parses it as it always did.
      for (const id of ["ja-article", "en-article"]) {
        const row = (await pool.query("SELECT content FROM guide_articles WHERE id=$1", [id])).rows[0]!;
        assert.deepEqual(Object.keys(row.content).sort().filter((key) => !["author", "language", "markdown"].includes(key)), []);
        assert.doesNotThrow(() => parseGuideContent(row.content));
      }
      // The list shows two rows, one per article (the tie does not merge them).
      assert.deepEqual((await repository.listArticles(owner)).map((article) => article.id).sort(), ["en-article", "ja-article"]);
    });
  });

  it("makes an empty draft too (nothing translated), and says on a translated one when its source changed", async () => {
    await withDb(async (context) => {
      const { repository } = context;
      const source = await japaneseArticle(context);
      const input = counterpartOf(source, { translated: false, content: { language: "en", markdown: "", author }, assets: [] });
      await assert.rejects(() => repository.createCounterpart(owner, "ja-article", input), StoreValidationError, "the cover's photo must be copied");
      const coverCopy = randomUUID();
      const figureless = await repository.createCounterpart(owner, "ja-article", {
        ...input, assets: [{ sourceAssetId: source.coverId, newAssetId: coverCopy, objectKey: `guide-media/${coverCopy}.jpg` }],
      });
      assert.equal(figureless.article.pair?.translatedFromOther, false);
      assert.equal(figureless.article.pair?.sourceChangedAtUtc, undefined);
    });
    await withDb(async (context) => {
      const { repository } = context;
      const source = await japaneseArticle(context);
      const made = await repository.createCounterpart(owner, "ja-article", counterpartOf(source));
      assert.equal(made.article.pair?.sourceChangedAtUtc, undefined, "not changed since the translation");
      // The source is edited after the translation: the translated one says so; the source says nothing of the other.
      const current = await repository.getArticle(owner, "ja-article");
      await repository.saveDraft(owner, "ja-article", { slug: current.slug, title: "雨の日の鎌倉（改）", description: current.description, categorySlug: "walks", content: current.content }, current.revision);
      const translated = await repository.getArticle(owner, "en-article");
      assert.ok(translated.pair?.sourceChangedAtUtc, "the source changed after it was translated");
      assert.equal(translated.pair?.otherTitle, "雨の日の鎌倉（改）");
      assert.equal((await repository.getArticle(owner, "ja-article")).pair?.sourceChangedAtUtc, undefined);
      // The translated article is not changed by it.
      assert.equal(translated.title, "Rainy Kamakura");
    });
  });

  it("records the revision the translation was read at, so a source saved meanwhile says it changed from the start", async () => {
    await withDb(async (context) => {
      const { repository, pool } = context;
      const source = await japaneseArticle(context);
      const readAt = source.article.revision;
      // The source is saved again while the translation is being made (it began at `readAt`, and ends after this save).
      const current = await repository.getArticle(owner, "ja-article");
      await repository.saveDraft(owner, "ja-article", { slug: current.slug, title: "雨の日の鎌倉（改）", description: current.description, categorySlug: "walks", content: current.content, cover: current.cover ?? null }, current.revision);
      const made = await repository.createCounterpart(owner, "ja-article", counterpartOf(source, { sourceRevision: readAt }));
      assert.equal(Number((await pool.query("SELECT translated_from_revision FROM guide_articles WHERE id='en-article'")).rows[0]!.translated_from_revision), readAt);
      assert.ok(made.article.pair?.sourceChangedAtUtc, "the translated article already says the source changed");
      assert.equal(made.article.pair?.translatedFromOther, true);
    });
    await withDb(async (context) => {
      const { repository, pool } = context;
      const source = await japaneseArticle(context);
      // Read at the current revision, and nothing since: not changed.
      const made = await repository.createCounterpart(owner, "ja-article", counterpartOf(source));
      assert.equal(made.article.pair?.sourceChangedAtUtc, undefined);
      assert.equal(Number((await pool.query("SELECT translated_from_revision FROM guide_articles WHERE id='en-article'")).rows[0]!.translated_from_revision), source.article.revision);
    });
  });

  it("takes only a real revision of the source: not 0, not ahead of it, one for a translation and none for an empty draft", async () => {
    await withDb(async (context) => {
      const { repository, pool } = context;
      const source = await japaneseArticle(context);
      const articles = Number((await pool.query("SELECT count(*)::int AS n FROM guide_articles")).rows[0]!.n);
      for (const sourceRevision of [0, -1, 1.5, source.article.revision + 1]) {
        await assert.rejects(() => repository.createCounterpart(owner, "ja-article", counterpartOf(source, { sourceRevision })), StoreValidationError, String(sourceRevision));
      }
      const { sourceRevision: _none, ...withoutRevision } = counterpartOf(source);
      void _none;
      await assert.rejects(() => repository.createCounterpart(owner, "ja-article", withoutRevision), StoreValidationError, "a translation names its revision");
      const empty = counterpartOf(source, { translated: false, content: { language: "en", markdown: "", author }, assets: [{ ...counterpartOf(source).assets[0]! }] });
      await assert.rejects(() => repository.createCounterpart(owner, "ja-article", { ...empty, sourceRevision: 1 }), StoreValidationError);
      assert.equal(Number((await pool.query("SELECT count(*)::int AS n FROM guide_articles")).rows[0]!.n), articles, "nothing was made");
      assert.equal((await repository.getArticle(owner, "ja-article")).pair, undefined);
    });
  });

  it("refuses what would break a pair, and creates nothing then", async () => {
    await withDb(async (context) => {
      const { repository, pool } = context;
      const source = await japaneseArticle(context);
      const count = async () => Number((await pool.query("SELECT count(*)::int AS n FROM guide_articles")).rows[0]!.n);
      const assetCount = async () => Number((await pool.query("SELECT count(*)::int AS n FROM guide_media_assets")).rows[0]!.n);
      const articles = await count();
      const assets = await assetCount();
      // The same language, a figure that was not copied, a copied photo that is neither cover nor figure, someone else's photo.
      await assert.rejects(() => repository.createCounterpart(owner, "ja-article", counterpartOf(source, { content: { language: "ja", markdown: JA_BODY, author } })), StoreValidationError);
      await assert.rejects(() => repository.createCounterpart(owner, "ja-article", counterpartOf(source, { content: { language: "en", markdown: `${EN_BODY}\n\n![x](niho-guide-asset:${randomUUID()})`, author } })), StoreValidationError);
      await assert.rejects(() => repository.createCounterpart(owner, "ja-article", counterpartOf(source, { content: { language: "en", markdown: EN_BODY, author } })), StoreValidationError, "a copied photo that is neither the cover nor a figure");
      const dup = counterpartOf(source);
      await assert.rejects(() => repository.createCounterpart(owner, "ja-article", { ...dup, assets: [...dup.assets, { ...dup.assets[0]!, newAssetId: randomUUID(), objectKey: "guide-media/other.jpg" }] }), StoreValidationError, "a photo copied twice");
      const stranger = counterpartOf(source);
      await assert.rejects(() => repository.createCounterpart(owner, "ja-article", { ...stranger, assets: stranger.assets.map((asset, index) => index === 0 ? { ...asset, sourceAssetId: randomUUID() } : asset) }), StoreAccessDeniedError);
      // Another provider's owner cannot make a counterpart of this article; an undeclared language cannot be paired.
      await assert.rejects(() => repository.createCounterpart(otherOwner, "ja-article", counterpartOf(source)), StoreAccessDeniedError);
      const undeclared = await repository.createArticle(owner, { id: "undeclared", slug: "undeclared", subject, title: "雨", categorySlug: "walks", content: { markdown: "## 見出し\n\n本文です。", author } });
      await assert.rejects(() => repository.createCounterpart(owner, undeclared.id, { id: "undeclared-en", slug: "undeclared-en", title: "Rain", description: "", translated: false, content: { language: "en", markdown: "" }, assets: [] }), StoreConflictError);
      assert.equal(await count(), articles + 1, "only the undeclared article of this test was added");
      assert.equal(await assetCount(), assets);
      assert.equal((await repository.getArticle(owner, "ja-article")).pair, undefined);
      // A slug in use: refused, and the source is not tied.
      await assert.rejects(() => repository.createCounterpart(owner, "ja-article", counterpartOf(source, { slug: "ja-article-slug" })), StoreConflictError);
      assert.equal((await repository.getArticle(owner, "ja-article")).pair, undefined);
      // Once made, a second counterpart is refused (one of each language), and a retry of the same one is the same article.
      const input = counterpartOf(source);
      assert.equal((await repository.createCounterpart(owner, "ja-article", input)).created, true);
      assert.equal((await repository.createCounterpart(owner, "ja-article", input)).created, false);
      await assert.rejects(() => repository.createCounterpart(owner, "ja-article", { ...input, title: "Another title" }), StoreConflictError);
      await assert.rejects(() => repository.createCounterpart(owner, "ja-article", counterpartOf(source, { id: "en-second", slug: "rainy-second" })), StoreConflictError);
    });
  });

  it("holds the pair in the database: one article of each language, one provider, never changed, and a language that stays", async () => {
    await withDb(async (context) => {
      const { repository, pool } = context;
      const source = await japaneseArticle(context);
      await repository.createCounterpart(owner, "ja-article", counterpartOf(source));
      const pairId = String((await pool.query("SELECT pair_id::text AS pair_id FROM guide_articles WHERE id='ja-article'")).rows[0]!.pair_id);
      const insert = (id: string, extra: string, providerId = "provider-a", language = "en") => pool.query(
        `INSERT INTO guide_articles (id, slug, creator_actor_id, subject_kind, subject_provider_id, title, content, pair_id ${extra ? `, ${extra.split("=")[0]}` : ""})
         VALUES ($1,$1,$2,'PROVIDER',$3,'T',$4::jsonb,$5::uuid ${extra ? `, ${extra.split("=")[1]}` : ""})`,
        [id, providerId === "provider-a" ? owner : otherOwner, providerId, JSON.stringify({ language, markdown: "" }), pairId],
      );
      // A third article of an existing language, one of a third language, one with no language, one of another provider.
      await assert.rejects(() => insert("third-en", ""), /guide_articles_pair_language_unique|duplicate key/);
      await assert.rejects(() => insert("third-ja", "", "provider-a", "ja"), /duplicate key/);
      await assert.rejects(() => insert("third-fr", "", "provider-a", "fr"), /guide_articles_pair_language/);
      await assert.rejects(() => pool.query("INSERT INTO guide_articles (id, slug, creator_actor_id, subject_kind, subject_provider_id, title, content, pair_id) VALUES ('no-language','no-language',$1,'PROVIDER','provider-a','T','{\"markdown\":\"\"}'::jsonb,$2::uuid)", [owner, pairId]), /guide_articles_pair_language/);
      // Another provider's article in a pair of this provider: refused (a fresh pair has one article of one language, so use a free language slot).
      const freshPair = randomUUID();
      await pool.query("INSERT INTO guide_articles (id, slug, creator_actor_id, subject_kind, subject_provider_id, title, content, pair_id) VALUES ('b-en','b-en',$1,'PROVIDER','provider-b','T',$2::jsonb,$3::uuid)", [otherOwner, JSON.stringify({ language: "en", markdown: "" }), freshPair]);
      await assert.rejects(
        () => pool.query("INSERT INTO guide_articles (id, slug, creator_actor_id, subject_kind, subject_provider_id, title, content, pair_id) VALUES ('a-ja','a-ja',$1,'PROVIDER','provider-a','T',$2::jsonb,$3::uuid)", [owner, JSON.stringify({ language: "ja", markdown: "" }), freshPair]),
        /another provider or writer/,
      );
      // A writer's article is not tied to another writer's.
      await pool.query("INSERT INTO guide_articles (id, slug, creator_actor_id, subject_kind, title, content, pair_id) VALUES ('w1-ja','w1-ja','writer-1','WRITER','T',$1::jsonb,$2::uuid)", [JSON.stringify({ language: "ja", markdown: "" }), randomUUID()]);
      const writerPair = String((await pool.query("SELECT pair_id::text AS p FROM guide_articles WHERE id='w1-ja'")).rows[0]!.p);
      await assert.rejects(
        () => pool.query("INSERT INTO guide_articles (id, slug, creator_actor_id, subject_kind, title, content, pair_id) VALUES ('w2-en','w2-en','writer-2','WRITER','T',$1::jsonb,$2::uuid)", [JSON.stringify({ language: "en", markdown: "" }), writerPair]),
        /another provider or writer/,
      );
      // Never untied or moved, and its translation source never changes.
      await assert.rejects(() => pool.query("UPDATE guide_articles SET pair_id=NULL WHERE id='ja-article'"), /does not change/);
      await assert.rejects(() => pool.query("UPDATE guide_articles SET pair_id=$1::uuid WHERE id='ja-article'", [randomUUID()]), /does not change/);
      await assert.rejects(() => pool.query("UPDATE guide_articles SET translated_from_article_id='ja-article', translated_from_revision=7 WHERE id='ja-article'"), /guide_articles_translated_from_fields|check/);
    });
  });

  it("keeps a paired article's language, and each article's own life: editing, publishing and stopping one never reaches the other", async () => {
    await withDb(async (context) => {
      const { repository } = context;
      const source = await japaneseArticle(context);
      const made = await repository.createCounterpart(owner, "ja-article", counterpartOf(source));
      const english = made.article;
      await assert.rejects(
        () => repository.saveDraft(owner, "en-article", { slug: english.slug, title: english.title, description: english.description, categorySlug: "walks", content: { language: "ja", markdown: JA_BODY, author } }, english.revision),
        (error: unknown) => error instanceof StoreConflictError && error.detail?.reason === "GUIDE_LANGUAGE_LOCKED",
      );
      // Publish the Japanese one only: the pair is not public (one side is a draft).
      const japanese = await repository.getArticle(owner, "ja-article");
      await repository.commitPublication(owner, "ja-article", { expectedRevision: japanese.revision, visibility: "PUBLIC" });
      assert.equal((await repository.getPublicArticleBySlug("ja-article-slug"))?.pair, undefined);
      assert.equal((await repository.getArticle(owner, "en-article")).status, "DRAFT");
      assert.equal((await repository.getArticle(owner, "en-article")).pair?.otherStatus, "PUBLISHED");
      // Publish the English one: both public, each says the other, and the list of pairs has it.
      const toPublish = await repository.getArticle(owner, "en-article");
      const englishDraft = await repository.saveDraft(owner, "en-article", { slug: toPublish.slug, title: toPublish.title, description: "How to spend a rainy day.", categorySlug: "walks", content: toPublish.content, cover: toPublish.cover ?? null }, toPublish.revision);
      await repository.commitPublication(owner, "en-article", { expectedRevision: englishDraft.revision, visibility: "PUBLIC" });
      assert.deepEqual((await repository.getPublicArticleBySlug("ja-article-slug"))?.pair, { slug: "rainy-kamakura", language: "en" });
      assert.deepEqual((await repository.getPublicArticleBySlug("rainy-kamakura"))?.pair, { slug: "ja-article-slug", language: "ja" });
      assert.deepEqual((await repository.listPublicArticles()).map((article) => [article.slug, article.pair?.slug]).sort(), [["ja-article-slug", "rainy-kamakura"], ["rainy-kamakura", "ja-article-slug"]], "the public list carries the pair, which the layouts read");
      // Stop the Japanese one: the English one stays public as it was, and no longer says there is a pair.
      const publishedJa = await repository.getArticle(owner, "ja-article");
      await repository.stopPublication(owner, "ja-article", publishedJa.revision);
      assert.equal((await repository.getPublicArticleBySlug("rainy-kamakura"))?.slug, "rainy-kamakura");
      assert.equal((await repository.getPublicArticleBySlug("rainy-kamakura"))?.pair, undefined);
      assert.equal((await repository.getArticle(owner, "en-article")).status, "PUBLISHED");
    });
  });

  it("does not expose a public pair when both current publications use the same language", async () => {
    await withDb(async (context) => {
      const { repository } = context;
      const source = await japaneseArticle(context);
      const english = await repository.saveDraft(owner, "ja-article", {
        slug: source.article.slug, title: "Rainy Kamakura", description: "A rainy day in Kamakura.", categorySlug: "walks",
        content: { language: "en", markdown: EN_BODY, author }, cover: source.article.cover ?? null,
      }, source.article.revision);
      await repository.commitPublication(owner, "ja-article", { expectedRevision: english.revision, visibility: "PUBLIC" });

      // The draft moves to Japanese before it is paired, but its current public version remains English.
      const publishedEnglish = await repository.getArticle(owner, "ja-article");
      const japanese = await repository.saveDraft(owner, "ja-article", {
        slug: publishedEnglish.slug, title: publishedEnglish.title, description: publishedEnglish.description, categorySlug: "walks",
        content: { language: "ja", markdown: JA_BODY, author }, cover: publishedEnglish.cover ?? null,
      }, publishedEnglish.revision);
      const pairedSource = { ...source, article: japanese };
      const counterpart = await repository.createCounterpart(owner, "ja-article", counterpartOf(pairedSource));
      await repository.commitPublication(owner, "en-article", { expectedRevision: counterpart.article.revision, visibility: "PUBLIC" });

      const oldPublication = await repository.getPublicArticleBySlug("ja-article-slug");
      const otherPublication = await repository.getPublicArticleBySlug("rainy-kamakura");
      assert.equal(oldPublication?.content.language, "en");
      assert.equal(otherPublication?.content.language, "en");
      assert.equal(oldPublication?.pair, undefined, "the old English publication has no Japanese counterpart");
      assert.equal(otherPublication?.pair, undefined, "the other current publication is English too");
    });
  });

  it("does not say there is a pair for an unlisted article, or when the other is only reachable by its link", async () => {
    await withDb(async (context) => {
      const { repository } = context;
      const source = await japaneseArticle(context);
      await repository.createCounterpart(owner, "ja-article", counterpartOf(source));
      const english = await repository.getArticle(owner, "en-article");
      const draft = await repository.saveDraft(owner, "en-article", { slug: english.slug, title: english.title, description: "How to spend a rainy day.", categorySlug: "walks", content: english.content, cover: english.cover ?? null }, english.revision);
      const japanese = await repository.getArticle(owner, "ja-article");
      await repository.commitPublication(owner, "ja-article", { expectedRevision: japanese.revision, visibility: "PUBLIC" });
      await repository.commitPublication(owner, "en-article", { expectedRevision: draft.revision, visibility: "UNLISTED" });
      assert.equal((await repository.getPublicArticleBySlug("ja-article-slug"))?.pair, undefined, "the other is unlisted");
      assert.equal((await repository.getPublicArticleBySlug("rainy-kamakura"))?.pair, undefined, "an unlisted article names no pair");
    });
  });
});

describe("the version before this one on a database with 0112 (#928)", { skip }, () => {
  it("writes and reads articles by the old statements, and a paired article by them as any other", async () => {
    await withDb(async (context) => {
      const { repository, pool } = context;
      // The old INSERT names none of the new columns and still works.
      await pool.query(
        "INSERT INTO guide_articles (id, slug, creator_actor_id, subject_kind, subject_provider_id, title, content) VALUES ('old-writer-a','old-writer-a',$1,'PROVIDER','provider-a','T',$2::jsonb)",
        [owner, JSON.stringify({ markdown: "", language: "ja" })],
      );
      // An article paired by this version: the old UPDATE (slug excluded once published) and SELECT of the old columns work on it.
      const source = await japaneseArticle(context);
      await repository.createCounterpart(owner, "ja-article", counterpartOf(source));
      const updated = await pool.query(
        `UPDATE guide_articles SET title='改題', description='d', content=$2::jsonb, revision=revision+1, updated_at=clock_timestamp() WHERE id=$1 RETURNING revision`,
        ["en-article", JSON.stringify({ language: "en", markdown: EN_BODY, author })],
      );
      assert.equal(Number(updated.rows[0]!.revision), 2);
      const old = await pool.query(
        `SELECT a.id, a.slug, a.creator_actor_id, a.subject_kind, a.subject_provider_id, a.category_slug, a.title, a.description, a.content,
                a.cover_asset_id::text AS cover_asset_id, a.cover_alt, a.cover_credit, a.cover_web_confirmed, a.status, a.revision, a.created_at, a.updated_at
           FROM guide_articles a WHERE a.id IN ('ja-article','en-article','old-writer-a') ORDER BY a.id`,
      );
      assert.equal(old.rows.length, 3);
      for (const row of old.rows) assert.doesNotThrow(() => parseGuideContent(row.content));
      // The old code never writes language/pair: moving an article's language away from its pair is refused by the database, not silently kept.
      await assert.rejects(() => pool.query("UPDATE guide_articles SET content=content || '{\"language\":\"ja\"}'::jsonb WHERE id='en-article'"), /duplicate key|guide_articles_pair_language/);
    });
  });
});
