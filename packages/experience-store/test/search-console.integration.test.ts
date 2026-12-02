import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { StoreAccessDeniedError } from "../src/errors.ts";
import { experiencePageOf, SearchConsoleRepository, type SearchPageRow, type SearchQueryRow } from "../src/search-console.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";

const databaseUrl = process.env.TEST_DATABASE_URL;
const PROPERTY = "https://travel.niho.life/";
const page = (path: string) => `https://travel.niho.life${path}`;
const row = (day: string, path: string, impressions: number, clicks: number, position: number): SearchPageRow => ({ day, page: page(path), impressions, clicks, position });
const query = (day: string, path: string, text: string, impressions: number, clicks: number, position = 5): SearchQueryRow => ({ ...row(day, path, impressions, clicks, position), query: text });

describe("experience page paths", () => {
  it("knows an experience's page in either language, and nothing else", () => {
    assert.deepEqual(experiencePageOf(page("/experiences/tea-walk"), PROPERTY), { slug: "tea-walk", locale: "en" });
    assert.deepEqual(experiencePageOf(page("/ja/experiences/tea-walk/"), PROPERTY), { slug: "tea-walk", locale: "ja" });
    assert.deepEqual(experiencePageOf(page("/experiences/tea-walk?ref=x"), PROPERTY), { slug: "tea-walk", locale: "en" });
    for (const other of [page("/experiences"), page("/guides/tea-walk"), page("/experiences/tea-walk/book"), "https://example.com/experiences/tea-walk", "not a url"]) {
      assert.equal(experiencePageOf(other, PROPERTY), null, other);
    }
  });
});

describe("Search Console days", { skip: databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false }, () => {
  it("keeps each experience's days once however often they are taken again, shows a host only its own experiences, and forgets after two years", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "search_console", { max: 4 });
    try {
      const { pool } = db;
      await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-a'),('provider-b')");
      await pool.query(
        `INSERT INTO provider_memberships (provider_id,member_identity_id,role)
         VALUES ('provider-a','owner-a','OWNER'),('provider-a','viewer-a','VIEWER'),('provider-b','owner-b','OWNER')`,
      );
      const product = (provider: string, id: string, slug: string, status: string) => `('${provider}','${id}','${slug}','${status}','Synthetic ${id}','{}','JPY',1000,'terms','seller','acct_synthetic','Synthetic Seller')`;
      await pool.query(
        `INSERT INTO experience_products
           (provider_id,id,slug,status,public_title,content,currency,unit_amount,cancellation_terms_ref,seller_niho_account_ref,stripe_connect_account_ref,seller_display_name)
         VALUES ${[
           // Only its page is public: the product stays DRAFT (publishPage), and its search numbers are still its own.
           product("provider-a", "tea", "tea-walk", "DRAFT"),
           // Taking bookings now; later stopped and back to DRAFT below: what it was found for stays.
           product("provider-a", "sea", "sea-walk", "PUBLISHED"),
           // Never published: nothing is taken, whatever its status.
           product("provider-a", "draft", "draft-walk", "DRAFT"),
           product("provider-a", "never", "never-walk", "PUBLISHED"),
           product("provider-b", "other", "other-walk", "PUBLISHED"),
           // The same public slug at two hosts: whose numbers they are is not known, so neither gets them.
           product("provider-a", "twin-a", "twin", "PUBLISHED"),
           product("provider-b", "twin-b", "twin", "PUBLISHED"),
         ].join(",")}`,
      );
      // The public copies (what the public page reads). A page-only copy has no seller or sale terms. tea was first public as tea-old.
      let version = 0;
      const publish = (provider: string, productId: string, slug: string, actor: string) => pool.query(
        `INSERT INTO experience_product_publications (provider_id,product_id,draft_version,slug,public_title,content,currency,unit_amount,cancellation_terms_ref,published_by_actor_id)
         VALUES ($1,$2,$3,$4,'Synthetic','{}','JPY',1000,'terms',$5)`,
        [provider, productId, ++version, slug, actor],
      );
      await publish("provider-a", "tea", "tea-old", "owner-a");
      await publish("provider-a", "tea", "tea-walk", "owner-a");
      await publish("provider-a", "sea", "sea-walk", "owner-a");
      await publish("provider-b", "other", "other-walk", "owner-b");
      await publish("provider-a", "twin-a", "twin", "owner-a");
      await publish("provider-b", "twin-b", "twin", "owner-b");
      const repository = new SearchConsoleRepository(pool);
      const slugs = await repository.experienceSlugs();
      assert.deepEqual([...slugs.keys()].sort(), ["other-walk", "sea-walk", "tea-old", "tea-walk"]);
      assert.deepEqual(slugs.get("tea-old"), { providerId: "provider-a", productId: "tea" });

      const days = { property: PROPERTY, from: "2026-11-20", to: "2026-11-22", nowUtc: "2026-11-25T03:00:00.000Z" };
      await repository.replaceDays({
        ...days,
        dataThrough: "2026-11-22",
        pages: [
          row("2026-11-20", "/experiences/tea-walk", 100, 5, 4),
          row("2026-11-20", "/experiences/tea-walk/", 20, 1, 9), // the same page with a slash: one row for the experience
          row("2026-11-21", "/ja/experiences/tea-walk", 30, 3, 2),
          row("2026-11-21", "/experiences/sea-walk", 10, 0, 20),
          row("2026-11-21", "/experiences/other-walk", 50, 10, 3),
          row("2026-11-21", "/experiences/draft-walk", 99, 9, 1),
          row("2026-11-21", "/experiences/never-walk", 99, 9, 1),
          row("2026-11-21", "/experiences/twin", 99, 9, 1),
          row("2026-11-21", "/experiences/unknown", 99, 9, 1),
          row("2026-11-21", "/guides/tea-walk", 99, 9, 1),
        ],
        queries: [
          query("2026-11-20", "/experiences/tea-walk", "kamakura tea", 40, 4),
          query("2026-11-21", "/ja/experiences/tea-walk", "鎌倉  茶道 ", 20, 2),
          query("2026-11-21", "/experiences/tea-walk", "kamakura tea", 10, 1),
          query("2026-11-21", "/experiences/tea-walk", "rare words", 3, 1),
          query("2026-11-21", "/experiences/other-walk", "other host words", 50, 10),
        ],
      });
      const stored = await pool.query("SELECT provider_id,product_id,locale,day::text,impressions,clicks,position_sum FROM experience_search_daily ORDER BY product_id,locale,day");
      assert.deepEqual(stored.rows, [
        { provider_id: "provider-b", product_id: "other", locale: "en", day: "2026-11-21", impressions: 50, clicks: 10, position_sum: 150 },
        { provider_id: "provider-a", product_id: "sea", locale: "en", day: "2026-11-21", impressions: 10, clicks: 0, position_sum: 200 },
        { provider_id: "provider-a", product_id: "tea", locale: "en", day: "2026-11-20", impressions: 120, clicks: 6, position_sum: 580 },
        { provider_id: "provider-a", product_id: "tea", locale: "ja", day: "2026-11-21", impressions: 30, clicks: 3, position_sum: 60 },
      ]);

      // sea stops taking bookings and goes back to DRAFT: what it was found for is still taken (it was public once).
      await pool.query("UPDATE experience_products SET status='DRAFT' WHERE provider_id='provider-a' AND id='sea'");
      await repository.replaceDays({
        ...days,
        dataThrough: "2026-11-22",
        pages: [row("2026-11-20", "/experiences/tea-walk", 100, 5, 4), row("2026-11-20", "/experiences/tea-walk/", 20, 1, 9), row("2026-11-21", "/ja/experiences/tea-walk", 30, 3, 2),
          row("2026-11-21", "/experiences/sea-walk", 10, 0, 20), row("2026-11-21", "/experiences/other-walk", 50, 10, 3), row("2026-11-21", "/experiences/tea-old", 4, 0, 30)],
        queries: [],
      });
      const kept = await pool.query("SELECT product_id,locale,day::text,impressions FROM experience_search_daily WHERE provider_id='provider-a' ORDER BY product_id,locale,day");
      assert.deepEqual(kept.rows, [
        { product_id: "sea", locale: "en", day: "2026-11-21", impressions: 10 },
        { product_id: "tea", locale: "en", day: "2026-11-20", impressions: 120 },
        // The old name's page counts for the same experience.
        { product_id: "tea", locale: "en", day: "2026-11-21", impressions: 4 },
        { product_id: "tea", locale: "ja", day: "2026-11-21", impressions: 30 },
      ]);

      // Taking the same days again (GSC finishes the last days later): the days are replaced, never added to.
      await repository.replaceDays({
        ...days,
        nowUtc: "2026-11-26T03:00:00.000Z",
        dataThrough: "2026-11-22",
        pages: [row("2026-11-20", "/experiences/tea-walk", 130, 7, 4), row("2026-11-22", "/experiences/tea-walk", 10, 1, 6)],
        queries: [query("2026-11-20", "/experiences/tea-walk", "kamakura tea", 40, 4)],
      });
      const again = await pool.query("SELECT product_id,day::text,impressions FROM experience_search_daily ORDER BY product_id,day");
      assert.deepEqual(again.rows, [{ product_id: "tea", day: "2026-11-20", impressions: 130 }, { product_id: "tea", day: "2026-11-22", impressions: 10 }]);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM experience_search_queries_daily")).rows[0]?.n, 1);

      // Put the first answer back for the reads below.
      await repository.replaceDays({
        ...days,
        dataThrough: "2026-11-22",
        pages: [row("2026-11-20", "/experiences/tea-walk", 120, 6, 4.8333333333), row("2026-11-21", "/ja/experiences/tea-walk", 30, 3, 2), row("2026-11-21", "/experiences/sea-walk", 10, 0, 20), row("2026-11-21", "/experiences/other-walk", 50, 10, 3)],
        queries: [
          query("2026-11-20", "/experiences/tea-walk", "kamakura tea", 40, 4),
          query("2026-11-21", "/ja/experiences/tea-walk", "鎌倉  茶道 ", 20, 2),
          query("2026-11-21", "/experiences/tea-walk", "kamakura tea", 10, 1),
          query("2026-11-21", "/experiences/tea-walk", "rare words", 3, 1),
          query("2026-11-21", "/experiences/other-walk", "other host words", 50, 10),
        ],
      });

      const owner = { providerId: "provider-a", actorId: "owner-a" };
      const summary = await repository.providerSummary(owner, { property: PROPERTY, from: "2026-11-01", to: "2026-11-30" });
      assert.deepEqual(summary.connection, { status: "CONNECTED", detail: null, dataThrough: "2026-11-22", lastSuccessAtUtc: "2026-11-25T03:00:00.000Z" });
      assert.equal(summary.totals.impressions, 160);
      assert.equal(summary.totals.clicks, 9);
      assert.ok(Math.abs(summary.totals.ctr! - 9 / 160) < 1e-9);
      assert.ok(Math.abs(summary.totals.position! - (580 + 60 + 200) / 160) < 1e-6);
      assert.deepEqual(summary.products.map((item) => [item.productId, item.impressions]), [["tea", 150], ["sea", 10]]);
      // Few impressions: no rate or position (データ不足).
      assert.deepEqual([summary.products[1]!.ctr, summary.products[1]!.position], [null, null]);
      // Search words: this host's only, those seen 5 times or more, most clicked first; the spaces of a word are made one.
      assert.deepEqual(summary.topQueries.map((item) => [item.query, item.impressions, item.clicks]), [["kamakura tea", 50, 5], ["鎌倉 茶道", 20, 2]]);
      // One experience.
      const sea = await repository.providerSummary(owner, { property: PROPERTY, from: "2026-11-01", to: "2026-11-30", productId: "sea" });
      assert.deepEqual([sea.totals.impressions, sea.topQueries.length], [10, 0]);
      // A member who only views reads it too; another host's owner and a stranger do not.
      assert.equal((await repository.providerSummary({ providerId: "provider-a", actorId: "viewer-a" }, { property: PROPERTY, from: "2026-11-01", to: "2026-11-30" })).totals.impressions, 160);
      await assert.rejects(() => repository.providerSummary({ providerId: "provider-a", actorId: "owner-b" }, { property: PROPERTY, from: "2026-11-01", to: "2026-11-30" }), StoreAccessDeniedError);
      await assert.rejects(() => repository.providerSummary({ providerId: "provider-a", actorId: "stranger" }, { property: PROPERTY, from: "2026-11-01", to: "2026-11-30" }), StoreAccessDeniedError);

      // Not connected yet: the job ends quietly (logged once a day) and the last day taken stays.
      assert.deepEqual(await repository.markUnavailable({ property: PROPERTY, status: "NOT_CONNECTED", detail: "PERMISSION", nowUtc: "2026-11-27T03:00:00.000Z" }), { firstToday: true });
      assert.deepEqual(await repository.markUnavailable({ property: PROPERTY, status: "NOT_CONNECTED", detail: "PERMISSION", nowUtc: "2026-11-27T09:00:00.000Z" }), { firstToday: false });
      assert.deepEqual(await repository.markUnavailable({ property: PROPERTY, status: "NOT_CONNECTED", detail: "PERMISSION", nowUtc: "2026-11-28T00:10:00.000Z" }), { firstToday: true });
      const quiet = await repository.providerSummary(owner, { property: PROPERTY, from: "2026-11-01", to: "2026-11-30" });
      assert.deepEqual(quiet.connection, { status: "NOT_CONNECTED", detail: "PERMISSION", dataThrough: "2026-11-22", lastSuccessAtUtc: "2026-11-25T03:00:00.000Z" });
      // Another property has never been taken.
      assert.equal((await repository.providerSummary(owner, { property: "https://travel-stg.niho.life/", from: "2026-11-01", to: "2026-11-30" })).connection.status, "NEVER");

      // Two years: older days go.
      assert.equal(await repository.deleteBefore("2026-11-21"), 2);
      assert.deepEqual((await pool.query("SELECT DISTINCT day::text FROM experience_search_daily ORDER BY 1")).rows.map((item) => item.day), ["2026-11-21"]);
    } finally {
      await db.dispose();
    }
  });
});
