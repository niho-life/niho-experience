import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { StoreConflictError, StoreValidationError } from "../src/errors.ts";
import { GuideRepository } from "../src/guides.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";

const databaseUrl = process.env.TEST_DATABASE_URL;
const owner = "hst_synthetic_ja_owner";
const author = { name: "合成 花子", role: "合成のホスト", bio: "使い捨てのDBテスト用の紹介です。" } as const;

/** 読みもの (#154): a guide written in Japanese publishes for the Japanese site and the English rules stay as they were. */
describe("Japanese guides in the CMS (#154)", { skip: databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false }, () => {
  it("publishes an article declared Japanese when its title and body are Japanese, and keeps the English article's Latin-script rule", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "guide_ja", { max: 2 });
    const pool = db.pool;
    try {
      await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-a')");
      await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ('provider-a',$1,'OWNER',true)", [owner]);
      await pool.query("INSERT INTO guide_categories (slug,label_en,label_ja,display_order,active) VALUES ('walks','Walks','歩く',10,true)");
      const repository = new GuideRepository(pool);

      const draft = await repository.createArticle(owner, {
        id: "ja-guide", slug: "ja-guide", subject: { kind: "PROVIDER", providerId: "provider-a" },
        title: "雨の日の鎌倉", categorySlug: "walks",
        content: { language: "ja", markdown: "## 屋根の下で\n\n雨の日は、手を動かす体験がいいです。", author },
      });
      assert.equal(draft.content.language, "ja");
      const saved = await repository.saveDraft(owner, draft.id, {
        slug: draft.slug, title: draft.title, description: "雨の日の過ごし方。", categorySlug: "walks",
        content: { language: "ja", markdown: "## 屋根の下で\n\n雨の日は、手を動かす体験がいいです。", author },
      }, draft.revision);
      const published = await repository.commitPublication(owner, draft.id, { expectedRevision: saved.revision, visibility: "PUBLIC" });
      assert.equal(published.content.language, "ja");
      assert.equal(published.title, "雨の日の鎌倉");
      assert.equal((await repository.getPublicArticleBySlug("ja-guide"))?.content.language, "ja");
      assert.deepEqual((await repository.listPublicArticles()).map((article) => [article.slug, article.content.language]), [["ja-guide", "ja"]]);

      // Declared Japanese but written in English: refused. Declared English but written in Japanese: refused as before.
      const wrong = await repository.createArticle(owner, {
        id: "wrong-ja", slug: "wrong-ja", subject: { kind: "PROVIDER", providerId: "provider-a" },
        title: "A rainy day", categorySlug: "walks",
        content: { language: "ja", markdown: "## Under a roof\n\nA hands-on experience suits a rainy day.", author },
      });
      await assert.rejects(() => repository.commitPublication(owner, wrong.id, { expectedRevision: wrong.revision, visibility: "PUBLIC" }), StoreValidationError);
      const englishInJapanese = await repository.createArticle(owner, {
        id: "wrong-en", slug: "wrong-en", subject: { kind: "PROVIDER", providerId: "provider-a" },
        title: "雨の日の鎌倉（英語と宣言）", categorySlug: "walks",
        content: { language: "en", markdown: "## 屋根の下で\n\n雨の日は、手を動かす体験がいいです。", author },
      });
      await assert.rejects(() => repository.commitPublication(owner, englishInJapanese.id, { expectedRevision: englishInJapanese.revision, visibility: "PUBLIC" }), StoreValidationError);

      // No other language, and a missing declaration still cannot publish.
      await assert.rejects(() => repository.createArticle(owner, {
        id: "fr-guide", slug: "fr-guide", subject: { kind: "PROVIDER", providerId: "provider-a" }, title: "Pluie",
        content: { language: "fr" as never, markdown: "## Pluie\n\nBonjour." },
      }), StoreValidationError);
      const undeclared = await repository.createArticle(owner, {
        id: "undeclared", slug: "undeclared", subject: { kind: "PROVIDER", providerId: "provider-a" }, title: "雨", categorySlug: "walks",
        content: { markdown: "## 見出し\n\n本文です。", author },
      });
      await assert.rejects(() => repository.commitPublication(owner, undeclared.id, { expectedRevision: undeclared.revision, visibility: "PUBLIC" }), StoreValidationError);
    } finally {
      await db.dispose();
    }
  });

  it("changes the language freely until the first publication, then refuses it with its own reason (#927)", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "guide_language_lock", { max: 2 });
    const pool = db.pool;
    try {
      await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-a')");
      await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ('provider-a',$1,'OWNER',true)", [owner]);
      await pool.query("INSERT INTO guide_categories (slug,label_en,label_ja,display_order,active) VALUES ('walks','Walks','歩く',10,true)");
      const repository = new GuideRepository(pool);
      const created = await repository.createArticle(owner, {
        id: "lock-guide", slug: "lock-guide", subject: { kind: "PROVIDER", providerId: "provider-a" },
        title: "雨の日の鎌倉", categorySlug: "walks",
        content: { language: "ja", markdown: "## 屋根の下で\n\n雨の日は、手を動かす体験がいいです。", author },
      });
      const draftOf = (language: "en" | "ja", title: string, markdown: string) => ({
        slug: created.slug, title, description: "", categorySlug: "walks", content: { language, markdown, author },
      });

      // Before the first publication: both ways, and the title and body stay as written.
      const english = await repository.saveDraft(owner, created.id, draftOf("en", "A rainy day in Kamakura", "## Under a roof\n\nA hands-on experience suits a rainy day."), created.revision);
      assert.equal(english.content.language, "en");
      assert.equal(english.title, "A rainy day in Kamakura");
      const japanese = await repository.saveDraft(owner, created.id, draftOf("ja", "雨の日の鎌倉", "## 屋根の下で\n\n雨の日は、手を動かす体験がいいです。"), english.revision);
      assert.equal(japanese.content.language, "ja");

      // Saving the same language is not a change, published or not.
      const published = await repository.commitPublication(owner, created.id, { expectedRevision: japanese.revision, visibility: "PUBLIC" });
      const afterPublish = await repository.getArticle(owner, created.id);
      const sameLanguage = await repository.saveDraft(owner, created.id, draftOf("ja", "雨の日の鎌倉（改）", "## 屋根の下で\n\n雨の日は、手を動かす体験がいいです。"), afterPublish.revision);
      assert.equal(sameLanguage.title, "雨の日の鎌倉（改）");
      assert.equal(published.content.language, "ja");

      // After it: refused with the language's reason, and nothing changes. A stopped article was still published once.
      const refuse = (revision: number) => repository.saveDraft(owner, created.id, draftOf("en", "A rainy day in Kamakura", "## Under a roof\n\nA hands-on experience suits a rainy day."), revision);
      await assert.rejects(() => refuse(sameLanguage.revision), (error: unknown) => error instanceof StoreConflictError && error.detail?.reason === "GUIDE_LANGUAGE_LOCKED");
      const stopped = await repository.stopPublication(owner, created.id, sameLanguage.revision);
      await assert.rejects(() => refuse(stopped.revision), (error: unknown) => error instanceof StoreConflictError && error.detail?.reason === "GUIDE_LANGUAGE_LOCKED");
      const unchanged = await repository.getArticle(owner, created.id);
      assert.equal(unchanged.content.language, "ja");
      assert.equal(unchanged.revision, stopped.revision);

      // An article that was never published keeps no such lock, even when another article of the owner was.
      const other = await repository.createArticle(owner, {
        id: "free-guide", slug: "free-guide", subject: { kind: "PROVIDER", providerId: "provider-a" }, title: "Free", content: { language: "ja", markdown: "" },
      });
      const switched = await repository.saveDraft(owner, other.id, { slug: other.slug, title: "Free", description: "", content: { language: "en", markdown: "" } }, other.revision);
      assert.equal(switched.content.language, "en");
    } finally {
      await db.dispose();
    }
  });

  it("tells an address another guide already has from a save that lost to another screen, by its reason code (#927)", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "guide_slug_taken", { max: 2 });
    const pool = db.pool;
    try {
      await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-a')");
      await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ('provider-a',$1,'OWNER',true)", [owner]);
      const repository = new GuideRepository(pool);
      const make = (id: string, slug: string) => repository.createArticle(owner, { id, slug, subject: { kind: "PROVIDER", providerId: "provider-a" }, title: "", content: { language: "en", markdown: "" } });
      const first = await make("first-guide", "a-slow-kamakura-morning");
      const second = await make("second-guide", "20261202-9a7b3c1d0000");
      const draft = (slug: string) => ({ slug, title: "A slow Kamakura morning", description: "", content: { language: "en" as const, markdown: "" } });

      // The title-made address is taken: its own reason, and nothing changes.
      await assert.rejects(() => repository.saveDraft(owner, second.id, draft(first.slug), second.revision), (error: unknown) => error instanceof StoreConflictError && error.detail?.reason === "GUIDE_SLUG_TAKEN");
      assert.equal((await repository.getArticle(owner, second.id)).slug, "20261202-9a7b3c1d0000");
      assert.equal((await repository.getArticle(owner, second.id)).revision, second.revision);

      // Another address (the short word added) goes through; a stale revision stays a plain conflict with no reason.
      const saved = await repository.saveDraft(owner, second.id, draft(`${first.slug}-9a7b3`), second.revision);
      assert.equal(saved.slug, "a-slow-kamakura-morning-9a7b3");
      await assert.rejects(() => repository.saveDraft(owner, second.id, draft("another-address"), second.revision), (error: unknown) => error instanceof StoreConflictError && error.detail === undefined);
    } finally {
      await db.dispose();
    }
  });
});
