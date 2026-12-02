import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import type { Pool } from "pg";
import { StoreValidationError } from "../src/errors.ts";
import { ExperiencePublicationRepository } from "../src/experience-publication.ts";
import { HostAccounts } from "../src/host-accounts.ts";
import { TravelerMetricsRepository, type TravelerMetricRecord } from "../src/traveler-metrics.ts";
import type { HostActor } from "../src/types.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";
import { seedNotificationAddresses } from "./helpers/notification-address.ts";

/*
 * 分析の数え始め (#945)：生のできごとを、日本時間の日が終わったら日ごとの数にして消す。人数は、その日の中の印の数。
 * Real schema, synthetic data.
 */
const databaseUrl = process.env.TEST_DATABASE_URL;
const skip = databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false;
const PROVIDER = "provider-metrics";
const CHECKS = { manuscriptReady: true, photosReady: true } as const;

async function withDb(run: (pool: Pool) => Promise<void>): Promise<void> {
  const db = await createIsolatedDatabase(databaseUrl, "traveler_metrics", { max: 4 });
  try { await run(db.pool); } finally { await db.dispose(); }
}

/** A page-only publication (no seller, no schedule): the smallest public experience page. */
async function publicPage(pool: Pool, slug: string): Promise<{ readonly owner: HostActor; readonly productId: string }> {
  await pool.query("INSERT INTO experience_providers (id) VALUES ($1) ON CONFLICT DO NOTHING", [PROVIDER]);
  const accounts = new HostAccounts(pool);
  const { hostAccountId } = await accounts.provisionHostAccount({ email: `${slug}@example.test`, nowUtc: new Date().toISOString() });
  await accounts.grantProviderOwner({ providerId: PROVIDER, hostAccountId, nowUtc: new Date().toISOString() });
  await seedNotificationAddresses(pool, hostAccountId);
  const owner = { providerId: PROVIDER, actorId: hostAccountId };
  const publications = new ExperiencePublicationRepository(pool);
  const draft = await publications.createDraft(owner, {
    slug, publicTitle: "Synthetic metrics walk", currency: "JPY", unitAmount: 4_000,
    content: {
      lead: "A synthetic lead.", description: "A synthetic description.", facts: { language: "English" },
      highlights: ["A synthetic highlight."], included: [], notIncluded: [], knowBeforeYouGo: [], notSuitableFor: [], timeline: [],
      meetingOverview: "Near a synthetic station.", meetingPointDisclosure: "AFTER_BOOKING", meetingPoint: null,
    },
  });
  const photoId = randomUUID();
  await publications.addMedia(owner, draft.id, {
    id: photoId, objectKey: `experience-products/${photoId}.jpg`, sourceRefHash: "7".repeat(64),
    width: 640, height: 480, byteSize: 2048, altText: "Synthetic photo", altTextJa: "合成写真", publicCredit: null,
  });
  const current = await publications.getProduct(owner, draft.id);
  await publications.saveSaleTerms(owner, draft.id, {
    expectedDraftVersion: current.version, expectedStateVersion: null, expectedSaleTermsVersion: null,
    saleTerms: {
      offerPrices: null, childPricing: null, minimumParticipants: 1, minimumChargeableParticipants: 1, maxPartySize: 6,
      cancellationPolicy: "CUSTOM", cancellationWindowMinutesBeforeStart: 90, cancellationRefundBasisPoints: 0,
      minimumAttendance: 1, bookingQuestions: [], conditionsVersion: null,
    } as never,
    checks: CHECKS,
  });
  const ready = await publications.getProduct(owner, draft.id);
  await publications.publishPage(owner, draft.id, { expectedDraftVersion: ready.version, expectedStateVersion: null, checks: CHECKS });
  return { owner, productId: draft.id };
}

const event = (overrides: Partial<TravelerMetricRecord> = {}): TravelerMetricRecord => ({
  providerId: PROVIDER, productId: "product-x", locale: "en", source: "direct", shareLink: "", event: "view", detail: "", guests: null,
  visitor: "a".repeat(16), ...overrides,
});
const rawDay = (pool: Pool, day: string) => pool.query("UPDATE traveler_metric_events SET day=$1::date, received_at=$1::date + time '12:00' AT TIME ZONE 'Asia/Tokyo'", [day]);

describe("traveler metrics (#945)", { skip }, () => {
  it("finds the experience of a public page by its slug, and nothing for an unknown slug", async () => withDb(async (pool) => {
    const metrics = new TravelerMetricsRepository(pool);
    const page = await publicPage(pool, "metrics-walk");
    assert.deepEqual(await metrics.publicProductBySlug("metrics-walk"), { providerId: PROVIDER, productId: page.productId });
    assert.equal(await metrics.publicProductBySlug("no-such-walk"), null);
    assert.equal(await metrics.publicProductBySlug(""), null);
    assert.equal(await metrics.publicProductBySlug("x".repeat(161)), null);
  }));

  it("records only the recorded shape: no address, path or free text gets in", async () => withDb(async (pool) => {
    const metrics = new TravelerMetricsRepository(pool);
    assert.equal(await metrics.record([event(), event({ event: "date_pick", detail: "2026-12-12:open", guests: 2 })]), 2);
    for (const bad of [
      event({ visitor: "not-a-mark" }), event({ source: "https://evil.example" as never }), event({ event: "purchase" as never }),
      event({ detail: "/experiences/a?q=secret" }), event({ shareLink: "UPPER" }), event({ guests: 0 }), event({ locale: "fr" as never }),
    ]) {
      await assert.rejects(() => metrics.record([bad]), StoreValidationError);
    }
    await assert.rejects(() => metrics.record(Array.from({ length: 31 }, () => event())), StoreValidationError);
    const columns = (await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name IN ('traveler_metric_events','traveler_metric_daily')")).rows.map((row) => String(row.column_name));
    for (const forbidden of ["ip", "ip_address", "url", "path", "referrer", "query", "user_agent", "email", "name"]) assert.ok(!columns.includes(forbidden), forbidden);
  }));

  it("folds a finished Japan day into daily counts (visitors are distinct marks that day), with the summary rows, and deletes those raw rows, keeping today's", async () => withDb(async (pool) => {
    const metrics = new TravelerMetricsRepository(pool);
    const a = "a".repeat(16);
    const b = "b".repeat(16);
    await metrics.record([
      event({ visitor: a }), event({ visitor: a }), event({ visitor: b }),
      event({ visitor: a, locale: "ja" }),
      event({ visitor: a, source: "share_link", shareLink: "ig7k2abc" }),
      event({ visitor: a, event: "date_pick", detail: "2026-12-12:open", guests: 2 }),
      event({ visitor: b, event: "date_pick", detail: "2026-12-12:open", guests: 3 }),
      event({ visitor: b, event: "dwell", detail: "30" }),
    ]);
    await rawDay(pool, "2026-12-01");
    await metrics.record([event({ visitor: a })]); // today (the real clock): stays raw

    // 2026-12-02 00:10 JST: the 1st is over.
    const folded = await metrics.aggregate(new Date("2026-12-01T15:10:00.000Z"));
    assert.equal(folded.aggregated, 8);
    assert.equal(folded.groups, 1);
    const daily = (await pool.query(
      `SELECT to_char(day,'YYYY-MM-DD') AS day, locale, source, share_link, event, detail, visitors, events, guests
         FROM traveler_metric_daily ORDER BY event, locale, source, share_link, detail`,
    )).rows.map((row) => [row.locale, row.source, row.share_link, row.event, row.detail, row.visitors, row.events, row.guests]);
    assert.ok(daily.every(() => true));
    const row = (locale: string, source: string, shareLink: string, name: string, detail: string) =>
      daily.find((item) => item[0] === locale && item[1] === source && item[2] === shareLink && item[3] === name && item[4] === detail)?.slice(5);
    // The finest rows.
    assert.deepEqual(row("en", "direct", "", "view", ""), [2, 3, 0]);
    assert.deepEqual(row("ja", "direct", "", "view", ""), [1, 1, 0]);
    assert.deepEqual(row("en", "share_link", "ig7k2abc", "view", ""), [1, 1, 0]);
    assert.deepEqual(row("en", "direct", "", "date_pick", "2026-12-12:open"), [2, 2, 5]);
    // The experience's day: people who viewed it, whatever the language or the source (a and b: 2, not 2 + 1 + 1).
    assert.deepEqual(row("all", "all", "", "view", ""), [2, 5, 0]);
    // Per source (with the share link), per language, per detail.
    assert.deepEqual(row("all", "direct", "", "view", ""), [2, 4, 0]);
    assert.deepEqual(row("all", "share_link", "ig7k2abc", "view", ""), [1, 1, 0]);
    assert.deepEqual(row("en", "all", "", "view", ""), [2, 4, 0]);
    assert.deepEqual(row("ja", "all", "", "view", ""), [1, 1, 0]);
    assert.deepEqual(row("all", "all", "", "date_pick", "2026-12-12:open"), [2, 2, 5]);
    assert.deepEqual(row("all", "all", "", "date_pick", ""), [2, 2, 5]);
    assert.deepEqual(row("all", "all", "", "dwell", "30"), [1, 1, 0]);
    const raw = (await pool.query("SELECT count(*)::int AS n FROM traveler_metric_events")).rows[0]!.n;
    assert.equal(raw, 1, "today's row stays raw: its visitors are counted when the day is over");

    // Running again changes nothing; a late row of the same day is added to the same daily rows.
    assert.equal((await metrics.aggregate(new Date("2026-12-01T15:11:00.000Z"))).aggregated, 0);
    await metrics.record([event({ visitor: "c".repeat(16) })]);
    await pool.query("UPDATE traveler_metric_events SET day='2026-12-01' WHERE visitor=$1", ["c".repeat(16)]);
    await metrics.aggregate(new Date("2026-12-01T15:12:00.000Z"));
    const view = (await pool.query("SELECT visitors, events FROM traveler_metric_daily WHERE locale='all' AND source='all' AND event='view' AND detail=''")).rows[0];
    assert.deepEqual([view?.visitors, view?.events], [3, 6]);
  }));

  it("counts the list's date searches (#965, migration 0118) apart from the date picks: someone who only searched the list is not in the funnel's date step", async () => withDb(async (pool) => {
    const metrics = new TravelerMetricsRepository(pool);
    const a = "a".repeat(16);
    const b = "b".repeat(16);
    await metrics.record([
      event({ visitor: a, event: "date_pick", detail: "2026-12-12:none", guests: 2 }),
      event({ visitor: a, source: "niho_list", event: "date_search", detail: "2026-12-12:none", guests: 2 }),
      event({ visitor: b, source: "niho_list", event: "date_search", detail: "2026-12-12:none" }),
    ]);
    await rawDay(pool, "2026-12-01");
    assert.equal((await metrics.aggregate(new Date("2026-12-01T15:10:00.000Z"))).aggregated, 3);
    const counts = async (name: string, detail: string) => (await pool.query(
      "SELECT visitors, events, guests FROM traveler_metric_daily WHERE locale='all' AND source='all' AND share_link='' AND event=$1 AND detail=$2",
      [name, detail],
    )).rows.map((row) => [row.visitors, row.events, row.guests])[0];
    assert.deepEqual(await counts("date_pick", "2026-12-12:none"), [1, 1, 2]);
    assert.deepEqual(await counts("date_pick", ""), [1, 1, 2]);
    assert.deepEqual(await counts("date_search", "2026-12-12:none"), [2, 2, 2]);
  }));

  it("folds at most the given number of (day, experience) groups a run, and two runs at once never count a row twice", async () => withDb(async (pool) => {
    const metrics = new TravelerMetricsRepository(pool);
    for (let product = 0; product < 3; product += 1) {
      await metrics.record(Array.from({ length: 20 }, (_, index) => event({ productId: `p${product}`, visitor: index.toString(16).padStart(16, "0") })));
    }
    await rawDay(pool, "2026-12-01");
    const first = await metrics.aggregate(new Date("2026-12-01T15:10:00.000Z"), { groups: 2 });
    assert.equal(first.groups, 2);
    assert.equal(first.aggregated, 40);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM traveler_metric_events")).rows[0]!.n, 20);

    // The rest, by two runs at the same time: each row is counted once.
    await metrics.record(Array.from({ length: 20 }, (_, index) => event({ productId: "p9", visitor: index.toString(16).padStart(16, "0") })));
    await pool.query("UPDATE traveler_metric_events SET day='2026-12-01'");
    const [x, y] = await Promise.all([
      metrics.aggregate(new Date("2026-12-01T15:11:00.000Z")),
      metrics.aggregate(new Date("2026-12-01T15:11:00.000Z")),
    ]);
    assert.equal(x.aggregated + y.aggregated, 40);
    const totals = (await pool.query(
      "SELECT product_id, visitors, events FROM traveler_metric_daily WHERE locale='all' AND source='all' AND event='view' AND detail='' ORDER BY product_id",
    )).rows.map((row) => [row.product_id, row.visitors, row.events]);
    assert.deepEqual(totals, [["p0", 20, 20], ["p1", 20, 20], ["p2", 20, 20], ["p9", 20, 20]]);
  }));

  it("finds the share links of one send in one statement, and nothing for an unknown mark", async () => withDb(async (pool) => {
    const metrics = new TravelerMetricsRepository(pool);
    const page = await publicPage(pool, "metrics-share-walk");
    await pool.query("INSERT INTO traveler_share_links (id, provider_id, product_id, placement, locale) VALUES ('ig7k2abc', $1, $2, 'Instagram', 'en'), ('hostpage1', $1, NULL, 'Flyer', 'ja')", [PROVIDER, page.productId]);
    const targets = await metrics.resolveTargets(["metrics-share-walk", "no-such-walk", "metrics-share-walk"], ["ig7k2abc", "hostpage1", "fake1234", "BAD"]);
    assert.deepEqual(targets.products.get("metrics-share-walk"), { providerId: PROVIDER, productId: page.productId });
    assert.equal(targets.products.get("no-such-walk"), null);
    assert.deepEqual(targets.shareLinks.get("ig7k2abc"), { providerId: PROVIDER, productId: page.productId });
    assert.deepEqual(targets.shareLinks.get("hostpage1"), { providerId: PROVIDER, productId: null });
    assert.equal(targets.shareLinks.get("fake1234"), null);
    assert.equal(targets.shareLinks.has("BAD"), false);
  }));

  it("deletes raw rows older than two days even when they were never folded, and daily counts after two years", async () => withDb(async (pool) => {
    const metrics = new TravelerMetricsRepository(pool);
    await pool.query(
      `INSERT INTO traveler_metric_daily (day, provider_id, product_id, locale, source, event, visitors, events)
       VALUES ('2024-11-30', $1, 'p', 'en', 'direct', 'view', 1, 1), ('2024-12-02', $1, 'p', 'en', 'direct', 'view', 1, 1)`,
      [PROVIDER],
    );
    await metrics.record([event()]);
    // A raw row of a day that has not ended by the clock passed in, but older than two days by its arrival: expired.
    await pool.query("UPDATE traveler_metric_events SET day='2026-12-05', received_at='2026-11-28T00:00:00Z'");
    const result = await metrics.aggregate(new Date("2026-12-01T15:10:00.000Z"));
    assert.equal(result.expiredRaw, 1);
    assert.equal(result.expiredDaily, 1);
    assert.deepEqual((await pool.query("SELECT to_char(day,'YYYY-MM-DD') AS day FROM traveler_metric_daily")).rows.map((row) => row.day), ["2024-12-02"]);
  }));
});
