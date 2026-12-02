import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import type { Pool } from "pg";
import { StoreAccessDeniedError, StoreValidationError } from "../src/errors.ts";
import { ExperiencePublicationRepository } from "../src/experience-publication.ts";
import { HOST_SHARE_LINK_LIMIT, HostAnalyticsRepository } from "../src/host-analytics.ts";
import { HostAccounts } from "../src/host-accounts.ts";
import type { HostActor } from "../src/types.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";
import { seedNotificationAddresses } from "./helpers/notification-address.ts";

/*
 * 分析タブ (#946)：日ごとの数のまとめの行・確定した予約・共有リンクを、ホストの OWNER とメンバーだけが、自分のホストの分だけ読む。
 * 共有リンクを作る・消すのは OWNER だけ。Real schema, synthetic data.
 */
const databaseUrl = process.env.TEST_DATABASE_URL;
const skip = databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false;
const PROVIDER = "provider-analytics";
const OTHER = "provider-other";
const CHECKS = { manuscriptReady: true, photosReady: true } as const;
const PERIOD = { from: "2026-11-02", to: "2026-12-01", previousFrom: "2026-10-03" } as const;

async function withDb(run: (pool: Pool) => Promise<void>): Promise<void> {
  const db = await createIsolatedDatabase(databaseUrl, "host_analytics", { max: 4 });
  try { await run(db.pool); } finally { await db.dispose(); }
}

/** A page-only publication (no seller, no schedule): the smallest public experience page, and its OWNER. */
async function publicPage(pool: Pool, slug: string): Promise<{ readonly owner: HostActor; readonly productId: string }> {
  await pool.query("INSERT INTO experience_providers (id) VALUES ($1) ON CONFLICT DO NOTHING", [PROVIDER]);
  const accounts = new HostAccounts(pool);
  const { hostAccountId } = await accounts.provisionHostAccount({ email: `${slug}@example.test`, nowUtc: new Date().toISOString() });
  await accounts.grantProviderOwner({ providerId: PROVIDER, hostAccountId, nowUtc: new Date().toISOString() });
  await seedNotificationAddresses(pool, hostAccountId);
  const owner = { providerId: PROVIDER, actorId: hostAccountId };
  const publications = new ExperiencePublicationRepository(pool);
  const draft = await publications.createDraft(owner, {
    slug, publicTitle: "Synthetic analytics walk", currency: "JPY", unitAmount: 4_000,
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

async function product(pool: Pool, providerId: string, id: string): Promise<void> {
  await pool.query("INSERT INTO experience_providers (id) VALUES ($1) ON CONFLICT DO NOTHING", [providerId]);
  await pool.query(
    `INSERT INTO experience_products
       (provider_id,id,slug,status,public_title,content,currency,unit_amount,cancellation_terms_ref,seller_niho_account_ref,stripe_connect_account_ref,seller_display_name)
     VALUES ($1,$2,$3,'DRAFT',$4,'{}','JPY',1000,'terms','seller','acct_synthetic','Sample Seller')`,
    [providerId, id, `sample-${id}`, `Synthetic ${id}`],
  );
}

type DailyRow = { day: string; providerId?: string; productId: string; locale?: string; source?: string; shareLink?: string; event: string; detail?: string; visitors: number; events?: number };
async function daily(pool: Pool, rows: readonly DailyRow[]): Promise<void> {
  for (const row of rows) {
    await pool.query(
      `INSERT INTO traveler_metric_daily (day,provider_id,product_id,locale,source,share_link,event,detail,visitors,events)
       VALUES ($1::date,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [row.day, row.providerId ?? PROVIDER, row.productId, row.locale ?? "all", row.source ?? "all", row.shareLink ?? "", row.event, row.detail ?? "", row.visitors, row.events ?? row.visitors],
    );
  }
}

let sequence = 0;
/** A booking made at `createdAtUtc`, and its guest row with `utm` (the booking table's keys). */
async function booking(pool: Pool, input: { providerId?: string; productId: string; createdAtUtc: string; status?: "CONFIRMED" | "CANCELLED"; utm?: Record<string, string> | null; channel?: "SITE" | "EMBED" | null }): Promise<void> {
  sequence += 1;
  const providerId = input.providerId ?? PROVIDER;
  const ruleId = `rule-${input.productId}`;
  await pool.query(
    `INSERT INTO schedule_rules
       (provider_id,id,product_id,time_zone,starts_on,local_start_time,duration_minutes,capacity,booking_cutoff_minutes,busy_buffer_before_minutes,busy_buffer_after_minutes,recurrence)
     VALUES ($1,$2,$3,'Asia/Tokyo','2000-01-01','10:00',90,6,60,0,0,'{"kind":"DAILY"}') ON CONFLICT DO NOTHING`,
    [providerId, ruleId, input.productId],
  );
  const localDate = new Date(Date.UTC(2027, 0, sequence)).toISOString().slice(0, 10);
  const occurrenceId = `${ruleId}@${localDate}`;
  const start = new Date(`${localDate}T01:00:00Z`);
  const end = new Date(start.getTime() + 90 * 60_000);
  await pool.query(
    `INSERT INTO schedule_occurrences
       (provider_id,occurrence_id,product_id,rule_id,source_local_date,local_date,local_start_time,time_zone,start_at,end_at,
        duration_minutes,capacity,booking_cutoff_minutes,busy_buffer_before_minutes,busy_buffer_after_minutes,status,rescheduled,schedule_rule_version)
     VALUES ($1,$2,$3,$4,$5::date,$5::date,'10:00','Asia/Tokyo',$6,$7,90,6,60,0,0,'OPEN',false,1)`,
    [providerId, occurrenceId, input.productId, ruleId, localDate, start, end],
  );
  const confirmed = (input.status ?? "CONFIRMED") === "CONFIRMED";
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO bookings
       (public_booking_id,provider_id,product_id,occurrence_id,status,seats,idempotency_key,hold_expires_at,occurrence_snapshot,pricing_snapshot,seller_snapshot,created_at,confirmed_at,cancelled_at)
     VALUES ($1::uuid,$2,$3,$4,$5,1,$6,$7::timestamptz + interval '15 minutes','{}','{}','{}',$7::timestamptz,$8::timestamptz,$9::timestamptz)
     RETURNING id::text AS id`,
    [randomUUID(), providerId, input.productId, occurrenceId, confirmed ? "CONFIRMED" : "CANCELLED", `sample-${sequence}`, input.createdAtUtc,
      confirmed ? input.createdAtUtc : null, confirmed ? null : input.createdAtUtc],
  );
  if (input.channel === null) return;
  await pool.query(
    `INSERT INTO booking_guests (provider_id,booking_id,guest_name,guest_email,guest_email_key,guest_language,answers,adult_count,child_count,
       terms_consent_version,client_request_key,request_fingerprint,utm,sales_channel)
     VALUES ($1,$2::bigint,'Synthetic Guest','guest@example.test','guest@example.test','EN','[]',1,0,'v1',$3,$4,$5::jsonb,$6)`,
    [providerId, inserted.rows[0]?.id, `request-key-${sequence}`, "a".repeat(64), input.utm === undefined ? "{}" : input.utm === null ? null : JSON.stringify(input.utm), input.channel ?? "SITE"],
  );
}

describe("host analytics (#946)", { skip }, () => {
  it("reads only this host's rollup rows and confirmed bookings, in this period and the one before, for the OWNER and members", async () => withDb(async (pool) => {
    const { owner, productId } = await publicPage(pool, "analytics-walk");
    await product(pool, PROVIDER, "draft-walk");
    await product(pool, OTHER, "other-walk");
    await pool.query(
      `INSERT INTO provider_memberships (provider_id,member_identity_id,role,active)
       VALUES ($1,'cohost-a','COHOST',true),($1,'former-a','OWNER',false),($2,'owner-b','OWNER',true)`,
      [PROVIDER, OTHER],
    );
    await daily(pool, [
      // 期間の中：すべての流入（まとめの行）と、流入ごと
      { day: "2026-11-02", productId, event: "view", visitors: 40 },
      { day: "2026-12-01", productId, event: "view", visitors: 60 },
      { day: "2026-11-02", productId, source: "search", event: "view", visitors: 30 },
      { day: "2026-12-01", productId, source: "share_link", shareLink: "abcdef1234", event: "view", visitors: 25 },
      { day: "2026-11-10", productId, event: "dates_open", visitors: 33 },
      { day: "2026-11-10", productId, event: "date_pick", visitors: 9 },
      { day: "2026-11-10", productId, event: "checkout_start", visitors: 4 },
      // 前の期間：まとめの行だけ読む（流入ごとは読まない）
      { day: "2026-10-03", productId, event: "view", visitors: 70 },
      { day: "2026-11-01", productId, source: "search", event: "view", visitors: 50 },
      // 読まない：期間の外・言語の行・区切りの行・ほかのできごと・ほかのホスト
      { day: "2026-10-02", productId, event: "view", visitors: 999 },
      { day: "2026-12-02", productId, event: "view", visitors: 999 },
      { day: "2026-11-02", productId, locale: "en", event: "view", visitors: 999 },
      { day: "2026-11-02", productId, event: "date_pick", detail: "2026-12-12:open", visitors: 999 },
      { day: "2026-11-02", productId, event: "dwell", detail: "10", visitors: 999 },
      { day: "2026-11-02", providerId: OTHER, productId: "other-walk", event: "view", visitors: 999 },
    ]);
    // 日本時間の日の境目：11月2日 0:30 は期間の中、11月1日 23:30 は前の期間
    await booking(pool, { productId, createdAtUtc: "2026-11-01T15:30:00Z", utm: { utmSource: "share", utmMedium: "share_link", utmContent: "abcdef1234" } });
    await booking(pool, { productId, createdAtUtc: "2026-11-01T14:30:00Z" });
    await booking(pool, { productId, createdAtUtc: "2026-11-20T03:00:00Z", channel: "EMBED" });
    await booking(pool, { productId, createdAtUtc: "2026-11-21T03:00:00Z", channel: null });
    // 読まない：取り消した予約・期間の外・ほかのホスト
    await booking(pool, { productId, createdAtUtc: "2026-11-22T03:00:00Z", status: "CANCELLED" });
    await booking(pool, { productId, createdAtUtc: "2026-12-01T15:00:00Z" });
    await booking(pool, { providerId: OTHER, productId: "other-walk", createdAtUtc: "2026-11-22T03:00:00Z" });
    await pool.query("INSERT INTO traveler_share_links (id,provider_id,product_id,placement,locale) VALUES ('abcdef1234',$1,$2,'Instagram',  'en'),('otherlink1',$3,'other-walk','Other','ja')", [PROVIDER, productId, OTHER]);

    const analytics = new HostAnalyticsRepository(pool);
    const data = await analytics.read(owner, PERIOD);
    assert.equal(data.countingSince, "2026-10-02");
    assert.deepEqual(data.products.map((entry) => [entry.id, entry.slug]).sort(), [["draft-walk", null], [productId, "analytics-walk"]].sort());
    const metrics = data.metrics.map((row) => `${row.period}/${row.source}/${row.shareLink}/${row.event}=${row.visitors}`).sort();
    assert.deepEqual(metrics, [
      "current/all//checkout_start=4",
      "current/all//date_pick=9",
      "current/all//dates_open=33",
      "current/all//view=100",
      "current/search//view=30",
      "current/share_link/abcdef1234/view=25",
      "previous/all//view=70",
    ]);
    assert.ok(data.metrics.every((row) => row.productId === productId));
    const bookings = data.bookings.map((row) => `${row.period}/${row.salesChannel}/${JSON.stringify(row.utm)}/${row.counted}=${row.bookings}`).sort();
    assert.deepEqual(bookings, [
      'current/EMBED/{}/true=1',
      'current/SITE/{"utmSource":"share","utmMedium":"share_link","utmContent":"abcdef1234"}/true=1',
      "current/null/null/true=1",
      "previous/SITE/{}/true=1",
    ]);
    assert.deepEqual(data.shareLinks.map((link) => [link.id, link.productId, link.placement, link.locale]), [["abcdef1234", productId, "Instagram", "en"]]);
    // 区切り（#947）：今の期間の、まとめの行（言語・流入・印が「すべて」）の区切りだけ。言語は閲覧の言語ごとの行だけ
    // （上の「読まない」の date_pick・dwell の区切りの行は、ここでは読む）
    await daily(pool, [
      { day: "2026-11-05", productId, event: "section", detail: "price", visitors: 12 },
      { day: "2026-11-06", productId, event: "section", detail: "price", visitors: 3 },
      { day: "2026-11-05", productId, event: "date_pick", detail: "2026-12-12:none", visitors: 4 },
      // 一覧で探された日（#965、migration 0118）も区切りとして読む
      { day: "2026-11-05", productId, event: "date_search", detail: "2026-12-12:none", visitors: 6 },
      // カードの表示は回数も読む（90人が 300 回見た）
      { day: "2026-11-05", productId, event: "impression", detail: "list", visitors: 90, events: 300 },
      { day: "2026-11-05", productId, locale: "en", event: "view", visitors: 31 },
      { day: "2026-11-06", productId, locale: "ja", event: "view", visitors: 9 },
      // 読まない：前の期間・流入ごとの区切り・言語ごとの区切り・ほかのホスト・閲覧でない言語の行
      { day: "2026-10-20", productId, event: "section", detail: "price", visitors: 999 },
      { day: "2026-11-05", productId, source: "search", event: "section", detail: "price", visitors: 999 },
      { day: "2026-11-05", productId, locale: "en", event: "section", detail: "price", visitors: 999 },
      { day: "2026-11-05", providerId: OTHER, productId: "other-walk", event: "section", detail: "price", visitors: 999 },
      { day: "2026-11-05", productId, locale: "en", event: "dates_open", visitors: 999 },
    ]);
    const detailed = await analytics.read(owner, PERIOD);
    assert.deepEqual(detailed.details.map((row) => `${row.productId === productId}/${row.event}/${row.detail}=${row.visitors}/${row.events}`).sort(), [
      "true/date_pick/2026-12-12:none=4/4", "true/date_pick/2026-12-12:open=999/999", "true/date_search/2026-12-12:none=6/6", "true/dwell/10=999/999", "true/impression/list=90/300", "true/section/price=15/15",
    ]);
    assert.deepEqual(detailed.locales.map((row) => `${row.locale}=${row.visitors}`).sort(), ["en=1030", "ja=9"]); // 上の「言語の行」999 も、言語ごとの閲覧としては読む
    assert.deepEqual((await analytics.read(owner, { ...PERIOD, productId: "draft-walk" })).details, []);

    // メンバーも読める。ほかのホストの人・やめた人・体験の担当者（operator）は読めない
    assert.equal((await analytics.read({ providerId: PROVIDER, actorId: "cohost-a" }, PERIOD)).metrics.length, data.metrics.length);
    for (const actor of [
      { providerId: PROVIDER, actorId: "owner-b" },
      { providerId: PROVIDER, actorId: "former-a" },
      { providerId: PROVIDER, actorId: owner.actorId, calendarScope: "OPERATOR" as const },
    ]) await assert.rejects(analytics.read(actor, PERIOD), StoreAccessDeniedError);
    await assert.rejects(analytics.read(owner, { ...PERIOD, from: "2026-12-02" }), StoreValidationError);

    // 体験を選べば、その体験の数だけ。ほかのホストの体験・知らない体験は、すべての体験として読む（ほかのホストの数は読まない）
    await daily(pool, [{ day: "2026-11-02", productId: "draft-walk", event: "view", visitors: 7 }]);
    const one = await analytics.read(owner, { ...PERIOD, productId: "draft-walk" });
    assert.deepEqual(one.metrics.map((row) => `${row.productId}/${row.event}=${row.visitors}`), ["draft-walk/view=7"]);
    assert.deepEqual(one.bookings, []);
    assert.equal(one.products.length, 2);
    for (const requested of ["other-walk", "no-such-walk"]) {
      const all = await analytics.read(owner, { ...PERIOD, productId: requested });
      assert.deepEqual(new Set(all.metrics.map((row) => row.productId)), new Set(["draft-walk", productId]));
      assert.equal(all.bookings.length, data.bookings.length);
    }
  }));

  it("counts bookings before counting started as not counted, and starts counting at the oldest raw or daily day", async () => withDb(async (pool) => {
    const { owner, productId } = await publicPage(pool, "analytics-start");
    const analytics = new HostAnalyticsRepository(pool);
    assert.equal((await analytics.read(owner, PERIOD)).countingSince, null);
    await booking(pool, { productId, createdAtUtc: "2026-11-15T03:00:00Z" });
    assert.deepEqual((await analytics.read(owner, PERIOD)).bookings.map((row) => row.counted), [false]);
    await pool.query(
      `INSERT INTO traveler_metric_events (day,provider_id,product_id,locale,source,share_link,event,detail,guests,visitor)
       VALUES ('2026-11-20',$1,$2,'en','direct','','view','',NULL,$3)`,
      [PROVIDER, productId, "b".repeat(16)],
    );
    const started = await analytics.read(owner, PERIOD);
    assert.equal(started.countingSince, "2026-11-20");
    assert.deepEqual(started.bookings.map((row) => row.counted), [false]);
    await booking(pool, { productId, createdAtUtc: "2026-11-19T15:00:00Z" });
    assert.deepEqual((await analytics.read(owner, PERIOD)).bookings.map((row) => row.counted).sort(), [false, true]);
  }));

  it("lets only the OWNER make and delete share links, to this host's public experience pages", async () => withDb(async (pool) => {
    const { owner, productId } = await publicPage(pool, "analytics-links");
    await product(pool, PROVIDER, "draft-walk");
    await product(pool, OTHER, "other-walk");
    await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ($1,'cohost-a','COHOST',true)", [PROVIDER]);
    const analytics = new HostAnalyticsRepository(pool);
    const cohost = { providerId: PROVIDER, actorId: "cohost-a" };

    // 改行・向きを変える文字は空白に。ZWJ でつないだ絵文字と異体字セレクターは割らない
    const emoji = await analytics.createShareLink(owner, { productId, placement: "家族\u{1F468}\u200D\u{1F469}\u200D\u{1F467}と\u2764\uFE0F\u202Eテスト", locale: "en" });
    assert.ok(emoji.status === "created");
    assert.equal(emoji.link.placement, "家族\u{1F468}\u200D\u{1F469}\u200D\u{1F467}と\u2764\uFE0F テスト");
    assert.equal(await analytics.deleteShareLink(owner, emoji.link.id), true);

    const created = await analytics.createShareLink(owner, { productId, placement: "  店頭の\nチラシ  ", locale: "ja" });
    assert.equal(created.status, "created");
    assert.ok(created.status === "created");
    assert.match(created.link.id, /^[a-z0-9]{10}$/);
    assert.deepEqual({ ...created.link, id: "x", createdAt: "x" }, { id: "x", productId, placement: "店頭の チラシ", locale: "ja", createdAt: "x" });
    assert.deepEqual((await analytics.read(cohost, PERIOD)).shareLinks.map((link) => link.id), [created.link.id]);

    assert.deepEqual(await analytics.createShareLink(owner, { productId: "draft-walk", placement: "Draft", locale: "en" }), { status: "not_public" });
    assert.deepEqual(await analytics.createShareLink(owner, { productId: "other-walk", placement: "Other", locale: "en" }), { status: "not_public" });
    await assert.rejects(analytics.createShareLink(cohost, { productId, placement: "Cohost", locale: "en" }), StoreAccessDeniedError);
    await assert.rejects(analytics.createShareLink(owner, { productId, placement: "   ", locale: "en" }), StoreValidationError);
    await assert.rejects(analytics.createShareLink(owner, { productId, placement: "x".repeat(61), locale: "en" }), StoreValidationError);

    await assert.rejects(analytics.deleteShareLink(cohost, created.link.id), StoreAccessDeniedError);
    assert.equal(await analytics.deleteShareLink({ providerId: OTHER, actorId: owner.actorId }, created.link.id).catch(() => "denied"), "denied");
    // ほかのホストの OWNER は、自分のホストとしては通るが、こちらのリンクは消せない（provider_id で絞る）
    await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ($1,'owner-b','OWNER',true)", [OTHER]);
    assert.equal(await analytics.deleteShareLink({ providerId: OTHER, actorId: "owner-b" }, created.link.id), false);
    assert.deepEqual((await analytics.read(owner, PERIOD)).shareLinks.map((link) => link.id), [created.link.id]);
    assert.equal(await analytics.deleteShareLink(owner, created.link.id), true);
    assert.equal(await analytics.deleteShareLink(owner, created.link.id), false);
    assert.equal(await analytics.deleteShareLink(owner, "NOT-AN-ID"), false);

    const values = Array.from({ length: HOST_SHARE_LINK_LIMIT }, (_, index) => `('limit${String(index).padStart(5, "0")}','${PROVIDER}','${productId}','Limit ${index}','en')`);
    await pool.query(`INSERT INTO traveler_share_links (id,provider_id,product_id,placement,locale) VALUES ${values.join(",")}`);
    assert.deepEqual(await analytics.createShareLink(owner, { productId, placement: "One more", locale: "en" }), { status: "limit" });
  }));
});
