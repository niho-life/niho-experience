import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { addLocalDays, addMinutes, occurrenceIdFor, tokyoLocalToUtc, type ScheduleRule } from "@niho-experience/experience-domain";
import type { Pool } from "pg";
import {
  GuestCheckoutError,
  StoreAccessDeniedError,
  StoreConflictError,
  StoreNotFoundError,
  StoreValidationError,
} from "../src/errors.ts";
import {
  GUEST_BOOKING_LIMITS,
  EXPERIENCE_SUPPORT_CONSENT_VERSION,
  GuestBookingRepository,
  type BookingQuestion,
  type GuestBookingStart,
  type ProductSaleTermsInput,
  type PublicOccurrence,
  type StartGuestBookingInput,
} from "../src/guest-bookings.ts";
import { BookingCancellations } from "../src/booking-cancellations.ts";
import { GuestBookingMessages } from "../src/booking-messages.ts";
import { ExperienceStore } from "../src/repository.ts";
import { ExperienceSupportRepository } from "../src/support-settlement.ts";
import { consentSupportOffForTest } from "./helpers/experience-publication-fixtures.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";

const databaseUrl = process.env.TEST_DATABASE_URL;
const ownerA = { providerId: "provider-a", actorId: "owner-a" } as const;
const editorA = { providerId: "provider-a", actorId: "editor-a" } as const;
const cohostA = { providerId: "provider-a", actorId: "cohost-a", calendarRoleCeiling: "EDITOR" as const } as const;
const viewerA = { providerId: "provider-a", actorId: "viewer-a" } as const;
const ownerB = { providerId: "provider-b", actorId: "owner-b" } as const;
const CONSENT = "sample-terms-2026-10";
const CONDITIONS = "c0".repeat(32);

const QUESTIONS: BookingQuestion[] = [
  { id: "diet", prompt: "Food needs", description: null, inputType: "SINGLE_SELECT", required: true, options: [{ id: "veg", label: "Vegetarian" }, { id: "none", label: "No restrictions" }] },
  { id: "interests", prompt: "What interests you?", description: "Pick any", inputType: "MULTI_SELECT", required: false, options: [{ id: "tea", label: "Tea" }, { id: "garden", label: "Garden" }, { id: "history", label: "History" }] },
  { id: "arrival", prompt: "Arrival station", description: null, inputType: "SHORT_TEXT", required: false, options: [] },
  { id: "story", prompt: "Anything else?", description: null, inputType: "LONG_TEXT", required: false, options: [] },
];

const TEA_TERMS: ProductSaleTermsInput = {
  childPricing: { priceYen: 2000, minAge: 6, maxAge: 12, adultRequired: true },
  minimumParticipants: 1,
  maxPartySize: 6,
  cancellationPolicy: "FREE_UNTIL_24H",
  bookingQuestions: QUESTIONS,
  conditionsVersion: CONDITIONS,
};
const PLAIN_TERMS: ProductSaleTermsInput = {
  childPricing: null, minimumParticipants: 1, maxPartySize: 4, cancellationPolicy: "NONE", bookingQuestions: [], conditionsVersion: null,
};
const KIDS_TERMS: ProductSaleTermsInput = {
  ...PLAIN_TERMS, childPricing: { priceYen: 1500, minAge: 4, maxAge: 12, adultRequired: false }, cancellationPolicy: "FREE_UNTIL_48H",
};

/** The computation NIHO and packages/api-client/test/contract.test.ts use. */
function nihoFingerprint(questions: readonly BookingQuestion[]): string {
  const canonical = questions.map((question) => ({
    id: question.id, prompt: question.prompt, description: question.description, inputType: question.inputType, required: question.required,
    options: question.options.map((option) => ({ id: option.id, label: option.label })),
  }));
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

function day(offset: number): string {
  return addLocalDays(new Date(Date.now() + 9 * 60 * 60 * 1_000).toISOString().slice(0, 10), offset);
}

function rule(id: string, overrides: Partial<ScheduleRule> = {}): ScheduleRule {
  return {
    id, timeZone: "Asia/Tokyo", startsOn: day(1), localStartTime: "10:00", durationMinutes: 90, capacity: 6,
    bookingCutoffMinutes: 60, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, recurrence: { kind: "DAILY" }, ...overrides,
  };
}

/** One adult for the tea ceremony on day 2, with the required answer and both consents. */
function request(overrides: Partial<StartGuestBookingInput> = {}): StartGuestBookingInput {
  return {
    slug: "sample-tea", offerId: "sample-am", occurrenceDate: day(2), adultCount: 1, childCount: 0, expectedTotalYen: 4000,
    bookingQuestionsFingerprint: nihoFingerprint(QUESTIONS), answers: [{ questionId: "diet", optionIds: ["veg"] }],
    termsConsentVersion: CONSENT, currentConsentVersion: CONSENT, conditionsConsentVersion: CONDITIONS,
    guestName: "Sample Guest", guestEmail: "guest@example.com", guestLanguage: "EN", clientRequestKey: randomUUID(), ...overrides,
  };
}

/** The walk: no child price, no questions, no conditions. */
function walkRequest(overrides: Partial<StartGuestBookingInput> = {}): StartGuestBookingInput {
  return request({
    slug: "sample-walk", offerId: "sample-walk-am", expectedTotalYen: 3000, bookingQuestionsFingerprint: nihoFingerprint([]),
    answers: [], conditionsConsentVersion: null, ...overrides,
  });
}

/** The children's craft: children may come without an adult. */
function kidsRequest(overrides: Partial<StartGuestBookingInput> = {}): StartGuestBookingInput {
  return walkRequest({ slug: "sample-kids", offerId: "sample-kids-am", expectedTotalYen: 2500, ...overrides });
}

interface Context {
  readonly pool: Pool;
  readonly store: ExperienceStore;
  readonly guests: GuestBookingRepository;
  readonly addRule: (productId: string, value: ScheduleRule) => Promise<void>;
}

const TEST_PUBLICATION_CONSENT = "guest-booking-fixture-v1";

/** Seed the immutable public copy used by these booking-domain fixtures. Seller publication blockers are covered separately. */
async function refreshTestPublication(pool: Pool, providerId: string, productId: string): Promise<void> {
  const result = await pool.query<Record<string, unknown>>(
    `SELECT p.*,t.child_price_amount,t.child_min_age,t.child_max_age,t.child_adult_required,
            t.minimum_participants,t.minimum_chargeable_participants,t.max_party_size,t.cancellation_policy,
            t.cancellation_window_minutes_before_start,t.cancellation_refund_basis_points,t.minimum_attendance,
            t.booking_questions,t.booking_questions_fingerprint,t.conditions_version,t.version AS terms_version,
            t.offer_prices_configured
       FROM experience_products p
       JOIN experience_product_sale_terms t ON t.provider_id=p.provider_id AND t.product_id=p.id
      WHERE p.provider_id=$1 AND p.id=$2`,
    [providerId, productId],
  );
  const row = result.rows[0];
  if (!row || row.status !== "PUBLISHED") return;
  const offerPrices = row.offer_prices_configured === true
    ? (await pool.query<{ rule_id: string; adult_price_amount: string | number }>(
      "SELECT rule_id,adult_price_amount FROM experience_offer_prices WHERE provider_id=$1 AND product_id=$2 ORDER BY rule_id",
      [providerId, productId],
    )).rows.map((price) => ({ offerId: price.rule_id, adultPriceYen: Number(price.adult_price_amount) }))
    : null;
  const childPricing = row.child_price_amount === null ? null : {
    priceYen: Number(row.child_price_amount), minAge: Number(row.child_min_age),
    maxAge: Number(row.child_max_age), adultRequired: row.child_adult_required === true,
  };
  const saleTermsSnapshot = {
    offerPrices, childPricing,
    minimumParticipants: Number(row.minimum_participants),
    minimumChargeableParticipants: Number(row.minimum_chargeable_participants),
    maxPartySize: Number(row.max_party_size), cancellationPolicy: String(row.cancellation_policy),
    cancellationWindowMinutesBeforeStart: row.cancellation_window_minutes_before_start === null ? null : Number(row.cancellation_window_minutes_before_start),
    cancellationRefundBasisPoints: Number(row.cancellation_refund_basis_points),
    minimumAttendance: row.minimum_attendance === null ? null : Number(row.minimum_attendance),
    bookingQuestions: row.booking_questions, bookingQuestionsFingerprint: String(row.booking_questions_fingerprint),
    conditionsVersion: row.conditions_version === null ? null : String(row.conditions_version),
  };
  const publication = await pool.query<{ id: string | number }>(
    `INSERT INTO experience_product_publications
       (provider_id,product_id,draft_version,sale_terms_version,slug,public_title,content,currency,unit_amount,
        cancellation_terms_ref,seller_niho_account_ref,stripe_connect_account_ref,seller_display_name,
        consent_version,published_by_actor_id,sale_terms_snapshot)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb)
     ON CONFLICT (provider_id,product_id,draft_version,sale_terms_version,consent_version) DO NOTHING
     RETURNING id`,
    [providerId, productId, row.version, row.terms_version, row.slug, row.public_title, JSON.stringify(row.content),
      row.currency, row.unit_amount, row.cancellation_terms_ref, row.seller_niho_account_ref,
      row.stripe_connect_account_ref, row.seller_display_name, TEST_PUBLICATION_CONSENT,
      providerId === "provider-b" ? "owner-b" : "owner-a", JSON.stringify(saleTermsSnapshot)],
  );
  const publicationId = publication.rows[0]?.id ?? (await pool.query<{ id: string | number }>(
    `SELECT id FROM experience_product_publications
      WHERE provider_id=$1 AND product_id=$2 AND draft_version=$3 AND sale_terms_version=$4 AND consent_version=$5`,
    [providerId, productId, row.version, row.terms_version, TEST_PUBLICATION_CONSENT],
  )).rows[0]?.id;
  assert.ok(publicationId, "test publication was stored");
  await pool.query(
    `INSERT INTO experience_product_publication_states
       (provider_id,product_id,current_publication_id,booking_publication_id,first_published_at)
     SELECT $1,$2,$3,$3,published_at FROM experience_product_publications WHERE id=$3
     ON CONFLICT (provider_id,product_id) DO UPDATE
       SET current_publication_id=EXCLUDED.current_publication_id,booking_publication_id=EXCLUDED.booking_publication_id,
           first_published_at=COALESCE(experience_product_publication_states.first_published_at,EXCLUDED.first_published_at),
           version=experience_product_publication_states.version+1,updated_at=clock_timestamp()
     WHERE experience_product_publication_states.self_stopped_at IS NULL
       AND experience_product_publication_states.operations_suspended_at IS NULL
       AND experience_product_publication_states.owner_resume_required=false`,
    [providerId, productId, publicationId],
  );
}

/**
 * A fresh schema with every migration, synthetic providers (support off), members, products and sale
 * terms (no schedule rules).
 */
async function withSchema(run: (context: Context) => Promise<void>): Promise<void> {
  const db = await createIsolatedDatabase(databaseUrl, "guest_bookings", { max: 4 });
  const pool = db.pool;
  try {
    await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-a'),('provider-b')");
    await pool.query(
      `INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES
         ('provider-a','owner-a','OWNER',true),('provider-a','cohost-a','COHOST',true),('provider-a','editor-a','EDITOR',true),
         ('provider-a','viewer-a','VIEWER',true),('provider-b','owner-b','OWNER',true)`,
    );
    const product = (provider: string, id: string, slug: string, status: string, title: string, currency: string, amount: number) =>
      `('${provider}','${id}','${slug}','${status}','${title}','{}','${currency}',${amount},'terms-v1','seller-${provider}','acct_Sample${provider === "provider-a" ? "A" : "B"}0001','Sample Seller ${provider === "provider-a" ? "A" : "B"}')`;
    await pool.query(
      `INSERT INTO experience_products
         (provider_id,id,slug,status,public_title,content,currency,unit_amount,cancellation_terms_ref,seller_niho_account_ref,stripe_connect_account_ref,seller_display_name)
       VALUES ${[
         product("provider-a", "tea", "sample-tea", "PUBLISHED", "Synthetic tea ceremony", "JPY", 4000),
         product("provider-a", "walk", "sample-walk", "PUBLISHED", "Synthetic walk", "JPY", 3000),
         product("provider-a", "kids", "sample-kids", "PUBLISHED", "Synthetic craft for children", "JPY", 2500),
         product("provider-a", "draft", "sample-draft", "DRAFT", "Synthetic draft", "JPY", 4000),
         product("provider-a", "archived", "sample-archived", "ARCHIVED", "Synthetic archived", "JPY", 4000),
         product("provider-a", "noterms", "sample-noterms", "PUBLISHED", "Synthetic without terms", "JPY", 4000),
         product("provider-a", "usd", "sample-usd", "PUBLISHED", "Synthetic in dollars", "USD", 4000),
         product("provider-a", "cheap", "sample-cheap", "PUBLISHED", "Synthetic below the minimum charge", "JPY", 30),
         product("provider-a", "dup", "sample-dup", "PUBLISHED", "Synthetic dup A", "JPY", 4000),
         product("provider-b", "dup", "sample-dup", "PUBLISHED", "Synthetic dup B", "JPY", 4000),
       ].join(",")}`,
    );
    const store = new ExperienceStore(pool);
    const guests = new GuestBookingRepository(pool);
    const setSaleTerms = guests.setSaleTerms.bind(guests);
    Object.defineProperty(guests, "setSaleTerms", {
      configurable: true,
      value: async (...args: Parameters<GuestBookingRepository["setSaleTerms"]>) => {
        const saved = await setSaleTerms(...args);
        await refreshTestPublication(pool, args[0].providerId, args[1]);
        return saved;
      },
    });
    await consentSupportOffForTest(guests, ownerA);
    await consentSupportOffForTest(guests, ownerB);
    await guests.setSaleTerms(ownerA, "tea", TEA_TERMS);
    await guests.setSaleTerms(ownerA, "walk", PLAIN_TERMS);
    await guests.setSaleTerms(ownerA, "kids", KIDS_TERMS);
    for (const id of ["draft", "archived", "usd", "dup"]) await guests.setSaleTerms(ownerA, id, PLAIN_TERMS);
    await guests.setSaleTerms(ownerB, "dup", PLAIN_TERMS);
    const addRule = async (productId: string, value: ScheduleRule) => {
      const actor = productId === "dup-b" ? ownerB : ownerA;
      await store.saveScheduleRule(actor, productId === "dup-b" ? "dup" : productId, value, null, randomUUID());
    };
    await run({ pool, store, guests, addRule });
  } finally {
    await db.dispose();
  }
}

async function refused(
  attempt: Promise<unknown>,
  code: string,
  details: Partial<Record<"field" | "questionId" | "seatsLeft" | "currentTotalYen" | "occurrenceReason", unknown>> = {},
): Promise<GuestCheckoutError> {
  const error = await attempt.then(() => null, (caught: unknown) => caught);
  assert.ok(error instanceof GuestCheckoutError, `expected ${code}, got ${String(error)}`);
  assert.equal(error.code, code, `${error.code} (${String(error.field)}) instead of ${code}`);
  for (const [key, value] of Object.entries(details)) assert.equal(error[key as keyof GuestCheckoutError], value, `${code}.${key}`);
  return error;
}

function occurrence(occurrences: readonly PublicOccurrence[], offerId: string, date: string): PublicOccurrence | undefined {
  return occurrences.find((candidate) => candidate.offerId === offerId && candidate.date === date);
}

function state(value: PublicOccurrence | undefined): Pick<PublicOccurrence, "bookable" | "seatsLeft" | "reason"> | undefined {
  return value === undefined ? undefined : { bookable: value.bookable, seatsLeft: value.seatsLeft, reason: value.reason };
}

async function payFor(store: ExperienceStore, start: GuestBookingStart, amount: number, event: string) {
  return store.confirmBookingPayment({ providerId: start.booking.providerId }, {
    publicBookingId: start.publicBookingId, connectedAccountId: start.stripeConnectAccountRef, stripePaymentRef: `pi_sample_${event}`,
    stripeEventId: `evt_sample_${event}`, stripeEventType: "checkout.session.completed", eventOccurredAtUtc: new Date().toISOString(),
    amount, currency: "JPY",
  });
}

/** A Stripe Checkout Session that ended unpaid, as the webhook passes it on (#285 slice 4). */
async function endSession(
  guests: GuestBookingRepository,
  start: GuestBookingStart,
  session: string,
  event: string,
  overrides: Partial<Parameters<GuestBookingRepository["releaseGuestHold"]>[0]> = {},
) {
  return guests.releaseGuestHold({
    publicBookingId: start.publicBookingId, checkoutSessionRef: session, connectedAccountId: start.stripeConnectAccountRef,
    stripeEventId: `evt_sample_${event}`, stripeEventType: "checkout.session.expired", eventOccurredAtUtc: new Date().toISOString(),
    ...overrides,
  });
}

async function statusOf(pool: Pool, start: GuestBookingStart): Promise<string> {
  return String((await pool.query("SELECT status FROM bookings WHERE public_booking_id=$1", [start.publicBookingId])).rows[0].status);
}

/** Moves holds' expiry into the past, as if their 35 minutes were over. */
async function lapse(pool: Pool, starts: readonly GuestBookingStart[]): Promise<void> {
  await pool.query("ALTER TABLE bookings DISABLE TRIGGER bookings_protect_snapshots");
  await pool.query(
    `UPDATE bookings SET created_at=clock_timestamp()-interval '40 minutes', hold_expires_at=clock_timestamp()-interval '5 minutes'
      WHERE public_booking_id = ANY($1::uuid[])`,
    [starts.map((start) => start.publicBookingId)],
  );
  await pool.query("ALTER TABLE bookings ENABLE TRIGGER bookings_protect_snapshots");
}

describe("PostgreSQL guest bookings (#285)", { skip: databaseUrl === undefined }, () => {
  it("keeps duplicate slots from opening together and fails closed if legacy state bypasses the guard", async () => {
    await withSchema(async ({ pool, store, guests }) => {
      const firstRule = rule("sample-duplicate-first", {
        startsOn: day(2), endsOn: day(2), localStartTime: "18:00", durationMinutes: 120,
      });
      const secondRule = rule("sample-duplicate-second", {
        startsOn: day(2), endsOn: day(2), localStartTime: "18:00", durationMinutes: 120,
      });
      await store.saveScheduleRule(ownerA, "tea", firstRule, null, randomUUID());

      await assert.rejects(
        () => store.saveScheduleRule(ownerA, "tea", secondRule, null, randomUUID()),
        StoreConflictError,
      );

      const firstOccurrenceId = occurrenceIdFor(firstRule.id, day(2));
      await store.setOccurrenceSalesState(ownerA, "tea", firstRule.id, {
        occurrenceId: firstOccurrenceId, desiredState: "CLOSED",
      }, null, randomUUID());
      const savedSecond = await store.saveScheduleRule(ownerA, "tea", secondRule, null, randomUUID());
      assert.equal(savedSecond.aggregateId, secondRule.id);
      const secondOccurrenceId = occurrenceIdFor(secondRule.id, day(2));
      await store.setOccurrenceSalesState(ownerA, "tea", secondRule.id, {
        occurrenceId: secondOccurrenceId, desiredState: "CLOSED",
      }, null, randomUUID());

      const attempts = await Promise.allSettled([
        store.setOccurrenceSalesState(ownerA, "tea", firstRule.id, {
          occurrenceId: firstOccurrenceId, desiredState: "OPEN",
        }, 1, randomUUID()),
        store.setOccurrenceSalesState(ownerA, "tea", secondRule.id, {
          occurrenceId: secondOccurrenceId, desiredState: "OPEN",
        }, 1, randomUUID()),
      ]);
      assert.equal(attempts.filter((item) => item.status === "fulfilled").length, 1);
      assert.equal(attempts.filter((item) => item.status === "rejected" && item.reason instanceof StoreConflictError).length, 1);

      const partiallyOpen = await guests.listPublicAvailability("sample-tea", { fromDate: day(2), windowDays: 1 });
      assert.ok(partiallyOpen);
      assert.equal(partiallyOpen.occurrences.filter((item) => item.date === day(2) && item.bookable).length, 1);

      // Simulate pre-existing inconsistent data that bypassed typed store writes.
      await pool.query(
        `UPDATE schedule_occurrence_sales_states SET desired_state='OPEN',version=version+1
          WHERE provider_id='provider-a' AND rule_id=$1 AND occurrence_id=$2`,
        [firstRule.id, firstOccurrenceId],
      );
      await pool.query(
        `UPDATE schedule_occurrence_sales_states SET desired_state='OPEN',version=version+1
          WHERE provider_id='provider-a' AND rule_id=$1 AND occurrence_id=$2`,
        [secondRule.id, secondOccurrenceId],
      );

      const failClosed = await guests.listPublicAvailability("sample-tea", { fromDate: day(2), windowDays: 1, offerId: firstRule.id });
      assert.deepEqual(failClosed?.occurrences.map((item) => ({ bookable: item.bookable, seatsLeft: item.seatsLeft, reason: item.reason })), [
        { bookable: false, seatsLeft: 0, reason: "UNAVAILABLE" },
      ]);
      await refused(guests.startGuestBooking(request({ offerId: firstRule.id, occurrenceDate: day(2) })),
        "OCCURRENCE_INVALID", { occurrenceReason: "UNAVAILABLE" });
      await refused(guests.startGuestBooking(request({ offerId: secondRule.id, occurrenceDate: day(2) })),
        "OCCURRENCE_INVALID", { occurrenceReason: "UNAVAILABLE" });
    });
  });

  it("sells only what exactly one published JPY product with sale terms offers, and maps rules to offers", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      await addRule("tea", rule("sample-am"));
      await addRule("tea", rule("sample-pm", { localStartTime: "14:30", durationMinutes: 120, capacity: 4, recurrence: { kind: "SELECTED_WEEKDAYS", weekdays: ["FRIDAY", "MONDAY"] } }));
      await addRule("tea", rule("sample-old", { startsOn: day(-20), endsOn: day(-1) }));
      await addRule("tea", rule("sample.dotted", { localStartTime: "12:00" }));
      for (const id of ["draft", "archived", "noterms", "usd", "cheap", "dup"]) await addRule(id, rule(`sample-${id}-am`));
      await addRule("dup-b", rule("sample-dup-b-am"));

      for (const slug of ["sample-draft", "sample-archived", "sample-dup", "sample-noterms", "sample-usd", "sample-cheap", "sample-missing", ""]) {
        assert.equal(await guests.publicBookingTerms(slug), null, slug);
        assert.equal(await guests.listPublicAvailability(slug), null, slug);
        await assert.rejects(() => guests.startGuestBooking(request({ slug, offerId: `${slug}-am` })), StoreNotFoundError, slug);
      }

      const terms = await guests.publicBookingTerms("sample-tea");
      assert.ok(terms);
      assert.deepEqual(
        { providerId: terms.providerId, productId: terms.productId, title: terms.title, currency: terms.currency, seller: terms.sellerDisplayName, conditions: terms.conditionsVersion },
        { providerId: "provider-a", productId: "tea", title: "Synthetic tea ceremony", currency: "JPY", seller: "Sample Seller A", conditions: CONDITIONS },
      );
      // An ended rule and a rule whose ID is not a public offer ID are not offered.
      assert.deepEqual(terms.offers.map((offer) => offer.id), ["sample-am", "sample-pm"]);
      assert.deepEqual(terms.offers[0], {
        id: "sample-am",
        name: "Synthetic tea ceremony",
        shortDescription: null,
        pricing: { currency: "JPY", taxIncluded: true, adultPriceYen: 4000, child: { priceYen: 2000, minAge: 6, maxAge: 12, adultRequired: true } },
        capacity: 6,
        maxPartySize: 6,
        minimumParticipants: 1,
        minimumChargeableParticipants: 1,
        durationMinutes: 90,
        startTime: "10:00",
        weekdays: [0, 1, 2, 3, 4, 5, 6],
        cancellationPolicy: { code: "FREE_UNTIL_24H", freeCancellationHoursBefore: 24 },
        cancellationTerms: { cancellationWindowMinutesBeforeStart: 1440, refundBasisPoints: 10000 },
        acceptanceMode: "INSTANT",
        bookingQuestions: QUESTIONS,
        bookingQuestionsFingerprint: nihoFingerprint(QUESTIONS),
      });
      assert.deepEqual(
        { startTime: terms.offers[1]?.startTime, durationMinutes: terms.offers[1]?.durationMinutes, capacity: terms.offers[1]?.capacity, weekdays: terms.offers[1]?.weekdays },
        { startTime: "14:30", durationMinutes: 120, capacity: 4, weekdays: [1, 5] },
      );

      const kids = await guests.publicBookingTerms("sample-kids");
      assert.deepEqual(kids?.offers, []);
      assert.equal(kids?.conditionsVersion, null);
      await addRule("kids", rule("sample-kids-am", { recurrence: { kind: "WEEKENDS" } }));
      await addRule("walk", rule("sample-walk-am", { recurrence: { kind: "WEEKLY" }, startsOn: day(1) }));
      const kidsOffer = (await guests.publicBookingTerms("sample-kids"))?.offers[0];
      assert.deepEqual(kidsOffer?.weekdays, [0, 6]);
      assert.deepEqual(kidsOffer?.pricing.child, { priceYen: 1500, minAge: 4, maxAge: 12, adultRequired: false });
      assert.deepEqual(kidsOffer?.cancellationPolicy, { code: "FREE_UNTIL_48H", freeCancellationHoursBefore: 48 });
      assert.equal(kidsOffer?.bookingQuestionsFingerprint, "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945");
      const weekday = new Date(`${day(1)}T00:00:00Z`).getUTCDay();
      assert.deepEqual((await guests.publicBookingTerms("sample-walk"))?.offers[0]?.weekdays, [weekday]);
      assert.equal((await guests.publicBookingTerms("sample-walk"))?.offers[0]?.cancellationPolicy.freeCancellationHoursBefore, null);

      // A public offer name is at most 80 characters.
      await pool.query("UPDATE experience_products SET public_title=$1,version=version+1 WHERE id='walk'", [`Synthetic ${"long ".repeat(30)}walk`]);
      await refreshTestPublication(pool, "provider-a", "walk");
      const longName = (await guests.publicBookingTerms("sample-walk"))?.offers[0]?.name ?? "";
      assert.equal([...longName].length, 80);
      assert.ok(longName.endsWith("…"));

      // Unpublishing or a second published product with the slug stops the sale.
      await pool.query("UPDATE experience_products SET status='ARCHIVED' WHERE id='kids'");
      assert.equal(await guests.publicBookingTerms("sample-kids"), null);
      await pool.query("UPDATE experience_products SET status='PUBLISHED',slug='sample-tea',version=version+1 WHERE provider_id='provider-b' AND id='dup'");
      await refreshTestPublication(pool, "provider-b", "dup");
      assert.equal(await guests.publicBookingTerms("sample-tea"), null);
      await assert.rejects(() => guests.startGuestBooking(request()), StoreNotFoundError);
    });
  });

  it("names in one query the slugs for sale here, by the rules publicBookingTerms applies", async () => {
    await withSchema(async ({ pool, guests }) => {
      const all = ["sample-dup", "sample-walk", "sample-draft", "sample-archived", "sample-noterms", "sample-usd", "sample-cheap", "sample-tea", "sample-missing", "sample-kids", "sample-tea", ""];
      // The asked order is kept and repeats are dropped; no schedule rule is needed to be for sale.
      assert.deepEqual(await guests.sellableSlugs(all), ["sample-walk", "sample-tea", "sample-kids"]);
      for (const slug of all) assert.equal((await guests.sellableSlugs([slug])).length === 1, await guests.publicBookingTerms(slug) !== null, slug);
      assert.deepEqual(await guests.sellableSlugs([]), []);
      await assert.rejects(() => guests.sellableSlugs(Array.from({ length: 201 }, (_, index) => `sample-${index}`)), StoreValidationError);

      // A second published product with the slug, unpublishing, and a provider without sale settings each stop the sale.
      await pool.query("UPDATE experience_products SET slug='sample-tea',version=version+1 WHERE provider_id='provider-b' AND id='dup'");
      await refreshTestPublication(pool, "provider-b", "dup");
      await pool.query("UPDATE experience_products SET status='ARCHIVED' WHERE id='kids'");
      assert.deepEqual(await guests.sellableSlugs(["sample-tea", "sample-walk", "sample-kids"]), ["sample-walk"]);
      await pool.query("DELETE FROM provider_sale_settings WHERE provider_id='provider-a'");
      assert.deepEqual(await guests.sellableSlugs(["sample-walk"]), []);

      // A price whose fee Stripe would refuse is not for sale: with support on, 15 % of ¥6 rounds down to ¥0.
      await guests.setProviderSupportSettings(ownerA, {
        supportEnabled: true, consentVersion: EXPERIENCE_SUPPORT_CONSENT_VERSION, expectedVersion: 0,
      });
      await pool.query("UPDATE experience_products SET unit_amount=4000,version=version+1 WHERE id='walk'");
      await pool.query("UPDATE experience_product_sale_terms SET child_price_amount=6,child_min_age=4,child_max_age=12,child_adult_required=false,version=version+1 WHERE product_id='walk'");
      await refreshTestPublication(pool, "provider-a", "walk");
      assert.equal(await guests.publicBookingTerms("sample-walk"), null);
      assert.deepEqual(await guests.sellableSlugs(["sample-walk"]), []);
      // A paid child price below Stripe's minimum stays off sale even when an adult must come; ¥50 is chargeable.
      await pool.query("UPDATE experience_product_sale_terms SET child_adult_required=true,version=version+1 WHERE product_id='walk'");
      await refreshTestPublication(pool, "provider-a", "walk");
      assert.equal(await guests.publicBookingTerms("sample-walk"), null);
      assert.deepEqual(await guests.sellableSlugs(["sample-walk"]), []);
      await pool.query("UPDATE experience_product_sale_terms SET child_price_amount=50,version=version+1 WHERE product_id='walk'");
      await refreshTestPublication(pool, "provider-a", "walk");
      assert.notEqual(await guests.publicBookingTerms("sample-walk"), null);
      assert.deepEqual(await guests.sellableSlugs(["sample-walk"]), ["sample-walk"]);
    });
  });

  it("keeps remaining priced offers sellable after another offer expires", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      const expiredOfferId = "sample-walk-expired";
      const activeOfferId = "sample-walk-current";
      await addRule("walk", rule(expiredOfferId, { startsOn: day(-3) }));
      await addRule("walk", rule(activeOfferId, { startsOn: day(1), localStartTime: "12:00" }));
      await guests.setSaleTerms(ownerA, "walk", {
        ...PLAIN_TERMS,
        offerPrices: [
          { offerId: expiredOfferId, adultPriceYen: 2500 },
          { offerId: activeOfferId, adultPriceYen: 3500 },
        ],
      }, 1);

      // Simulate time passing while retaining the immutable price for the expired rule.
      await pool.query("UPDATE schedule_rules SET ends_on=$1::date WHERE id=$2", [day(-1), expiredOfferId]);

      const terms = await guests.publicBookingTerms("sample-walk");
      assert.deepEqual(terms?.offers.map((offer) => [offer.id, offer.pricing.adultPriceYen]), [[activeOfferId, 3500]]);
      assert.deepEqual(await guests.sellableSlugs(["sample-walk"]), ["sample-walk"]);
      assert.notEqual(await guests.listPublicAvailability("sample-walk"), null);
      // 分析（#947）：その slug の体験が、照らした（ホスト, 体験）と違えば読まない（ほかのホストの同じ slug を自分の開催と読まない）
      assert.notEqual(await guests.listPublicAvailability("sample-walk", { product: { providerId: "provider-a", productId: "walk" } }), null);
      assert.equal(await guests.listPublicAvailability("sample-walk", { product: { providerId: "provider-b", productId: "walk" } }), null);
      assert.equal(await guests.listPublicAvailability("sample-walk", { product: { providerId: "provider-a", productId: "tea" } }), null);

      const updatedTerms = await guests.setSaleTerms(ownerA, "walk", { ...PLAIN_TERMS }, 2);
      assert.equal(updatedTerms.version, 3);
      assert.deepEqual(updatedTerms.offerPrices, [
        { offerId: activeOfferId, adultPriceYen: 3500 },
        { offerId: expiredOfferId, adultPriceYen: 2500 },
      ]);

      const held = await guests.startGuestBooking(walkRequest({
        offerId: activeOfferId,
        occurrenceDate: day(2),
        expectedTotalYen: 3500,
      }));
      assert.equal(held.totalAmount, 3500);
      assert.equal(held.booking.pricingSnapshot.unitAmount, 3500);
    });
  });

  it("keeps the existing booking consent only for the configured pre-versioned Direct 10% sale", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      await addRule("walk", rule("sample-walk-am"));
      const base = walkRequest({ nihoSupportSalesEnabled: true, legacyDirectProductHash: createHash("sha256").update(JSON.stringify(["provider-a", "walk"])).digest("hex") });
      assert.equal((await guests.publicBookingTerms("sample-walk"))?.legacyDirect10, true);
      await refused(guests.startGuestBooking(base), "CONSENT_OUTDATED", { field: "consent.agreedVersion" });
      const legacyRequest = { ...base, termsConsentVersion: "2026-10-01" };
      await refused(guests.startGuestBooking({ ...legacyRequest, legacyDirectProductHash: createHash("sha256").update(JSON.stringify(["provider-b", "walk"])).digest("hex") }),
        "CONSENT_OUTDATED", { field: "consent.agreedVersion" });

      const started = await guests.startGuestBooking(legacyRequest);
      assert.equal(started.booking.pricingSnapshot.platformFee?.basisPoints, 1000);
      assert.equal((await guests.startGuestBooking(legacyRequest)).publicBookingId, started.publicBookingId);
      assert.equal((await pool.query("SELECT terms_consent_version FROM booking_guests")).rows[0]?.terms_consent_version, "2026-10-01");
    });
  });

  it("sells a provider's products only with its sale settings, and fixes NIHO's fee on each booking", async () => {
    await withSchema(async ({ pool, store, guests, addRule }) => {
      await addRule("walk", rule("sample-walk-am"));
      await pool.query("UPDATE experience_products SET unit_amount=3333,version=version+1 WHERE id='walk'");
      await refreshTestPublication(pool, "provider-a", "walk");
      const walk = (overrides: Partial<StartGuestBookingInput> = {}) => walkRequest({ expectedTotalYen: 3333, ...overrides });

      // No settings: none of the provider's products is for sale, whatever their terms (no fee is assumed).
      await pool.query("DELETE FROM provider_sale_settings WHERE provider_id='provider-a'");
      assert.equal(await guests.publicBookingTerms("sample-walk"), null);
      assert.equal(await guests.listPublicAvailability("sample-walk"), null);
      await assert.rejects(() => guests.startGuestBooking(walk()), StoreNotFoundError);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM bookings")).rows[0].n, 0);

      // Legacy/Admin settings do not imply a host's current agreement; only explicit current consent opens new sales.
      const legacy = await guests.setProviderSaleSettings("provider-a", { supportEnabled: false });
      assert.equal(legacy.supportConsentVersion, null);
      assert.equal(await guests.publicBookingTerms("sample-walk"), null);
      const off = await guests.setProviderSupportSettings(ownerA, {
        supportEnabled: false, consentVersion: EXPERIENCE_SUPPORT_CONSENT_VERSION, expectedVersion: legacy.version,
      });
      assert.deepEqual(
        { supportEnabled: off.supportEnabled, platformFeeBasisPoints: off.platformFeeBasisPoints, version: off.version },
        { supportEnabled: false, platformFeeBasisPoints: 1000, version: 2 },
      );
      const offKey = randomUUID();
      const before = await guests.startGuestBooking(walk({ clientRequestKey: offKey }));
      assert.deepEqual(before.booking.pricingSnapshot.platformFee, { supportEnabled: false, basisPoints: 1000, amount: 333, supportConsentVersion: EXPERIENCE_SUPPORT_CONSENT_VERSION, supportAgreementRevision: 1 });

      // Support on: 15 % for bookings taken from now on; the earlier booking and its replay keep 10 %.
      const on = await guests.setProviderSupportSettings(ownerA, {
        supportEnabled: true, consentVersion: EXPERIENCE_SUPPORT_CONSENT_VERSION, expectedVersion: 2,
      });
      assert.deepEqual({ supportEnabled: on.supportEnabled, basisPoints: on.platformFeeBasisPoints, version: on.version }, { supportEnabled: true, basisPoints: 1500, version: 3 });
      const after = await guests.startGuestBooking(walk({ guestEmail: "second@example.com", adultCount: 2, expectedTotalYen: 6666 }));
      assert.deepEqual(after.booking.pricingSnapshot.platformFee, { supportEnabled: true, basisPoints: 1500, amount: 999, supportConsentVersion: EXPERIENCE_SUPPORT_CONSENT_VERSION, supportAgreementRevision: 2 });
      const replay = await guests.startGuestBooking(walk({ clientRequestKey: offKey }));
      assert.equal(replay.publicBookingId, before.publicBookingId);
      assert.deepEqual(replay.booking.pricingSnapshot.platformFee, { supportEnabled: false, basisPoints: 1000, amount: 333, supportConsentVersion: EXPERIENCE_SUPPORT_CONSENT_VERSION, supportAgreementRevision: 1 });
      const stored = await pool.query("SELECT pricing_snapshot->'platformFee' AS fee FROM bookings ORDER BY id");
      assert.deepEqual(stored.rows.map((row) => row.fee), [
        { supportEnabled: false, basisPoints: 1000, amount: 333, supportConsentVersion: EXPERIENCE_SUPPORT_CONSENT_VERSION, supportAgreementRevision: 1 },
        { supportEnabled: true, basisPoints: 1500, amount: 999, supportConsentVersion: EXPERIENCE_SUPPORT_CONSENT_VERSION, supportAgreementRevision: 2 },
      ]);
      // The webhook still compares the charge with the total, not the total less the fee.
      assert.equal((await payFor(store, after, 6666, "fee")).booking.status, "CONFIRMED");
      // Provider B's settings do not sell provider A's products and the other way round.
      await pool.query("DELETE FROM provider_sale_settings WHERE provider_id='provider-b'");
      assert.notEqual(await guests.publicBookingTerms("sample-walk"), null);
    });
  });

  it("writes sale settings at a version, for an existing provider, with the fee the support setting implies", async () => {
    await withSchema(async ({ pool, guests }) => {
      // Without a version the settings must be new; with one it must be current.
      await assert.rejects(() => guests.setProviderSaleSettings("provider-a", { supportEnabled: true }), StoreConflictError);
      await assert.rejects(() => guests.setProviderSaleSettings("provider-a", { supportEnabled: true }, 2), StoreConflictError);
      assert.equal((await guests.setProviderSaleSettings("provider-a", { supportEnabled: true }, 1)).version, 2);
      await assert.rejects(() => guests.setProviderSaleSettings("provider-a", { supportEnabled: false }, 1), StoreConflictError);
      assert.deepEqual(
        (await guests.setProviderSaleSettings("provider-a", { supportEnabled: false }, 2)).platformFeeBasisPoints,
        1000,
      );
      await assert.rejects(() => guests.setProviderSaleSettings("provider-missing", { supportEnabled: false }), StoreNotFoundError);
      await assert.rejects(() => guests.setProviderSaleSettings("provider-missing", { supportEnabled: false }, 1), StoreNotFoundError);
      await assert.rejects(() => guests.setProviderSaleSettings("provider-a", { supportEnabled: "true" as never }, 3), StoreValidationError);
      await assert.rejects(() => guests.setProviderSaleSettings("provider-a", null as never, 3), StoreValidationError);
      await assert.rejects(() => guests.setProviderSaleSettings("provider-a", { supportEnabled: true }, 0), StoreValidationError);
      await assert.rejects(() => guests.setProviderSaleSettings("", { supportEnabled: true }), StoreValidationError);

      // The database keeps the fee tied to the support setting.
      for (const [support, basisPoints] of [[true, 1000], [false, 1500], [false, 1200]] as const) {
        await assert.rejects(
          () => pool.query("UPDATE provider_sale_settings SET support_enabled=$1, platform_fee_basis_points=$2 WHERE provider_id='provider-a'", [support, basisPoints]),
          /check constraint/,
        );
      }
    });
  });

  it("lets only the provider's active, uncapped OWNER read or change the support setting, and a refusal changes nothing", async () => {
    await withSchema(async ({ pool, guests }) => {
      await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ('provider-a','former-a','OWNER',false)");
      const row = async () => (await pool.query(
        "SELECT support_enabled, platform_fee_basis_points, support_consent_version, support_agreement_revision, version FROM provider_sale_settings WHERE provider_id='provider-a'",
      )).rows[0];
      const before = await row();
      const current = await guests.getProviderSupportSettings(ownerA);
      assert.equal(current?.version, Number(before.version));
      const turnOn = { supportEnabled: true, consentVersion: EXPERIENCE_SUPPORT_CONSENT_VERSION, expectedVersion: current!.version };

      // Not the OWNER, an inactive OWNER, another provider's OWNER, NIHO capping the role, a product operator.
      for (const actor of [
        cohostA,
        editorA,
        viewerA,
        { providerId: "provider-a", actorId: "former-a" },
        { providerId: "provider-a", actorId: "owner-b" },
        { ...ownerA, calendarRoleCeiling: "EDITOR" as const },
        { ...ownerA, calendarScope: "OPERATOR" as const },
      ]) {
        await assert.rejects(() => guests.getProviderSupportSettings(actor), StoreAccessDeniedError, JSON.stringify(actor));
        await assert.rejects(() => guests.setProviderSupportSettings(actor, turnOn), StoreAccessDeniedError, JSON.stringify(actor));
      }
      // provider-b's OWNER acting on its own provider leaves provider-a alone too.
      const b = await guests.getProviderSupportSettings(ownerB);
      await guests.setProviderSupportSettings(ownerB, { ...turnOn, expectedVersion: b!.version });
      assert.deepEqual(await row(), before);

      // Another consent version, or a stale version, is refused before anything is written.
      await assert.rejects(() => guests.setProviderSupportSettings(ownerA, { ...turnOn, consentVersion: "sample-terms-older" }), StoreValidationError);
      await assert.rejects(() => guests.setProviderSupportSettings(ownerA, { ...turnOn, expectedVersion: current!.version + 1 }), StoreConflictError);
      assert.deepEqual(await row(), before);

      // The OWNER itself still can.
      assert.equal((await guests.setProviderSupportSettings(ownerA, turnOn)).supportEnabled, true);
    });
  });

  it("still sells an occurrence of an ended rule that the host moved to a later day", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      await addRule("tea", rule("sample-old", { startsOn: day(-20), endsOn: day(-1) }));
      assert.deepEqual((await guests.publicBookingTerms("sample-tea"))?.offers.map((offer) => offer.id), []);
      // Moved while the rule still ran; the rule has ended since (written directly: the past cannot be moved now).
      await pool.query(
        `INSERT INTO schedule_occurrence_overrides (provider_id, rule_id, occurrence_id, kind, local_date, local_start_time)
         VALUES ('provider-a', 'sample-old', $1, 'RESCHEDULE', $2::date, '15:00')`,
        [occurrenceIdFor("sample-old", day(-2)), day(10)],
      );
      assert.deepEqual((await guests.publicBookingTerms("sample-tea"))?.offers.map((offer) => offer.id), ["sample-old"]);
      const availability = await guests.listPublicAvailability("sample-tea");
      assert.deepEqual(
        availability?.occurrences.map(({ offerId, date, startAt, bookable }) => ({ offerId, date, startAt, bookable })),
        [{ offerId: "sample-old", date: day(10), startAt: tokyoLocalToUtc(day(10), "15:00"), bookable: true }],
      );
      const held = await guests.startGuestBooking(request({ offerId: "sample-old", occurrenceDate: day(10) }));
      assert.equal(held.booking.occurrenceId, occurrenceIdFor("sample-old", day(-2)));
    });
  });

  it("lets OWNER and EDITOR write sale terms at a version, with NIHO's question shape and fingerprint", async () => {
    await withSchema(async ({ guests }) => {
      await assert.rejects(() => guests.setSaleTerms(viewerA, "tea", TEA_TERMS, 1), StoreAccessDeniedError);
      await assert.rejects(() => guests.setSaleTerms({ ...ownerA, calendarScope: "OPERATOR" }, "tea", TEA_TERMS, 1), StoreAccessDeniedError);
      await assert.rejects(() => guests.setSaleTerms({ ...ownerA, calendarRoleCeiling: "VIEWER" }, "tea", TEA_TERMS, 1), StoreAccessDeniedError);
      // Another provider's owner does not see this provider's product.
      await assert.rejects(() => guests.setSaleTerms(ownerB, "tea", TEA_TERMS), StoreNotFoundError);
      // Without a version the terms must be new; with one it must be current.
      await assert.rejects(() => guests.setSaleTerms(ownerA, "tea", TEA_TERMS), StoreConflictError);
      await assert.rejects(() => guests.setSaleTerms(ownerA, "tea", TEA_TERMS, 2), StoreConflictError);
      const changed = await guests.setSaleTerms(editorA, "tea", { ...TEA_TERMS, bookingQuestions: QUESTIONS.slice(0, 1), maxPartySize: 8 }, 1);
      assert.equal(changed.version, 2);
      assert.equal(changed.maxPartySize, 8);
      assert.equal(changed.bookingQuestionsFingerprint, nihoFingerprint(QUESTIONS.slice(0, 1)));
      assert.notEqual(changed.bookingQuestionsFingerprint, nihoFingerprint(QUESTIONS));

      const diet = QUESTIONS[0]!;
      for (const bad of [
        { bookingQuestions: [diet, diet] },
        { bookingQuestions: [{ ...diet, options: diet.options.slice(0, 1) }] },
        { bookingQuestions: [{ ...diet, inputType: "SHORT_TEXT" as const }] },
        { bookingQuestions: [{ ...diet, id: "bad id" }] },
        { bookingQuestions: [{ ...diet, prompt: "" }] },
        { bookingQuestions: [{ ...diet, options: [{ id: "a", label: "A" }, { id: "a", label: "B" }] }] },
        { bookingQuestions: Array.from({ length: 6 }, (_, index) => ({ ...diet, id: `q${index}` })) },
        { childPricing: { priceYen: 0, minAge: 4, maxAge: 12, adultRequired: false } },
        { childPricing: { priceYen: 1000, minAge: 12, maxAge: 6, adultRequired: true } },
        { minimumParticipants: 3, maxPartySize: 2 },
        { minimumChargeableParticipants: 7 },
        { cancellationWindowMinutesBeforeStart: 90 },
        { cancellationRefundBasisPoints: 5000 },
        { cancellationRefundBasisPoints: 10001 },
        { minimumAttendance: -1 },
        { minimumAttendance: 2_147_483_648 },
        { maxPartySize: 501 },
        { cancellationPolicy: "FLEXIBLE" as never },
        { conditionsVersion: "not-a-digest" },
      ] satisfies Partial<ProductSaleTermsInput>[]) {
        await assert.rejects(() => guests.setSaleTerms(ownerA, "tea", { ...TEA_TERMS, ...bad }, 2), StoreValidationError, JSON.stringify(bad).slice(0, 80));
      }
    });
  });

  it("confirms an all-free booking without a Stripe checkout or payment ledger", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      await pool.query("UPDATE experience_products SET unit_amount=0 WHERE provider_id='provider-a' AND id='walk'");
      await guests.setSaleTerms(ownerA, "walk", PLAIN_TERMS, 1);
      await addRule("walk", rule("sample-walk-am"));

      const free = await guests.startGuestBooking(walkRequest({ expectedTotalYen: 0 }));
      assert.equal(free.status, "CONFIRMED");
      assert.equal(free.booking.status, "CONFIRMED");
      assert.equal(free.totalAmount, 0);
      assert.equal(free.checkoutSessionRef, null);
      assert.equal(free.booking.pricingSnapshot.paymentRequired, false);
      assert.deepEqual(free.booking.pricingSnapshot.platformFee, {
        supportEnabled: false,
        basisPoints: 1000,
        amount: 0,
        supportConsentVersion: EXPERIENCE_SUPPORT_CONSENT_VERSION,
        supportAgreementRevision: 1,
      });

      const rows = await pool.query(
        `SELECT b.status, g.checkout_session_ref, b.pricing_snapshot->>'paymentRequired' AS payment_required,
                (SELECT count(*)::int FROM payment_ledger_entries l WHERE l.provider_id=b.provider_id AND l.booking_id=b.id) AS ledger_entries
           FROM bookings b
           JOIN booking_guests g ON g.provider_id=b.provider_id AND g.booking_id=b.id
          WHERE b.public_booking_id=$1`,
        [free.publicBookingId],
      );
      assert.deepEqual(rows.rows, [{ status: "CONFIRMED", checkout_session_ref: null, payment_required: "false", ledger_entries: 0 }]);
      const topics = (await pool.query("SELECT topic FROM outbox_messages WHERE aggregate_id=$1 ORDER BY topic", [free.publicBookingId]))
        .rows.map((row) => String(row.topic));
      assert.deepEqual(topics, ["booking.confirmed", "host.notify.new_booking"]);
    });
  });

  it("prices two offers independently and keeps the published prices stable after mutable terms change", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      await addRule("tea", rule("offer_community_tea_time", { localStartTime: "13:00", durationMinutes: 120 }));
      await addRule("tea", rule("offer_community_dinner", { localStartTime: "18:00", durationMinutes: 120 }));
      const pricedTerms: ProductSaleTermsInput = {
        ...TEA_TERMS,
        childPricing: { priceYen: 12_000, minAge: 0, maxAge: 17, adultRequired: true },
      };
      await assert.rejects(() => guests.setSaleTerms(ownerA, "tea", {
        ...pricedTerms,
        offerPrices: [
          { offerId: "offer_community_dinner", adultPriceYen: 30_000 },
          { offerId: "offer_unknown", adultPriceYen: 15_000 },
        ],
      }, 1), StoreConflictError);
      await assert.rejects(() => guests.setSaleTerms(ownerA, "tea", {
        ...pricedTerms,
        offerPrices: [{ offerId: "offer_community_dinner", adultPriceYen: 30_000 }],
      }, 1), StoreConflictError);
      await assert.rejects(() => guests.setSaleTerms(ownerA, "tea", {
        ...pricedTerms,
        offerPrices: [
          { offerId: "offer_community_dinner", adultPriceYen: 30_000 },
          { offerId: "offer_community_dinner", adultPriceYen: 15_000 },
        ],
      }, 1), StoreValidationError);

      const saved = await guests.setSaleTerms(ownerA, "tea", {
        ...pricedTerms,
        offerPrices: [
          { offerId: "offer_community_dinner", adultPriceYen: 30_000 },
          { offerId: "offer_community_tea_time", adultPriceYen: 15_000 },
        ],
      }, 1);
      assert.equal(saved.version, 2);
      assert.deepEqual(saved.offerPrices, [
        { offerId: "offer_community_dinner", adultPriceYen: 30_000 },
        { offerId: "offer_community_tea_time", adultPriceYen: 15_000 },
      ]);
      const publicTerms = await guests.publicBookingTerms("sample-tea");
      assert.deepEqual(publicTerms?.offers.map((offer) => [offer.id, offer.pricing.adultPriceYen, offer.pricing.child?.priceYen]), [
        ["offer_community_tea_time", 15_000, 12_000],
        ["offer_community_dinner", 30_000, 12_000],
      ]);

      const dinner = await guests.startGuestBooking(request({
        offerId: "offer_community_dinner", adultCount: 1, childCount: 1, expectedTotalYen: 42_000,
      }));
      const tea = await guests.startGuestBooking(request({
        offerId: "offer_community_tea_time", adultCount: 1, childCount: 1, expectedTotalYen: 27_000,
        guestEmail: "tea@example.com",
      }));
      assert.deepEqual(
        [dinner.booking.pricingSnapshot.unitAmount, dinner.booking.pricingSnapshot.totalAmount,
          tea.booking.pricingSnapshot.unitAmount, tea.booking.pricingSnapshot.totalAmount],
        [30_000, 42_000, 15_000, 27_000],
      );

      await guests.setSaleTerms(ownerA, "tea", {
        ...pricedTerms,
        offerPrices: [
          { offerId: "offer_community_dinner", adultPriceYen: 31_000 },
          { offerId: "offer_community_tea_time", adultPriceYen: 16_000 },
        ],
      }, 2);
      const storedSnapshots = await pool.query(
        `SELECT occurrence_snapshot->>'ruleId' AS offer_id,pricing_snapshot->>'unitAmount' AS adult_price
           FROM bookings ORDER BY offer_id`,
      );
      assert.deepEqual(storedSnapshots.rows, [
        { offer_id: "offer_community_dinner", adult_price: "30000" },
        { offer_id: "offer_community_tea_time", adult_price: "15000" },
      ]);

      await addRule("tea", rule("offer.invalid", { localStartTime: "21:00" }));
      assert.equal(await guests.publicBookingTerms("sample-tea"), null, "an unrepresentable active rule closes explicit pricing");
      await pool.query("DELETE FROM schedule_rules WHERE provider_id='provider-a' AND product_id='tea' AND id='offer.invalid'");
      assert.ok(await guests.publicBookingTerms("sample-tea"));

      await pool.query(
        "DELETE FROM experience_offer_prices WHERE provider_id='provider-a' AND product_id='tea' AND rule_id='offer_community_tea_time'",
      );
      assert.deepEqual((await guests.publicBookingTerms("sample-tea"))?.offers.map((offer) => [offer.id, offer.pricing.adultPriceYen]), [
        ["offer_community_tea_time", 16_000], ["offer_community_dinner", 31_000],
      ]);
      assert.notEqual(await guests.listPublicAvailability("sample-tea"), null);
      const heldAtPublishedPrice = await guests.startGuestBooking(request({
        offerId: "offer_community_dinner", expectedTotalYen: 31_000,
      }));
      assert.equal(heldAtPublishedPrice.booking.pricingSnapshot.unitAmount, 31_000);
      await pool.query("DELETE FROM experience_offer_prices WHERE provider_id='provider-a' AND product_id='tea'");
      assert.deepEqual((await guests.publicBookingTerms("sample-tea"))?.offers.map((offer) => [offer.id, offer.pricing.adultPriceYen]), [
        ["offer_community_tea_time", 16_000], ["offer_community_dinner", 31_000],
      ], "a mutable draft edit cannot replace the active publication or fall back to the product base price");
    });
  });

  it("publishes explicit booking conditions, applies the minimum charge and admits another group while seats remain", async () => {
    await withSchema(async ({ guests, addRule, store }) => {
      await addRule("tea", rule("sample-am"));
      await guests.setSaleTerms(ownerA, "tea", {
        ...TEA_TERMS,
        minimumChargeableParticipants: 3,
        cancellationWindowMinutesBeforeStart: 90,
        cancellationRefundBasisPoints: 3750,
        minimumAttendance: 4,
      }, 1);

      const terms = await guests.publicBookingTerms("sample-tea");
      assert.ok(terms);
      assert.deepEqual(terms.offers[0]?.cancellationTerms, { cancellationWindowMinutesBeforeStart: 90, refundBasisPoints: 3750 });
      assert.equal(terms.offers[0]?.minimumChargeableParticipants, 3);
      assert.equal(Object.hasOwn(terms.offers[0]!, "privateBooking"), false);
      assert.equal(Object.hasOwn(terms.offers[0]!, "minimumAttendance"), false);

      const first = await guests.startGuestBooking(request({ adultCount: 1, childCount: 1, expectedTotalYen: 12_000 }));
      assert.equal(first.totalAmount, 12_000);
      assert.deepEqual(first.booking.pricingSnapshot.bookingTerms, {
        minimumParticipants: 1,
        minimumChargeableParticipants: 3,
        minimumAttendance: 4,
        maxPartySize: 6,
        cancellationPolicy: "FREE_UNTIL_24H",
        cancellationWindowMinutesBeforeStart: 90,
        cancellationRefundBasisPoints: 3750,
        bookingQuestions: QUESTIONS,
        bookingQuestionsFingerprint: nihoFingerprint(QUESTIONS),
        conditionsVersion: CONDITIONS,
      });
      await payFor(store, first, 12_000, "custom-sale-conditions");
      const hostBooking = await guests.getGuestBookingForHost(ownerA, first.publicBookingId);
      assert.deepEqual(hostBooking.saleConditions, {
        minimumChargeableParticipants: 3,
        minimumAttendance: 4,
        cancellationWindowMinutesBeforeStart: 90,
        cancellationRefundBasisPoints: 3750,
      });

      const second = await guests.startGuestBooking(request({ guestEmail: "second@example.com", expectedTotalYen: 12_000 }));
      assert.equal(second.totalAmount, 12_000);
      assert.notEqual(second.publicBookingId, first.publicBookingId);
      assert.equal(Object.hasOwn(second.booking.pricingSnapshot.bookingTerms!, "privateBooking"), false);
    });
  });

  it("shows for each occurrence what a hold will accept: full, cutoff, paused, moved, Google busy and stale", async () => {
    await withSchema(async ({ store, guests, addRule }) => {
      await addRule("tea", rule("sample-am", { capacity: 2 }));
      await addRule("tea", rule("sample-late", { localStartTime: "18:00", bookingCutoffMinutes: 525_600 }));
      const list = async (options: Parameters<GuestBookingRepository["listPublicAvailability"]>[1] = {}) => {
        const availability = await guests.listPublicAvailability("sample-tea", options);
        assert.ok(availability);
        return availability;
      };

      let availability = await list();
      assert.equal(availability.timeZone, "Asia/Tokyo");
      assert.equal(availability.windowDays, 90);
      assert.ok(Math.abs(Date.parse(availability.generatedAt) - Date.now()) < 60_000);
      assert.deepEqual(occurrence(availability.occurrences, "sample-am", day(2)), {
        offerId: "sample-am", date: day(2), startAt: tokyoLocalToUtc(day(2), "10:00"), endAt: addMinutes(tokyoLocalToUtc(day(2), "10:00"), 90),
        // The rule's 60 minutes of booking cutoff before the start (#146).
        bookingClosesAt: addMinutes(tokyoLocalToUtc(day(2), "10:00"), -60),
        bookable: true, seatsLeft: 2, reason: null,
      });
      // The same rule's cutoff is what turns an occurrence into CUTOFF, so the two always agree: a year of cutoff closes a year before.
      assert.equal(occurrence(availability.occurrences, "sample-late", day(2))?.bookingClosesAt, addMinutes(tokyoLocalToUtc(day(2), "18:00"), -525_600));
      // Today through 89 days later; the rule starts tomorrow.
      assert.equal(availability.occurrences.filter((item) => item.offerId === "sample-am").length, 89);
      assert.ok(availability.occurrences.every((item) => item.date >= day(1) && item.date <= day(89)));
      const sorted = [...availability.occurrences].sort((a, b) => a.startAt.localeCompare(b.startAt) || a.offerId.localeCompare(b.offerId));
      assert.deepEqual(availability.occurrences, sorted);
      // Narrowing: an offer, a later start, fewer days. A start before today begins today.
      assert.ok((await list({ offerId: "sample-late" })).occurrences.every((item) => item.offerId === "sample-late"));
      assert.deepEqual((await list({ offerId: "sample-am", fromDate: day(10), windowDays: 3 })).occurrences.map((item) => item.date), [day(10), day(11), day(12)]);
      assert.equal((await list({ offerId: "sample-am", fromDate: day(-30), windowDays: 32 })).occurrences.length, 1);
      assert.deepEqual((await list({ fromDate: day(95) })).occurrences, []);
      await assert.rejects(() => guests.listPublicAvailability("sample-tea", { windowDays: 91 }), StoreValidationError);
      await assert.rejects(() => guests.listPublicAvailability("sample-tea", { fromDate: "tomorrow" }), StoreValidationError);

      // Cutoff.
      assert.ok(availability.occurrences.filter((item) => item.offerId === "sample-late").every((item) => !item.bookable && item.reason === "CUTOFF" && item.seatsLeft === 0));
      await refused(guests.startGuestBooking(request({ offerId: "sample-late" })), "OCCURRENCE_INVALID", { occurrenceReason: "CUTOFF" });

      // Full, and partly full.
      await guests.startGuestBooking(request({ adultCount: 2, expectedTotalYen: 8000 }));
      await guests.startGuestBooking(request({ occurrenceDate: day(3), guestEmail: "third@example.com" }));
      availability = await list();
      assert.deepEqual(state(occurrence(availability.occurrences, "sample-am", day(2))), { bookable: false, seatsLeft: 0, reason: "FULL" });
      assert.deepEqual(state(occurrence(availability.occurrences, "sample-am", day(3))), { bookable: true, seatsLeft: 1, reason: null });
      await refused(guests.startGuestBooking(request({ guestEmail: "other@example.com" })), "FULL", { seatsLeft: 0 });
      await refused(guests.startGuestBooking(request({ occurrenceDate: day(3), adultCount: 2, expectedTotalYen: 8000, guestEmail: "other@example.com" })), "FULL", { seatsLeft: 1 });

      // Paused by the host.
      await store.setOccurrenceSalesState(ownerA, "tea", "sample-am", { occurrenceId: occurrenceIdFor("sample-am", day(4)), desiredState: "CLOSED" }, null, randomUUID());
      availability = await list();
      assert.deepEqual(state(occurrence(availability.occurrences, "sample-am", day(4))), { bookable: false, seatsLeft: 0, reason: "UNAVAILABLE" });
      await refused(guests.startGuestBooking(request({ occurrenceDate: day(4), guestEmail: "other@example.com" })), "OCCURRENCE_INVALID", { occurrenceReason: "UNAVAILABLE" });

      // Moved within its day: shown and held at the new time.
      await store.saveOccurrenceOverride(ownerA, "tea", "sample-am", { kind: "RESCHEDULE", occurrenceId: occurrenceIdFor("sample-am", day(5)), localDate: day(5), localStartTime: "15:00" }, null, randomUUID());
      // Moved onto a day the offer already runs: the source day has none, the target day two.
      await store.saveOccurrenceOverride(ownerA, "tea", "sample-am", { kind: "RESCHEDULE", occurrenceId: occurrenceIdFor("sample-am", day(6)), localDate: day(7), localStartTime: "16:00" }, null, randomUUID());
      availability = await list();
      const moved = occurrence(availability.occurrences, "sample-am", day(5));
      assert.equal(moved?.startAt, tokyoLocalToUtc(day(5), "15:00"));
      assert.equal(moved?.bookable, true);
      const heldMoved = await guests.startGuestBooking(request({ occurrenceDate: day(5), guestEmail: "moved@example.com" }));
      assert.equal(heldMoved.booking.occurrenceId, occurrenceIdFor("sample-am", day(5)));
      assert.equal(heldMoved.booking.occurrenceSnapshot.localStartTime, "15:00");
      assert.equal(occurrence(availability.occurrences, "sample-am", day(6)), undefined);
      const doubled = availability.occurrences.filter((item) => item.offerId === "sample-am" && item.date === day(7));
      assert.deepEqual(doubled.map(state), [{ bookable: false, seatsLeft: 0, reason: "UNAVAILABLE" }, { bookable: false, seatsLeft: 0, reason: "UNAVAILABLE" }]);
      await refused(guests.startGuestBooking(request({ occurrenceDate: day(6), guestEmail: "other@example.com" })), "OCCURRENCE_INVALID", { occurrenceReason: "NOT_SCHEDULED" });
      await refused(guests.startGuestBooking(request({ occurrenceDate: day(7), guestEmail: "other@example.com" })), "OCCURRENCE_INVALID", { occurrenceReason: "UNAVAILABLE" });
      // Not scheduled: before the rule starts, in the past, or past the public window.
      for (const date of [day(0), day(-3), day(90), day(120)]) {
        await refused(guests.startGuestBooking(request({ occurrenceDate: date, guestEmail: "other@example.com" })), "OCCURRENCE_INVALID", { occurrenceReason: "NOT_SCHEDULED" });
      }

      // Google blocking without a fresh sync stops the whole experience; a fresh busy time stops one occurrence.
      await store.configureGoogleCalendar(ownerA, { opaqueCalendarId: "sample-calendar", blockingEnabled: true }, null);
      availability = await list();
      assert.deepEqual(state(occurrence(availability.occurrences, "sample-am", day(8))), { bookable: false, seatsLeft: 0, reason: "UNAVAILABLE" });
      assert.deepEqual(state(occurrence(availability.occurrences, "sample-am", day(2))), { bookable: false, seatsLeft: 0, reason: "FULL" });
      assert.ok(availability.occurrences.every((item) => !item.bookable));
      const stale = await refused(guests.startGuestBooking(request({ occurrenceDate: day(8), guestEmail: "other@example.com" })), "UNAVAILABLE", { occurrenceReason: null });
      assert.equal(stale.retryable, false);
      const now = Date.now();
      await store.recordGoogleBusySync({ providerId: "provider-a" }, {
        opaqueCalendarId: "sample-calendar", attemptedAtUtc: new Date(now - 1_000).toISOString(), freshUntilUtc: new Date(now + 600_000).toISOString(),
        coverageStartUtc: new Date(now - 86_400_000).toISOString(), coverageEndUtc: new Date(now + 100 * 86_400_000).toISOString(),
        busyIntervals: [{ startUtc: tokyoLocalToUtc(day(8), "10:30"), endUtc: tokyoLocalToUtc(day(8), "11:00") }],
      });
      availability = await list();
      assert.deepEqual(state(occurrence(availability.occurrences, "sample-am", day(8))), { bookable: false, seatsLeft: 0, reason: "UNAVAILABLE" });
      assert.deepEqual(state(occurrence(availability.occurrences, "sample-am", day(9))), { bookable: true, seatsLeft: 2, reason: null });
      await refused(guests.startGuestBooking(request({ occurrenceDate: day(8), guestEmail: "other@example.com" })), "OCCURRENCE_INVALID", { occurrenceReason: "UNAVAILABLE" });
      assert.equal((await guests.startGuestBooking(request({ occurrenceDate: day(9), guestEmail: "other@example.com" }))).status, "HOLD");

      // Availability counts for a party of the minimum size: one seat left is full for parties of two.
      await guests.setSaleTerms(ownerA, "tea", { ...TEA_TERMS, minimumParticipants: 2 }, 1);
      availability = await list();
      assert.deepEqual(state(occurrence(availability.occurrences, "sample-am", day(3))), { bookable: false, seatsLeft: 1, reason: "FULL" });
      assert.deepEqual(state(occurrence(availability.occurrences, "sample-am", day(9))), { bookable: false, seatsLeft: 1, reason: "FULL" });
      assert.deepEqual(state(occurrence(availability.occurrences, "sample-am", day(10))), { bookable: true, seatsLeft: 2, reason: null });
    });
  });

  it("refuses a request with NIHO's checkout codes and fields", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      await addRule("tea", rule("sample-am"));
      await addRule("walk", rule("sample-walk-am"));
      await addRule("kids", rule("sample-kids-am"));

      const inputs: [Partial<StartGuestBookingInput>, string][] = [
        [{ guestName: "  " }, "guestName"],
        [{ guestName: "x".repeat(101) }, "guestName"],
        [{ guestEmail: "not-an-address" }, "guestEmail"],
        [{ guestEmail: `${"x".repeat(250)}@example.com` }, "guestEmail"],
        [{ guestPhone: "12" }, "guestPhone"],
        [{ guestPhone: "+81 90 1234 5678 ext" }, "guestPhone"],
        [{ guestPhone: "81+90 1234 5678" }, "guestPhone"],
        [{ note: "x".repeat(501) }, "note"],
        [{ note: "bell\u0007" }, "note"],
        [{ utm: { utmSource: "Newsletter" } }, "utmSource"],
        [{ utm: { utmContent: "x".repeat(65) } }, "utmContent"],
        [{ clientRequestKey: "short" }, "clientRequestKey"],
        [{ adultCount: -1 }, "adultCount"],
        [{ childCount: 1.5 }, "childCount"],
        [{ adultCount: 501 }, "adultCount"],
        [{ offerId: "not an id" }, "offerId"],
        [{ offerId: "sample-unknown" }, "offerId"],
        [{ offerId: "sample-walk-am" }, "offerId"],
        [{ occurrenceDate: "2026-02-30" }, "occurrenceDate"],
        [{ occurrenceDate: "tomorrow" }, "occurrenceDate"],
        [{ expectedTotalYen: -1 }, "expectedTotalYen"],
        [{ termsConsentVersion: "" }, "consent.agreedVersion"],
        [{ guestLanguage: "FR" as never }, "guestLanguage"],
        [{ conditionsConsentVersion: "" }, "conditionsConsent"],
        // The experience has conditions: consent is required.
        [{ conditionsConsentVersion: null }, "conditionsConsent"],
        // Party rules: an adult is required here, at most 6 people, at least 1.
        [{ adultCount: 0, childCount: 2, expectedTotalYen: 4000 }, "adultCount"],
        [{ adultCount: 7, expectedTotalYen: 28_000 }, "adultCount"],
        [{ adultCount: 0, expectedTotalYen: 0 }, "adultCount"],
      ];
      for (const [overrides, field] of inputs) {
        await refused(guests.startGuestBooking(request(overrides)), "INPUT_INVALID", { field });
      }
      // No child price: no children.
      await refused(guests.startGuestBooking(walkRequest({ childCount: 1, expectedTotalYen: 3000 })), "INPUT_INVALID", { field: "childCount" });
      // Children without an adult where the experience allows it.
      const children = await guests.startGuestBooking(kidsRequest({ adultCount: 0, childCount: 2, expectedTotalYen: 3000 }));
      assert.equal(children.totalAmount, 3000);

      await refused(guests.startGuestBooking(request({ termsConsentVersion: "sample-terms-2026-09" })), "CONSENT_OUTDATED", { field: "consent.agreedVersion" });
      await refused(guests.startGuestBooking(request({ conditionsConsentVersion: "d1".repeat(32) })), "CONSENT_OUTDATED", { field: "conditionsConsent.version" });
      // Consent to conditions an experience no longer has is outdated as well.
      await refused(guests.startGuestBooking(walkRequest({ conditionsConsentVersion: CONDITIONS })), "CONSENT_OUTDATED", { field: "conditionsConsent.version" });

      await refused(guests.startGuestBooking(request({ expectedTotalYen: 3999 })), "PRICE_CHANGED", { currentTotalYen: 4000 });
      await refused(guests.startGuestBooking(request({ childCount: 1, expectedTotalYen: 4000 })), "PRICE_CHANGED", { currentTotalYen: 6000 });
      await refused(guests.startGuestBooking(request({ bookingQuestionsFingerprint: "0".repeat(64) })), "QUESTIONS_CHANGED", { questionId: null });
      await refused(guests.startGuestBooking(request({ answers: [] })), "QUESTIONS_CHANGED", { questionId: "diet" });
      await refused(guests.startGuestBooking(request({ answers: [{ questionId: "diet", optionIds: [] }] })), "ANSWERS_INVALID", { questionId: "diet", field: "optionIds" });

      const diet = { questionId: "diet", optionIds: ["veg"] };
      const answers: [NonNullable<StartGuestBookingInput["answers"]>, string | null, string][] = [
        [[diet, { questionId: "nope", text: "x" }], "nope", "questionId"],
        [[diet, diet], "diet", "questionId"],
        [[{ questionId: "diet", optionIds: ["veg", "none"] }], "diet", "optionIds"],
        [[{ questionId: "diet", optionIds: ["fish"] }], "diet", "optionIds"],
        [[{ questionId: "diet", text: "veg" }], "diet", "text"],
        [[diet, { questionId: "interests", optionIds: ["tea", "tea"] }], "interests", "optionIds"],
        [[diet, { questionId: "arrival", optionIds: ["veg"] }], "arrival", "optionIds"],
        [[diet, { questionId: "arrival", text: "x".repeat(201) }], "arrival", "text"],
        [[diet, { questionId: "story", text: "x".repeat(1001) }], "story", "text"],
        [[diet, { questionId: "story", text: "bell\u0007" }], "story", "text"],
        [[{ questionId: "diet", text: "veg", optionIds: ["veg"] }], "diet", "answer"],
        [[{ questionId: "bad id!" }], null, "questionId"],
        [Array.from({ length: 6 }, () => diet), null, "answers"],
      ];
      for (const [value, questionId, field] of answers) {
        await refused(guests.startGuestBooking(request({ answers: value })), "ANSWERS_INVALID", { questionId, field });
      }
      // The longest answers fit.
      const long = await guests.startGuestBooking(request({
        answers: [diet, { questionId: "arrival", text: "x".repeat(200) }, { questionId: "story", text: "Line one\nline two ".repeat(50).slice(0, 1000) }, { questionId: "interests", optionIds: ["tea", "garden", "history"] }],
      }));
      assert.equal(long.status, "HOLD");

      // The web layer's own values are not the guest's mistakes.
      await assert.rejects(() => guests.startGuestBooking(request({ currentConsentVersion: "" })), StoreValidationError);
      await assert.rejects(() => guests.startGuestBooking(request({ holdSeconds: 30 })), StoreValidationError);

      // Nothing refused left a booking behind; error messages carry no personal data.
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM bookings")).rows[0].n, 2);
      const error = await refused(guests.startGuestBooking(request({ guestName: "Secret Sample", guestEmail: "secret@example.com", expectedTotalYen: 1 })), "PRICE_CHANGED");
      assert.doesNotMatch(`${error.message} ${error.stack ?? ""}`, /secret/i);
    });
  });

  it("returns the same booking for the same request and refuses other content under its key", async () => {
    await withSchema(async ({ pool, store, guests, addRule }) => {
      await addRule("tea", rule("sample-am"));
      await addRule("walk", rule("sample-walk-am"));
      const key = randomUUID();
      const first = await guests.startGuestBooking(request({ clientRequestKey: key, guestPhone: " +81 90  1234 5678 ", guestName: " Sample \n Guest ", utm: { utmSource: "newsletter" } }));
      const again = await guests.startGuestBooking(request({ clientRequestKey: key, guestPhone: "+81 90 1234 5678", utm: { utmSource: "newsletter" } }));
      assert.deepEqual(again, first);
      assert.equal(first.checkoutSessionRef, null);

      for (const changed of [
        { adultCount: 2, expectedTotalYen: 8000 },
        { guestName: "Other Guest" },
        { guestEmail: "other@example.com" },
        { note: "Window seat" },
        { occurrenceDate: day(4) },
        { utm: {} },
        { guestLanguage: "JA" as const },
        { answers: [{ questionId: "diet", optionIds: ["none"] }] },
      ] satisfies Partial<StartGuestBookingInput>[]) {
        await refused(guests.startGuestBooking(request({ clientRequestKey: key, guestPhone: "+81 90 1234 5678", utm: { utmSource: "newsletter" }, ...changed })), "REQUEST_MISMATCH");
      }
      const same = request({ clientRequestKey: key, guestPhone: "+81 90 1234 5678", utm: { utmSource: "newsletter" } });

      // A retry gets the booking it already made even after the price, the site's consent version or the seats changed.
      await pool.query("UPDATE experience_products SET unit_amount=5000,version=version+1 WHERE id='tea'");
      await refreshTestPublication(pool, "provider-a", "tea");
      await store.setOccurrenceSalesState(ownerA, "tea", "sample-am", { occurrenceId: occurrenceIdFor("sample-am", day(2)), desiredState: "CLOSED" }, null, randomUUID());
      assert.equal((await guests.startGuestBooking({ ...same, currentConsentVersion: "sample-terms-2026-11" })).publicBookingId, first.publicBookingId);

      await guests.attachCheckoutSession(first.publicBookingId, "cs_test_sample1");
      assert.equal((await guests.startGuestBooking(same)).checkoutSessionRef, "cs_test_sample1");
      await payFor(store, first, 4000, "replay");
      const paid = await guests.startGuestBooking(same);
      assert.equal(paid.status, "CONFIRMED");
      assert.equal(paid.publicBookingId, first.publicBookingId);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM bookings")).rows[0].n, 1);

      // A key is per experience: the same key for the walk is a new booking.
      const walk = await guests.startGuestBooking(walkRequest({ clientRequestKey: key }));
      assert.notEqual(walk.publicBookingId, first.publicBookingId);
      // A plain hold under the guest key prefix is not a guest's request.
      const plainKey = randomUUID();
      await store.createBookingHold({ providerId: "provider-a" }, { productId: "walk", occurrenceId: occurrenceIdFor("sample-walk-am", day(2)), seats: 1, idempotencyKey: `guest-checkout:walk:${plainKey}` });
      await refused(guests.startGuestBooking(walkRequest({ clientRequestKey: plainKey })), "REQUEST_MISMATCH");
    });
  });

  it("limits active holds per guest and experience, and new bookings per guest an hour", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      await addRule("tea", rule("sample-am"));
      await addRule("walk", rule("sample-walk-am"));
      await addRule("kids", rule("sample-kids-am"));

      await guests.startGuestBooking(request({ occurrenceDate: day(2) }));
      await guests.startGuestBooking(request({ occurrenceDate: day(3), guestEmail: "GUEST@example.com" }));
      await refused(guests.startGuestBooking(request({ occurrenceDate: day(4), guestEmail: " Guest@Example.com " })), "HOLD_LIMIT");
      // Each experience counts on its own; five new bookings an hour per address and provider.
      await guests.startGuestBooking(walkRequest({ occurrenceDate: day(2) }));
      await guests.startGuestBooking(walkRequest({ occurrenceDate: day(3) }));
      await guests.startGuestBooking(kidsRequest({ occurrenceDate: day(2) }));
      const limited = await refused(guests.startGuestBooking(kidsRequest({ occurrenceDate: day(3) })), "RATE_LIMITED");
      assert.equal(limited.retryable, true);
      assert.ok(limited.retryAfterSeconds !== null && limited.retryAfterSeconds >= 1 && limited.retryAfterSeconds <= 3600);
      assert.equal((await guests.startGuestBooking(kidsRequest({ occurrenceDate: day(3), guestEmail: "friend@example.com" }))).status, "HOLD");

      // An hour later the address may start bookings again, but its two tea holds are still active.
      await pool.query("ALTER TABLE booking_guests DISABLE TRIGGER booking_guests_protect");
      await pool.query("UPDATE booking_guests SET created_at = created_at - interval '61 minutes'");
      await pool.query("ALTER TABLE booking_guests ENABLE TRIGGER booking_guests_protect");
      assert.equal((await guests.startGuestBooking(kidsRequest({ occurrenceDate: day(3) }))).status, "HOLD");
      await refused(guests.startGuestBooking(request({ occurrenceDate: day(5) })), "HOLD_LIMIT");
      // An expired hold no longer counts.
      await pool.query("ALTER TABLE bookings DISABLE TRIGGER bookings_protect_snapshots");
      await pool.query(
        `UPDATE bookings SET created_at=clock_timestamp()-interval '40 minutes', hold_expires_at=clock_timestamp()-interval '5 minutes'
          WHERE product_id='tea' AND occurrence_id=$1`,
        [occurrenceIdFor("sample-am", day(2))],
      );
      await pool.query("ALTER TABLE bookings ENABLE TRIGGER bookings_protect_snapshots");
      assert.equal((await guests.startGuestBooking(request({ occurrenceDate: day(5) }))).status, "HOLD");

      // Thirty active holds per experience, whoever holds them.
      const active = async () => Number((await pool.query(
        "SELECT count(*)::int AS n FROM bookings WHERE product_id='tea' AND status='HOLD' AND hold_expires_at > clock_timestamp()",
      )).rows[0].n);
      for (let index = await active(); index < 30; index += 1) {
        await guests.startGuestBooking(request({ occurrenceDate: day(10 + Math.floor(index / 5)), guestEmail: `guest-${index}@example.com` }));
      }
      assert.equal(await active(), 30);
      await refused(guests.startGuestBooking(request({ occurrenceDate: day(20), guestEmail: "late@example.com" })), "HOLD_LIMIT");
      assert.equal((await guests.startGuestBooking(walkRequest({ occurrenceDate: day(20), guestEmail: "late@example.com" }))).status, "HOLD");
    });
  });

  it("limits new starts by an app-wide HMAC IP bucket and allows idempotent replays above the cap", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      await addRule("tea", rule("sample-am"));
      await addRule("walk", rule("sample-walk-am"));
      const digest = "a".repeat(64);
      const firstRequest = walkRequest({ occurrenceDate: day(2), guestEmail: "ip-1@example.com", checkoutIpDigest: digest });
      const first = await guests.startGuestBooking(firstRequest);
      for (let index = 2; index <= 5; index += 1) {
        await guests.startGuestBooking(walkRequest({
          occurrenceDate: day(index + 1), guestEmail: `ip-${index}@example.com`, checkoutIpDigest: digest,
        }));
      }

      // A retry of the exact accepted operation is returned before the bucket check, even after the cap.
      const replay = await guests.startGuestBooking({ ...firstRequest, checkoutIpDigest: "b".repeat(64) });
      assert.equal(replay.publicBookingId, first.publicBookingId);
      const retryRequest = walkRequest({ occurrenceDate: day(8), guestEmail: "ip-6@example.com", checkoutIpDigest: digest });
      await assert.rejects(
        guests.startGuestBooking(retryRequest),
        (error: unknown) => {
          assert.ok(error instanceof GuestCheckoutError);
          assert.equal(error.code, "RATE_LIMITED");
          assert.equal(error.rateLimitReason, "checkout-ip-10m");
          assert.ok(error.retryAfterSeconds !== null && error.retryAfterSeconds >= 1 && error.retryAfterSeconds <= 600);
          return true;
        },
      );
      // Simulate Retry-After having elapsed; the same key and body now start one booking.
      await pool.query(
        "UPDATE booking_checkout_ip_buckets SET window_started_at=window_started_at-interval '10 minutes' WHERE ip_digest=$1",
        [digest],
      );
      assert.equal((await guests.startGuestBooking(retryRequest)).status, "HOLD");
      const buckets = await pool.query<{ attempt_count: number }>(
        "SELECT attempt_count FROM booking_checkout_ip_buckets WHERE ip_digest=$1 ORDER BY window_started_at DESC",
        [digest],
      );
      assert.deepEqual(buckets.rows.map((row) => row.attempt_count), [1, 5]);
    });
  });

  it("keeps the provider link's mark (#531) on the booking, apart from another source, and tells a booking without one", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      await addRule("tea", rule("sample-am"));
      // The marks provider-booking-link.ts hands out: utm_source=provider and where the link was placed.
      const viaProvider = await guests.startGuestBooking(request({ guestEmail: "via-provider@example.com", utm: { utmSource: "provider", utmMedium: "qr" } }));
      const viaOther = await guests.startGuestBooking(request({ guestEmail: "via-other@example.com", occurrenceDate: day(3), utm: { utmSource: "niho_instagram", utmMedium: "social" } }));
      const unknown = await guests.startGuestBooking(request({ guestEmail: "unknown@example.com", occurrenceDate: day(4), utm: {} }));
      const marks = await pool.query(
        `SELECT g.guest_email_key AS who, g.utm FROM booking_guests g JOIN bookings b ON b.provider_id = g.provider_id AND b.id = g.booking_id
          WHERE b.public_booking_id = ANY($1::uuid[]) ORDER BY g.guest_email_key`,
        [[viaProvider.publicBookingId, viaOther.publicBookingId, unknown.publicBookingId]],
      );
      assert.deepEqual(marks.rows, [
        { who: "unknown@example.com", utm: {} },
        { who: "via-other@example.com", utm: { utmSource: "niho_instagram", utmMedium: "social" } },
        { who: "via-provider@example.com", utm: { utmSource: "provider", utmMedium: "qr" } },
      ]);
      // The count a per-provider report reads: this product's bookings that came through a provider link.
      const counted = await pool.query("SELECT count(*)::int AS n FROM booking_guests WHERE utm->>'utmSource' = 'provider'");
      assert.equal(counted.rows[0]?.n, 1);
    });
  });

  it("prices children apart, snapshots the breakdown, and confirms payment against the snapshot total", async () => {
    await withSchema(async ({ pool, store, guests, addRule }) => {
      await addRule("tea", rule("sample-am"));
      await addRule("kids", rule("sample-kids-am"));
      const family = await guests.startGuestBooking(request({
        adultCount: 2, childCount: 1, expectedTotalYen: 10_000, guestName: "Sample Parent", guestEmail: "Parent@Example.com",
        guestPhone: "+81 90 1234 5678", guestLanguage: "JA", note: "  Celebrating a birthday  ", utm: { utmSource: "newsletter", utmCampaign: "autumn" },
        answers: [
          { questionId: "diet", optionIds: ["veg"] },
          { questionId: "arrival", text: "  Kamakura  " },
          { questionId: "story", text: "   " },
          { questionId: "interests", optionIds: [] },
        ],
      }));
      assert.deepEqual(
        { ...family, booking: undefined, holdExpiresAt: undefined, publicBookingId: undefined },
        {
          publicBookingId: undefined, status: "HOLD", holdExpiresAt: undefined, totalAmount: 10_000, currency: "JPY",
          stripeConnectAccountRef: "acct_SampleA0001", sellerDisplayName: "Sample Seller A", productTitle: "Synthetic tea ceremony",
          guestEmail: "Parent@Example.com", checkoutSessionRef: null, embedOrigin: null, booking: undefined,
        },
      );
      assert.equal(family.booking.seats, 3);
      assert.equal(family.holdExpiresAt, family.booking.holdExpiresAtUtc);
      // 35 minutes: a Stripe Checkout Session (30 minutes at least, ended 60 s before the hold) still fits
      // when it is created minutes after the hold.
      const holdMilliseconds = Date.parse(family.holdExpiresAt) - Date.parse(family.booking.createdAtUtc);
      assert.ok(Math.abs(holdMilliseconds - 2_100_000) <= 5, String(holdMilliseconds));
      assert.ok(holdMilliseconds - (1_800_000 + 60_000) >= 180_000);
      assert.deepEqual(family.booking.pricingSnapshot, {
        currency: "JPY", unitAmount: 4000, seats: 3, totalAmount: 10_000, paymentRequired: true, cancellationTermsRef: "terms-v1",
        breakdown: { adultCount: 2, childCount: 1, childUnitAmount: 2000, minimumChargeableParticipants: 1 }, cancellationPolicy: "FREE_UNTIL_24H",
        bookingTerms: {
          minimumParticipants: 1, minimumChargeableParticipants: 1, maxPartySize: 6,
          cancellationPolicy: "FREE_UNTIL_24H", cancellationWindowMinutesBeforeStart: 1440, cancellationRefundBasisPoints: 10000, bookingQuestions: QUESTIONS,
          bookingQuestionsFingerprint: nihoFingerprint(QUESTIONS), conditionsVersion: CONDITIONS, minimumAttendance: null,
        },
        platformFee: { supportEnabled: false, basisPoints: 1000, amount: 1000, supportConsentVersion: EXPERIENCE_SUPPORT_CONSENT_VERSION, supportAgreementRevision: 1 },
        // 予約の日時変更 (#720): free cancellation until 24 hours before, and the product's switch has no row (ON).
        guestChange: { allowed: true, maxChanges: 2 },
      });
      assert.equal(family.booking.occurrenceSnapshot.seats, 3);
      const stored = await pool.query(
        `SELECT guest_name, guest_email, guest_email_key, guest_phone, guest_language, note, answers, adult_count, child_count,
                terms_consent_version, conditions_consent_version, utm, checkout_session_ref, pii_erased_at
           FROM booking_guests`,
      );
      assert.deepEqual(stored.rows, [{
        guest_name: "Sample Parent", guest_email: "Parent@Example.com", guest_email_key: "parent@example.com", guest_phone: "+81 90 1234 5678",
        guest_language: "JA", note: "Celebrating a birthday",
        answers: [{ questionId: "diet", optionIds: ["veg"] }, { questionId: "arrival", text: "Kamakura" }],
        adult_count: 2, child_count: 1, terms_consent_version: CONSENT, conditions_consent_version: CONDITIONS,
        utm: { utmSource: "newsletter", utmCampaign: "autumn" }, checkout_session_ref: null, pii_erased_at: null,
      }]);

      const children = await guests.startGuestBooking(kidsRequest({ adultCount: 0, childCount: 2, expectedTotalYen: 3000 }));
      assert.deepEqual(children.booking.pricingSnapshot, {
        currency: "JPY", unitAmount: 2500, seats: 2, totalAmount: 3000, paymentRequired: true, cancellationTermsRef: "terms-v1",
        breakdown: { adultCount: 0, childCount: 2, childUnitAmount: 1500, minimumChargeableParticipants: 1 }, cancellationPolicy: "FREE_UNTIL_48H",
        bookingTerms: {
          minimumParticipants: 1, minimumChargeableParticipants: 1, maxPartySize: 4,
          cancellationPolicy: "FREE_UNTIL_48H", cancellationWindowMinutesBeforeStart: 2880, cancellationRefundBasisPoints: 10000, bookingQuestions: [],
          bookingQuestionsFingerprint: nihoFingerprint([]), conditionsVersion: null, minimumAttendance: null,
        },
        platformFee: { supportEnabled: false, basisPoints: 1000, amount: 300, supportConsentVersion: EXPERIENCE_SUPPORT_CONSENT_VERSION, supportAgreementRevision: 1 },
        guestChange: { allowed: true, maxChanges: 2 },
      });

      // The webhook compares the charge with the snapshot total, not unit price × seats.
      const confirmed = await payFor(store, family, 10_000, "family");
      assert.equal(confirmed.booking.status, "CONFIRMED");
      const ledger = await pool.query("SELECT amount::int AS amount FROM payment_ledger_entries WHERE stripe_event_id='evt_sample_family'");
      assert.equal(ledger.rows[0].amount, 10_000);
      const other = await guests.startGuestBooking(request({ childCount: 1, expectedTotalYen: 6000, guestEmail: "other@example.com" }));
      assert.equal((await payFor(store, other, 8000, "unit-times-seats")).booking.status, "PAYMENT_REVIEW");
      assert.equal((await payFor(store, children, 3000, "children")).booking.status, "CONFIRMED");

      // Outbox and calendar events carry IDs only.
      const events = await pool.query("SELECT payload FROM outbox_messages UNION ALL SELECT payload FROM calendar_outbox_events");
      assert.ok(events.rows.length > 0);
      assert.doesNotMatch(JSON.stringify(events.rows), /example\.com|Sample Parent|Sample Guest|birthday|Kamakura|\+81|newsletter/i);
    });
  });

  it("attaches one Checkout Session to an active guest hold", async () => {
    await withSchema(async ({ pool, store, guests, addRule }) => {
      await addRule("tea", rule("sample-am"));
      const held = await guests.startGuestBooking(request());
      await guests.attachCheckoutSession(held.publicBookingId, "cs_test_sample1");
      await guests.attachCheckoutSession(held.publicBookingId.toUpperCase(), "cs_test_sample1");
      await assert.rejects(() => guests.attachCheckoutSession(held.publicBookingId, "cs_test_sample2"), StoreConflictError);
      assert.deepEqual((await pool.query("SELECT checkout_session_ref FROM booking_guests")).rows, [{ checkout_session_ref: "cs_test_sample1" }]);
      // The database keeps it set once as well.
      await assert.rejects(() => pool.query("UPDATE booking_guests SET checkout_session_ref='cs_other'"), /set once/);
      await assert.rejects(() => pool.query("UPDATE booking_guests SET adult_count=2"), /immutable/);
      await assert.rejects(() => pool.query("UPDATE booking_guests SET guest_name='Changed'"), /only by erasure/);

      await assert.rejects(() => guests.attachCheckoutSession(randomUUID(), "cs_test_sample3"), StoreNotFoundError);
      await assert.rejects(() => guests.attachCheckoutSession("not-a-uuid", "cs_test_sample3"), StoreValidationError);
      await assert.rejects(() => guests.attachCheckoutSession(held.publicBookingId, "cs bad"), StoreValidationError);
      // A hold made without a guest record is not a guest booking.
      const plain = await store.createBookingHold({ providerId: "provider-a" }, { productId: "tea", occurrenceId: occurrenceIdFor("sample-am", day(3)), seats: 1, idempotencyKey: "sample-plain" });
      await assert.rejects(() => guests.attachCheckoutSession(plain.publicBookingId, "cs_test_sample3"), StoreNotFoundError);
      // Paid, or no longer held: too late for a session.
      const paid = await guests.startGuestBooking(request({ guestEmail: "paid@example.com" }));
      await payFor(store, paid, 4000, "paid");
      await assert.rejects(() => guests.attachCheckoutSession(paid.publicBookingId, "cs_test_sample4"), StoreConflictError);
      const late = await guests.startGuestBooking(request({ guestEmail: "late@example.com" }));
      await pool.query("ALTER TABLE bookings DISABLE TRIGGER bookings_protect_snapshots");
      await pool.query("UPDATE bookings SET created_at=clock_timestamp()-interval '40 minutes', hold_expires_at=clock_timestamp()-interval '1 minute' WHERE public_booking_id=$1", [late.publicBookingId]);
      await pool.query("ALTER TABLE bookings ENABLE TRIGGER bookings_protect_snapshots");
      await assert.rejects(() => guests.attachCheckoutSession(late.publicBookingId, "cs_test_sample5"), StoreConflictError);
    });
  });

  it("keeps the guest of a payment under review, and counts a cancelled booking from its cancellation", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      await addRule("tea", rule("sample-am"));
      const review = await guests.startGuestBooking(request({ guestEmail: "review@example.com" }));
      const cancelled = await guests.startGuestBooking(request({ occurrenceDate: day(3), guestEmail: "cancelled@example.com" }));
      await pool.query("ALTER TABLE bookings DISABLE TRIGGER bookings_protect_snapshots");
      await pool.query(
        "UPDATE bookings SET status='PAYMENT_REVIEW', occurrence_snapshot = jsonb_set(occurrence_snapshot, '{endUtc}', to_jsonb('2020-01-01T01:30:00.000Z'::text)) WHERE public_booking_id=$1",
        [review.publicBookingId],
      );
      await pool.query("UPDATE bookings SET status='CANCELLED', cancelled_at=clock_timestamp()-interval '400 days' WHERE public_booking_id=$1", [cancelled.publicBookingId]);
      await pool.query("ALTER TABLE bookings ENABLE TRIGGER bookings_protect_snapshots");

      // A year ago: the review's occurrence ended long before, the cancellation 400 days ago.
      assert.equal(await guests.eraseGuestData({ endedBefore: new Date(Date.now() - 365 * 86_400_000).toISOString() }), 1);
      const rows = await pool.query(
        `SELECT b.public_booking_id::text AS id, g.pii_erased_at IS NOT NULL AS erased
           FROM booking_guests g JOIN bookings b ON b.provider_id=g.provider_id AND b.id=g.booking_id ORDER BY g.booking_id`,
      );
      assert.deepEqual(rows.rows, [{ id: review.publicBookingId, erased: false }, { id: cancelled.publicBookingId, erased: true }]);
    });
  });

  it("erases guest details of occurrences that have ended, once", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      await addRule("tea", rule("sample-am"));
      const pastKey = randomUUID();
      const pastRequest = request({ clientRequestKey: pastKey, guestPhone: "+81 90 1234 5678", note: "Sample note", utm: { utmSource: "newsletter" } });
      const past = await guests.startGuestBooking(pastRequest);
      const upcoming = await guests.startGuestBooking(request({ occurrenceDate: day(3), guestEmail: "upcoming@example.com" }));
      const pastRow = (await pool.query("SELECT provider_id,id FROM bookings WHERE public_booking_id=$1", [past.publicBookingId])).rows[0]!;
      await pool.query("INSERT INTO experience_support_cases (provider_id,booking_id,internal_memo) VALUES ($1,$2,'guest email guest@example.com')", [pastRow.provider_id, pastRow.id]);

      // Nothing has ended yet; an instant in the future does not erase upcoming guests.
      assert.equal(await guests.eraseGuestData({ endedBefore: new Date(Date.now() + 365 * 86_400_000).toISOString() }), 0);
      await pool.query("ALTER TABLE bookings DISABLE TRIGGER bookings_protect_snapshots");
      await pool.query(
        "UPDATE bookings SET occurrence_snapshot = jsonb_set(occurrence_snapshot, '{endUtc}', to_jsonb('2020-01-01T01:30:00.000Z'::text)) WHERE public_booking_id=$1",
        [past.publicBookingId],
      );
      await pool.query("ALTER TABLE bookings ENABLE TRIGGER bookings_protect_snapshots");
      assert.equal(await guests.eraseGuestData({ endedBefore: "2019-12-31T00:00:00.000Z" }), 0);
      assert.equal(await guests.eraseGuestData({ endedBefore: new Date().toISOString() }), 1);
      assert.equal(await guests.eraseGuestData({ endedBefore: new Date().toISOString() }), 0);

      const rows = await pool.query(
        `SELECT b.public_booking_id::text AS id, g.guest_name, g.guest_email, g.guest_email_key, g.guest_phone, g.note, g.answers, g.utm,
                g.pii_erased_at IS NOT NULL AS erased, g.adult_count, g.terms_consent_version
           FROM booking_guests g JOIN bookings b ON b.provider_id=g.provider_id AND b.id=g.booking_id ORDER BY g.booking_id`,
      );
      assert.deepEqual(rows.rows[0], {
        id: past.publicBookingId, guest_name: null, guest_email: null, guest_email_key: null, guest_phone: null, note: null, answers: null, utm: null,
        erased: true, adult_count: 1, terms_consent_version: CONSENT,
      });
      assert.equal(rows.rows[1].id, upcoming.publicBookingId);
      assert.equal(rows.rows[1].guest_email, "upcoming@example.com");
      assert.equal(rows.rows[1].erased, false);
      assert.deepEqual((await pool.query("SELECT internal_memo,revision FROM experience_support_cases WHERE provider_id=$1 AND booking_id=$2", [pastRow.provider_id, pastRow.id])).rows, [{ internal_memo: null, revision: "1" }]);
      // Erased stays erased.
      await assert.rejects(() => pool.query("UPDATE booking_guests SET pii_erased_at=NULL, guest_name='Sample Guest' WHERE pii_erased_at IS NOT NULL"), /stays erased/);
      // A retry of the erased booking's request still names it, without the address.
      const replay = await guests.startGuestBooking(pastRequest);
      assert.equal(replay.publicBookingId, past.publicBookingId);
      assert.equal(replay.guestEmail, null);

      await assert.rejects(() => guests.eraseGuestData({ endedBefore: "yesterday" }), StoreValidationError);
      await assert.rejects(() => guests.eraseGuestData({ endedBefore: new Date().toISOString(), limit: 0 }), StoreValidationError);
    });
  });
  it("gives a hold's seats back once when its Checkout Session ends unpaid (#285 slice 4)", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      await addRule("walk", rule("sample-walk-am", { capacity: 2 }));
      const walkDay = async () => state(occurrence((await guests.listPublicAvailability("sample-walk"))!.occurrences, "sample-walk-am", day(2)));
      const held = await guests.startGuestBooking(walkRequest({ adultCount: 2, expectedTotalYen: 6000 }));
      await guests.attachCheckoutSession(held.publicBookingId, "cs_test_sample1");
      assert.deepEqual(await walkDay(), { bookable: false, seatsLeft: 0, reason: "FULL" });

      assert.deepEqual(await endSession(guests, held, "cs_test_sample1", "expired"), { status: "EXPIRED", released: true, duplicateEvent: false });
      assert.equal(await statusOf(pool, held), "EXPIRED");
      assert.deepEqual(await walkDay(), { bookable: true, seatsLeft: 2, reason: null });
      const recalculated = await pool.query(
        "SELECT count(*)::int AS n FROM calendar_outbox_events WHERE aggregate_id=$1 AND payload->>'cause'='booking_hold_released'",
        [held.booking.occurrenceId],
      );
      assert.equal(recalculated.rows[0].n, 1);

      // Stripe delivers again, or sends the other ending: nothing changes, each event is recorded once.
      assert.deepEqual(await endSession(guests, held, "cs_test_sample1", "expired"), { status: "EXPIRED", released: false, duplicateEvent: true });
      assert.deepEqual(
        await endSession(guests, held, "cs_test_sample1", "failed", { stripeEventType: "checkout.session.async_payment_failed" }),
        { status: "EXPIRED", released: false, duplicateEvent: false },
      );
      const recorded = await pool.query("SELECT event_id, event_type, outcome FROM stripe_webhook_events ORDER BY processed_at, event_id");
      assert.deepEqual(recorded.rows, [
        { event_id: "evt_sample_expired", event_type: "checkout.session.expired", outcome: "EXPIRED" },
        { event_id: "evt_sample_failed", event_type: "checkout.session.async_payment_failed", outcome: "IGNORED" },
      ]);

      // The seats are another guest's to take.
      const next = await guests.startGuestBooking(walkRequest({ adultCount: 2, expectedTotalYen: 6000, guestEmail: "next@example.com" }));
      assert.equal(next.status, "HOLD");
    });
  });

  it("releases nothing for another Session or seller, or a booking no longer held", async () => {
    await withSchema(async ({ pool, store, guests, addRule }) => {
      await addRule("tea", rule("sample-am"));
      const held = await guests.startGuestBooking(request());
      await guests.attachCheckoutSession(held.publicBookingId, "cs_test_sample1");

      // A Session that is not the one recorded: recorded, ignored.
      assert.deepEqual(await endSession(guests, held, "cs_test_other", "other-session"), { status: "HOLD", released: false, duplicateEvent: false });
      // No Session recorded yet (the route failed after Stripe created it): the hold lapses on its own.
      const unattached = await guests.startGuestBooking(request({ guestEmail: "unattached@example.com" }));
      assert.deepEqual(await endSession(guests, unattached, "cs_test_sample2", "unattached"), { status: "HOLD", released: false, duplicateEvent: false });
      // A hold made without a guest record has no Session.
      const plain = await store.createBookingHold({ providerId: "provider-a" }, { productId: "tea", occurrenceId: occurrenceIdFor("sample-am", day(3)), seats: 1, idempotencyKey: "sample-plain" });
      const plainStart = { ...held, publicBookingId: plain.publicBookingId, booking: plain };
      assert.deepEqual(await endSession(guests, plainStart, "cs_test_sample3", "plain"), { status: "HOLD", released: false, duplicateEvent: false });

      // Another seller's account is refused and leaves no record.
      await assert.rejects(() => endSession(guests, held, "cs_test_sample1", "wrong-account", { connectedAccountId: "acct_SampleB0001" }), StoreConflictError);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM stripe_webhook_events WHERE event_id='evt_sample_wrong-account'")).rows[0].n, 0);
      assert.equal(await statusOf(pool, held), "HOLD");

      // Paid, or paid and under review: never touched.
      const paid = await guests.startGuestBooking(request({ guestEmail: "paid@example.com" }));
      await guests.attachCheckoutSession(paid.publicBookingId, "cs_test_sample4");
      await payFor(store, paid, 4000, "paid");
      assert.deepEqual(await endSession(guests, paid, "cs_test_sample4", "paid-expired"), { status: "CONFIRMED", released: false, duplicateEvent: false });
      const review = await guests.startGuestBooking(request({ guestEmail: "review@example.com" }));
      await guests.attachCheckoutSession(review.publicBookingId, "cs_test_sample5");
      await payFor(store, review, 1, "review");
      assert.deepEqual(await endSession(guests, review, "cs_test_sample5", "review-expired"), { status: "PAYMENT_REVIEW", released: false, duplicateEvent: false });

      const outcomes = await pool.query("SELECT event_id, outcome FROM stripe_webhook_events WHERE outcome IN ('EXPIRED','IGNORED') ORDER BY event_id");
      assert.deepEqual(outcomes.rows.map((row) => `${row.event_id}:${row.outcome}`), [
        "evt_sample_other-session:IGNORED", "evt_sample_paid-expired:IGNORED", "evt_sample_plain:IGNORED",
        "evt_sample_review-expired:IGNORED", "evt_sample_unattached:IGNORED",
      ]);

      // An event ID recorded for one booking is not another's; unknown bookings and bad input are refused.
      await assert.rejects(() => endSession(guests, unattached, "cs_test_sample2", "other-session"), StoreConflictError);
      await assert.rejects(() => endSession(guests, { ...held, publicBookingId: randomUUID() }, "cs_test_sample1", "unknown"), StoreNotFoundError);
      await assert.rejects(() => endSession(guests, held, "cs bad", "bad-session"), StoreValidationError);
      await assert.rejects(
        () => endSession(guests, held, "cs_test_sample1", "completed", { stripeEventType: "checkout.session.completed" as "checkout.session.expired" }),
        StoreValidationError,
      );
      await assert.rejects(() => endSession(guests, held, "cs_test_sample1", "bad-time", { eventOccurredAtUtc: "yesterday" }), StoreValidationError);
      for (const start of [held, unattached]) assert.equal(await statusOf(pool, start), "HOLD");
    });
  });

  it("takes a payment that arrives after the release for review, never the seats again", async () => {
    await withSchema(async ({ pool, store, guests, addRule }) => {
      await addRule("walk", rule("sample-walk-am", { capacity: 2 }));
      const walkDay = async () => state(occurrence((await guests.listPublicAvailability("sample-walk"))!.occurrences, "sample-walk-am", day(2)));
      const abandoned = await guests.startGuestBooking(walkRequest({ adultCount: 2, expectedTotalYen: 6000 }));
      await guests.attachCheckoutSession(abandoned.publicBookingId, "cs_test_sample1");
      assert.equal((await endSession(guests, abandoned, "cs_test_sample1", "expired")).released, true);
      const next = await guests.startGuestBooking(walkRequest({ adultCount: 2, expectedTotalYen: 6000, guestEmail: "next@example.com" }));
      assert.deepEqual(await walkDay(), { bookable: false, seatsLeft: 0, reason: "FULL" });

      // The late payment is recorded for review (the refund is #285 slice 7); the next guest keeps the seats.
      const late = await payFor(store, abandoned, 6000, "late");
      assert.deepEqual({ status: late.booking.status, duplicateEvent: late.duplicateEvent }, { status: "PAYMENT_REVIEW", duplicateEvent: false });
      assert.equal(await statusOf(pool, next), "HOLD");
      assert.deepEqual(await walkDay(), { bookable: false, seatsLeft: 0, reason: "FULL" });
      const ledger = await pool.query("SELECT kind, amount::int AS amount FROM payment_ledger_entries WHERE stripe_event_id='evt_sample_late'");
      assert.deepEqual(ledger.rows, [{ kind: "PAYMENT_CAPTURED", amount: 6000 }]);
      const review = await pool.query("SELECT topic FROM outbox_messages WHERE deduplication_key='evt_sample_late'");
      assert.deepEqual(review.rows, [{ topic: "booking.payment_review_required" }]);
      // The guest is told once (#885): one notice row for the booking, keyed by the booking, never by the event.
      const notice = await pool.query("SELECT topic, deduplication_key, aggregate_id FROM outbox_messages WHERE topic='booking.payment_review_notice'");
      assert.equal(notice.rowCount, 1);
      assert.equal(notice.rows[0].deduplication_key, `guest-mail:payment-review:${notice.rows[0].aggregate_id}`);
      // An expiry that arrives after the payment changes nothing.
      assert.deepEqual(await endSession(guests, abandoned, "cs_test_sample1", "expired-again"), { status: "PAYMENT_REVIEW", released: false, duplicateEvent: false });
      assert.equal((await payFor(store, next, 6000, "next")).booking.status, "CONFIRMED");
      const outcomes = await pool.query("SELECT event_id, outcome FROM stripe_webhook_events ORDER BY processed_at, event_id");
      assert.deepEqual(outcomes.rows.map((row) => `${row.event_id}:${row.outcome}`), [
        "evt_sample_expired:EXPIRED", "evt_sample_late:PAYMENT_REVIEW", "evt_sample_expired-again:IGNORED", "evt_sample_next:CONFIRMED",
      ]);
    });
  });

  it("marks the provider's lapsed holds EXPIRED on a new checkout, with seats and hold limits as before", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      await addRule("tea", rule("sample-am"));
      await addRule("walk", rule("sample-walk-am", { capacity: 2 }));
      const walkDay = async () => state(occurrence((await guests.listPublicAvailability("sample-walk"))!.occurrences, "sample-walk-am", day(2)));
      const first = await guests.startGuestBooking(request({ occurrenceDate: day(2) }));
      const second = await guests.startGuestBooking(request({ occurrenceDate: day(3) }));
      const walk = await guests.startGuestBooking(walkRequest({ adultCount: 2, expectedTotalYen: 6000, guestEmail: "walker@example.com" }));
      await refused(guests.startGuestBooking(request({ occurrenceDate: day(4) })), "HOLD_LIMIT");
      assert.deepEqual(await walkDay(), { bookable: false, seatsLeft: 0, reason: "FULL" });

      // Lapsed but still HOLD: stored inventory already leaves them out.
      await lapse(pool, [first, second, walk]);
      assert.deepEqual(await walkDay(), { bookable: true, seatsLeft: 2, reason: null });
      const lapsedHolds = async () => Number((await pool.query(
        "SELECT count(*)::int AS n FROM bookings WHERE status='HOLD' AND hold_expires_at <= clock_timestamp()",
      )).rows[0].n);
      assert.equal(await lapsedHolds(), 3);

      // A request refused after the release rolls it back with its transaction; one that gets through marks them EXPIRED.
      await refused(guests.startGuestBooking(walkRequest({ adultCount: 3, expectedTotalYen: 9000, guestEmail: "party@example.com" })), "FULL", { seatsLeft: 2 });
      assert.equal(await lapsedHolds(), 3);
      const third = await guests.startGuestBooking(request({ occurrenceDate: day(4) }));
      assert.equal(third.status, "HOLD");
      assert.equal(await lapsedHolds(), 0);
      for (const start of [first, second, walk]) assert.equal(await statusOf(pool, start), "EXPIRED");
      const released = await pool.query(
        "SELECT DISTINCT aggregate_id FROM calendar_outbox_events WHERE payload->>'cause'='booking_hold_released' ORDER BY aggregate_id",
      );
      assert.deepEqual(released.rows.map((row) => row.aggregate_id), [first.booking.occurrenceId, second.booking.occurrenceId, walk.booking.occurrenceId].sort());
      assert.equal((await guests.startGuestBooking(walkRequest({ adultCount: 2, expectedTotalYen: 6000, guestEmail: "next@example.com" }))).status, "HOLD");
      // The guest's limit counts its active holds exactly: the new one and one more.
      await guests.startGuestBooking(request({ occurrenceDate: day(5) }));
      await refused(guests.startGuestBooking(request({ occurrenceDate: day(6) })), "HOLD_LIMIT");
      assert.equal(GUEST_BOOKING_LIMITS.lapsedHoldsExpiredPerCheckout, 100);
    });
  });
});

interface HostBooked {
  readonly tea: GuestBookingStart;
  readonly walk: GuestBookingStart;
  readonly held: GuestBookingStart;
  readonly expired: GuestBookingStart;
  readonly review: GuestBookingStart;
  readonly cancelled: GuestBookingStart;
  readonly past: GuestBookingStart;
}

/**
 * One booking of each kind for provider-a: two confirmed on day 2 (10:00 and 14:00), a hold, an abandoned
 * hold, a payment under review (day 4), a cancellation (day 5) and a confirmed walk that took place in 2020.
 */
async function bookForHost({ pool, store, guests, addRule }: Context): Promise<HostBooked> {
  await addRule("tea", rule("sample-am"));
  await addRule("walk", rule("sample-walk-pm", { localStartTime: "14:00" }));
  const tea = await guests.startGuestBooking(request({
    adultCount: 2, childCount: 1, expectedTotalYen: 10000, guestPhone: "+81 90 1234 5678", note: "Sample note",
    answers: [{ questionId: "diet", optionIds: ["veg"] }, { questionId: "interests", optionIds: ["tea", "garden"] }, { questionId: "arrival", text: "Kamakura" }],
  }));
  await payFor(store, tea, 10000, "host-tea");
  const walk = await guests.startGuestBooking(walkRequest({ offerId: "sample-walk-pm", guestEmail: "walker@example.com", guestLanguage: "JA" }));
  await payFor(store, walk, 3000, "host-walk");
  const held = await guests.startGuestBooking(request({ occurrenceDate: day(3), guestEmail: "held@example.com" }));
  const expired = await guests.startGuestBooking(request({ occurrenceDate: day(3), guestEmail: "expired@example.com" }));
  await guests.attachCheckoutSession(expired.publicBookingId, "cs_test_host_expired");
  await endSession(guests, expired, "cs_test_host_expired", "host-expired");
  const review = await guests.startGuestBooking(request({ occurrenceDate: day(4), guestEmail: "review@example.com" }));
  await payFor(store, review, 1, "host-review");
  const cancelled = await guests.startGuestBooking(request({ occurrenceDate: day(5), guestEmail: "cancelled@example.com" }));
  await payFor(store, cancelled, 4000, "host-cancelled");
  const past = await guests.startGuestBooking(walkRequest({ offerId: "sample-walk-pm", occurrenceDate: day(6), guestEmail: "past@example.com" }));
  await payFor(store, past, 3000, "host-past");
  // Cancellation comes with slice 7; until then the test writes it, and moves one occurrence into the past.
  await pool.query("UPDATE bookings SET status='CANCELLED', confirmed_at=NULL, cancelled_at=clock_timestamp() WHERE public_booking_id=$1", [cancelled.publicBookingId]);
  await pool.query("ALTER TABLE bookings DISABLE TRIGGER bookings_protect_snapshots");
  await pool.query(
    `UPDATE bookings SET occurrence_snapshot = occurrence_snapshot || jsonb_build_object(
       'localDate', '2020-01-01', 'startUtc', '2020-01-01T05:00:00.000Z', 'endUtc', '2020-01-01T06:30:00.000Z')
     WHERE public_booking_id=$1`,
    [past.publicBookingId],
  );
  await pool.query("ALTER TABLE bookings ENABLE TRIGGER bookings_protect_snapshots");
  return { tea, walk, held, expired, review, cancelled, past };
}

const ids = (page: { bookings: readonly { publicBookingId: string }[] }) => page.bookings.map((booking) => booking.publicBookingId);

describe("PostgreSQL guest bookings for the host's 予約 (#285 slice 8)", { skip: databaseUrl === undefined }, () => {
  it("lists the OWNER's bookings upcoming first, then past, with the snapshot, fee and answers, and never a hold or an address", async () => {
    await withSchema(async (context) => {
      const { tea, walk, held, expired, review, cancelled, past } = await bookForHost(context);
      const { guests } = context;
      const page = await guests.listGuestBookingsForHost(ownerA);
      assert.deepEqual(ids(page), [tea, walk, review, cancelled, past].map((start) => start.publicBookingId));
      assert.equal(page.nextCursor, null);
      assert.deepEqual(page.bookings.map((booking) => booking.status), ["CONFIRMED", "CONFIRMED", "PAYMENT_REVIEW", "CANCELLED", "CONFIRMED"]);
      assert.ok(!ids(page).includes(held.publicBookingId) && !ids(page).includes(expired.publicBookingId));
      assert.doesNotMatch(JSON.stringify(page), /@|example\.com/);

      const snapshot = tea.booking.occurrenceSnapshot;
      const { paidAtUtc, ...shown } = page.bookings[0]!;
      assert.deepEqual(shown, {
        publicBookingId: tea.publicBookingId, productId: "tea", productTitle: "Synthetic tea ceremony", offerId: "sample-am", status: "CONFIRMED",
        localDate: day(2), localStartTime: "10:00", timeZone: "Asia/Tokyo", startUtc: snapshot.startUtc, endUtc: snapshot.endUtc,
        adultCount: 2, childCount: 1, language: "EN", salesChannel: "SITE",
        guest: {
          name: "Sample Guest", phone: "+81 90 1234 5678", note: "Sample note",
          answers: [
            { questionId: "diet", prompt: "Food needs", text: null, options: [{ id: "veg", label: "Vegetarian" }] },
            { questionId: "interests", prompt: "What interests you?", text: null, options: [{ id: "tea", label: "Tea" }, { id: "garden", label: "Garden" }] },
            { questionId: "arrival", prompt: "Arrival station", text: "Kamakura", options: [] },
          ],
        },
        currency: "JPY", adultUnitAmount: 4000, childUnitAmount: 2000, totalAmount: 10000,
        platformFee: { supportEnabled: false, basisPoints: 1000, amount: 1000, supportConsentVersion: EXPERIENCE_SUPPORT_CONSENT_VERSION, supportAgreementRevision: 1 }, providerAmount: 9000,
        saleConditions: {
          minimumChargeableParticipants: 1, minimumAttendance: null,
          cancellationWindowMinutesBeforeStart: 1440, cancellationRefundBasisPoints: 10000,
        },
        cancellationPolicy: "FREE_UNTIL_24H", bookedAtUtc: tea.booking.createdAtUtc, cancelledAtUtc: null,
        // 取消と返金 (slice 7): nothing cancelled, refunded or asked.
        cancelledBy: null, cancellationReason: null, cancellationNote: null,
        refundedAmount: 0, refundPendingAmount: 0, refundFailed: false, cancellationRequested: false, supportHistory: [],
      });
      assert.match(String(paidAtUtc), /^\d{4}-\d{2}-\d{2}T/);
      assert.deepEqual(
        { language: page.bookings[1]!.language, start: page.bookings[1]!.localStartTime, child: page.bookings[1]!.childUnitAmount, policy: page.bookings[1]!.cancellationPolicy, guest: page.bookings[1]!.guest },
        { language: "JA", start: "14:00", child: null, policy: "NONE", guest: { name: "Sample Guest", phone: null, note: null, answers: [] } },
      );
      // A payment under review and one cancelled after it was paid both say when the money came.
      const [, , underReview, cancellation, earlier] = page.bookings;
      assert.ok(underReview!.paidAtUtc !== null && cancellation!.paidAtUtc !== null && cancellation!.cancelledAtUtc !== null);
      assert.deepEqual({ date: earlier!.localDate, start: earlier!.startUtc }, { date: "2020-01-01", start: "2020-01-01T05:00:00.000Z" });

      // The same booking alone; holds, abandoned holds and unknown IDs are not found.
      assert.deepEqual(await guests.getGuestBookingForHost(ownerA, tea.publicBookingId), page.bookings[0]);
      for (const id of [held.publicBookingId, expired.publicBookingId, randomUUID()]) {
        await assert.rejects(() => guests.getGuestBookingForHost(ownerA, id), StoreNotFoundError);
      }
      await assert.rejects(() => guests.getGuestBookingForHost(ownerA, "not-a-booking"), StoreValidationError);
      assert.equal(await guests.countGuestBookingsForHost(ownerA), 5);
    });
  });

  it("pages with a cursor that keeps its boundary, from the upcoming into the past", async () => {
    await withSchema(async (context) => {
      const { tea, walk, review, cancelled, past } = await bookForHost(context);
      const { guests } = context;
      const all = ids(await guests.listGuestBookingsForHost(ownerA, { limit: 100 }));
      const walked: string[] = [];
      let cursor: string | null = null;
      do {
        const next: Awaited<ReturnType<GuestBookingRepository["listGuestBookingsForHost"]>> = await guests.listGuestBookingsForHost(ownerA, { limit: 1, cursor });
        assert.equal(next.bookings.length, 1);
        walked.push(...ids(next));
        cursor = next.nextCursor;
      } while (cursor !== null);
      assert.deepEqual(walked, all);

      // A page that ends with the last upcoming booking points at the start of the past.
      const upcoming = await guests.listGuestBookingsForHost(ownerA, { limit: 4 });
      assert.deepEqual(ids(upcoming), [tea, walk, review, cancelled].map((start) => start.publicBookingId));
      assert.notEqual(upcoming.nextCursor, null);
      assert.deepEqual(await guests.listGuestBookingsForHost(ownerA, { cursor: upcoming.nextCursor }).then((page) => [ids(page), page.nextCursor]), [[past.publicBookingId], null]);

      // Past `from`, everything is past, the latest first; the cursor keeps that boundary.
      const later = new Date(Date.now() + 400 * 86_400_000).toISOString();
      const first = await guests.listGuestBookingsForHost(ownerA, { from: later, limit: 2 });
      assert.deepEqual(ids(first), [cancelled, review].map((start) => start.publicBookingId));
      const rest = await guests.listGuestBookingsForHost(ownerA, { cursor: first.nextCursor, limit: 10 });
      assert.deepEqual(ids(rest), [walk, tea, past].map((start) => start.publicBookingId));
      assert.equal(rest.nextCursor, null);

      for (const options of [{ limit: 0 }, { limit: 101 }, { cursor: "nope" }, { cursor: Buffer.from("[\"x\",\"PAST\"]").toString("base64url") }, { from: "yesterday" }]) {
        await assert.rejects(() => guests.listGuestBookingsForHost(ownerA, options), StoreValidationError, JSON.stringify(options));
      }
    });
  });

  it("answers a current OWNER or COHOST, but not EDITOR/OPERATOR, and only for that provider", async () => {
    await withSchema(async (context) => {
      const { tea } = await bookForHost(context);
      const { pool, guests } = context;
      assert.ok((await guests.listGuestBookingsForHost(cohostA)).bookings.some((booking) => booking.publicBookingId === tea.publicBookingId));
      assert.equal((await guests.getGuestBookingForHost(cohostA, tea.publicBookingId)).guest?.name, "Sample Guest");
      await assert.rejects(() => guests.getGuestBookingForHost(cohostA, tea.publicBookingId, { ownerOnly: true }), StoreAccessDeniedError);
      assert.equal((await guests.getGuestBookingForHost(ownerA, tea.publicBookingId, { ownerOnly: true })).publicBookingId, tea.publicBookingId);
      assert.ok(await guests.countGuestBookingsForHost(cohostA) > 0);
      const denied = [editorA, viewerA, { ...ownerA, calendarRoleCeiling: "EDITOR" as const }, { ...ownerA, calendarScope: "OPERATOR" as const }, { providerId: "provider-a", actorId: "stranger" }];
      for (const actor of denied) {
        await assert.rejects(() => guests.listGuestBookingsForHost(actor), StoreAccessDeniedError, actor.actorId);
        await assert.rejects(() => guests.getGuestBookingForHost(actor, tea.publicBookingId), StoreAccessDeniedError, actor.actorId);
        await assert.rejects(() => guests.countGuestBookingsForHost(actor), StoreAccessDeniedError, actor.actorId);
      }
      // Another provider's OWNER sees none of them, and not one by its ID.
      assert.deepEqual(await guests.listGuestBookingsForHost(ownerB), { bookings: [], nextCursor: null });
      assert.equal(await guests.countGuestBookingsForHost(ownerB), 0);
      await assert.rejects(() => guests.getGuestBookingForHost(ownerB, tea.publicBookingId), StoreNotFoundError);
      // An OWNER whose membership ended.
      await pool.query("UPDATE provider_memberships SET active=false WHERE member_identity_id='owner-a'");
      await assert.rejects(() => guests.listGuestBookingsForHost(ownerA), StoreAccessDeniedError);
    });
  });

  it("shows a booking whose guest was erased without the guest, and the questions as the terms word them now", async () => {
    await withSchema(async (context) => {
      const { tea, past } = await bookForHost(context);
      const { guests } = context;
      assert.equal(await guests.eraseGuestData({ endedBefore: "2021-01-01T00:00:00.000Z" }), 1);
      const erased = await guests.getGuestBookingForHost(ownerA, past.publicBookingId);
      assert.equal(erased.guest, null);
      assert.deepEqual(
        { title: erased.productTitle, total: erased.totalAmount, providerAmount: erased.providerAmount, adults: erased.adultCount, status: erased.status },
        { title: "Synthetic walk", total: 3000, providerAmount: 2700, adults: 1, status: "CONFIRMED" },
      );

      // The booking keeps the answers; a reworded question shows its new words, a dropped one none.
      await guests.setSaleTerms(ownerA, "tea", {
        ...TEA_TERMS,
        bookingQuestions: [{ ...QUESTIONS[0]!, prompt: "Dietary needs", options: [{ id: "veg", label: "Vegetarian meal" }, { id: "none", label: "None" }] }],
      }, 1);
      assert.deepEqual((await guests.getGuestBookingForHost(ownerA, tea.publicBookingId)).guest?.answers, [
        { questionId: "diet", prompt: "Dietary needs", text: null, options: [{ id: "veg", label: "Vegetarian meal" }] },
        { questionId: "interests", prompt: null, text: null, options: [{ id: "tea", label: null }, { id: "garden", label: null }] },
        { questionId: "arrival", prompt: null, text: "Kamakura", options: [] },
      ]);
    });
  });
});

describe("PostgreSQL guest sessions for the host's ホーム and この回 (#285 slice 8b)", { skip: databaseUrl === undefined }, () => {
  /** bookForHost, a second confirmed guest on the first tea session, and a tea occurrence moved to 15:00 on day 8 before it was booked. */
  async function bookSessions(context: Context) {
    const booked = await bookForHost(context);
    const { store, guests } = context;
    const second = await guests.startGuestBooking(request({ guestEmail: "second@example.com", guestName: "Second Guest" }));
    await payFor(store, second, 4000, "host-second");
    await store.saveOccurrenceOverride(ownerA, "tea", "sample-am", { kind: "RESCHEDULE", occurrenceId: occurrenceIdFor("sample-am", day(8)), localDate: day(8), localStartTime: "15:00" }, null, randomUUID());
    const moved = await guests.startGuestBooking(request({ occurrenceDate: day(8), guestEmail: "moved@example.com" }));
    await payFor(store, moved, 4000, "host-moved");
    return { ...booked, second, moved };
  }

  const key = (productId: string, offerId: string, localDate: string, localStartTime: string) => ({ productId, offerId, localDate, localStartTime });

  it("lists the sessions ahead with who may come, counting payments under review and never a cancellation, a hold or a guest's details", async () => {
    await withSchema(async (context) => {
      const { tea, walk, moved } = await bookSessions(context);
      const { guests } = context;
      const sessions = await guests.listGuestSessionsForHost(ownerA);
      const snapshot = tea.booking.occurrenceSnapshot;
      assert.deepEqual(sessions[0], {
        productId: "tea", productTitle: "Synthetic tea ceremony", offerId: "sample-am", localDate: day(2), localStartTime: "10:00", timeZone: "Asia/Tokyo",
        startUtc: snapshot.startUtc, endUtc: snapshot.endUtc, participants: 4, bookings: 2, paymentReviews: 0,
        confirmedParticipants: 4, minimumAttendance: null,
      });
      assert.deepEqual(sessions.map((session) => [session.productId, session.localDate, session.localStartTime, session.participants, session.bookings, session.paymentReviews]), [
        ["tea", day(2), "10:00", 4, 2, 0],
        ["walk", day(2), "14:00", 1, 1, 0],
        // The payment under review: the guest paid after the hold ended and may come, without a seat.
        ["tea", day(4), "10:00", 1, 1, 1],
        // The occurrence moved before it was booked: its snapshot's day and start, not the rule's 10:00.
        ["tea", day(8), "15:00", 1, 1, 0],
      ]);
      assert.equal(sessions[1]!.startUtc, walk.booking.occurrenceSnapshot.startUtc);
      assert.equal(sessions[3]!.startUtc, moved.booking.occurrenceSnapshot.startUtc);
      assert.doesNotMatch(JSON.stringify(sessions), /@|example\.com|Sample Guest|\+81/);

      // A window and a limit; the past session from 2020 once `from` reaches back to it.
      const window = await guests.listGuestSessionsForHost(ownerA, { from: tokyoLocalToUtc(day(2), "00:00"), to: tokyoLocalToUtc(day(3), "00:00") });
      assert.deepEqual(window.map((session) => session.productId), ["tea", "walk"]);
      assert.deepEqual((await guests.listGuestSessionsForHost(ownerA, { limit: 1 })).map((session) => session.localDate), [day(2)]);
      const all = await guests.listGuestSessionsForHost(ownerA, { from: "2019-12-31T15:00:00.000Z" });
      assert.deepEqual(all[0] && [all[0].productId, all[0].localDate, all[0].localStartTime, all[0].participants], ["walk", "2020-01-01", "14:00", 1]);
      assert.equal(all.length, 5);

      const from = tokyoLocalToUtc(day(2), "00:00");
      for (const options of [{ limit: 0 }, { limit: 101 }, { from: "yesterday" }, { to: "tomorrow" }, { from, to: from }, { from, to: tokyoLocalToUtc(day(1), "00:00") }]) {
        await assert.rejects(() => guests.listGuestSessionsForHost(ownerA, options), StoreValidationError, JSON.stringify(options));
      }
    });
  });

  it("reports the minimum attendance target against confirmed participants only", async () => {
    await withSchema(async ({ guests, addRule, store }) => {
      await addRule("tea", rule("sample-am"));
      await guests.setSaleTerms(ownerA, "tea", { ...TEA_TERMS, minimumAttendance: 3 }, 1);
      const first = await guests.startGuestBooking(request());
      await payFor(store, first, 4000, "minimum-attendance");
      const sessions = await guests.listGuestSessionsForHost(ownerA);
      assert.deepEqual(sessions[0]?.minimumAttendance, { required: 3, confirmed: 1, remaining: 2 });
      assert.equal(sessions[0]?.confirmedParticipants, 1);
      assert.doesNotMatch(JSON.stringify(sessions), /@|example\.com|Sample Guest/);
    });
  });

  it("reads one session's bookings by the snapshot's day and start, in booking order, with the phone and never an address", async () => {
    await withSchema(async (context) => {
      const { tea, second, review, cancelled, held, moved } = await bookSessions(context);
      const { guests } = context;
      const first = await guests.listGuestBookingsForSession(ownerA, key("tea", "sample-am", day(2), "10:00"));
      assert.deepEqual(first.map((booking) => booking.publicBookingId), [tea.publicBookingId, second.publicBookingId]);
      assert.deepEqual(first[0], await guests.getGuestBookingForHost(ownerA, tea.publicBookingId));
      assert.deepEqual(first.map((booking) => [booking.guest?.name, booking.guest?.phone]), [["Sample Guest", "+81 90 1234 5678"], ["Second Guest", null]]);
      assert.doesNotMatch(JSON.stringify(first), /@|example\.com/);

      // Every status a host sees: under review, and cancelled (この回 leaves it out); a hold is not a booking.
      assert.deepEqual((await guests.listGuestBookingsForSession(ownerA, key("tea", "sample-am", day(4), "10:00"))).map((booking) => [booking.publicBookingId, booking.status]), [[review.publicBookingId, "PAYMENT_REVIEW"]]);
      assert.deepEqual((await guests.listGuestBookingsForSession(ownerA, key("tea", "sample-am", day(5), "10:00"))).map((booking) => [booking.publicBookingId, booking.status]), [[cancelled.publicBookingId, "CANCELLED"]]);
      assert.ok(held.booking.occurrenceSnapshot.localDate === day(3));
      assert.deepEqual(await guests.listGuestBookingsForSession(ownerA, key("tea", "sample-am", day(3), "10:00")), []);

      // The moved occurrence is at its snapshot's start; the rule's own start, another offer or experience has none.
      assert.deepEqual((await guests.listGuestBookingsForSession(ownerA, key("tea", "sample-am", day(8), "15:00"))).map((booking) => booking.publicBookingId), [moved.publicBookingId]);
      for (const other of [key("tea", "sample-am", day(8), "10:00"), key("tea", "sample-pm", day(2), "10:00"), key("walk", "sample-am", day(2), "10:00")]) {
        assert.deepEqual(await guests.listGuestBookingsForSession(ownerA, other), [], JSON.stringify(other));
      }

      for (const bad of [key("", "sample-am", day(2), "10:00"), key("tea", "sample am", day(2), "10:00"), key("tea", "sample-am", "2026/11/05", "10:00"), key("tea", "sample-am", day(2), "25:00"), key("tea", "sample-am", day(2), "10:00:00")]) {
        await assert.rejects(() => guests.listGuestBookingsForSession(ownerA, bad), StoreValidationError, JSON.stringify(bad));
      }
    });
  });

  it("answers a current OWNER or COHOST, but not EDITOR/OPERATOR, and only with that provider's sessions", async () => {
    await withSchema(async (context) => {
      await bookSessions(context);
      const { pool, guests } = context;
      const session = key("tea", "sample-am", day(2), "10:00");
      assert.ok((await guests.listGuestSessionsForHost(cohostA)).length > 0);
      assert.ok((await guests.listGuestBookingsForSession(cohostA, session)).length > 0);
      const denied = [editorA, viewerA, { ...ownerA, calendarRoleCeiling: "EDITOR" as const }, { ...ownerA, calendarScope: "OPERATOR" as const }, { providerId: "provider-a", actorId: "stranger" }];
      for (const actor of denied) {
        await assert.rejects(() => guests.listGuestSessionsForHost(actor), StoreAccessDeniedError, actor.actorId);
        await assert.rejects(() => guests.listGuestBookingsForSession(actor, session), StoreAccessDeniedError, actor.actorId);
      }
      assert.deepEqual(await guests.listGuestSessionsForHost(ownerB, { from: "2019-12-31T15:00:00.000Z" }), []);
      assert.deepEqual(await guests.listGuestBookingsForSession(ownerB, session), []);
      await pool.query("UPDATE provider_memberships SET active=false WHERE member_identity_id='owner-a'");
      await assert.rejects(() => guests.listGuestSessionsForHost(ownerA), StoreAccessDeniedError);
      await assert.rejects(() => guests.listGuestBookingsForSession(ownerA, session), StoreAccessDeniedError);
    });
  });

  it("keeps an erased guest's party in the session and shows the booking without the guest", async () => {
    await withSchema(async (context) => {
      const { past } = await bookSessions(context);
      const { guests } = context;
      assert.equal(await guests.eraseGuestData({ endedBefore: "2021-01-01T00:00:00.000Z" }), 1);
      const [session] = await guests.listGuestSessionsForHost(ownerA, { from: "2019-12-31T15:00:00.000Z", to: "2020-01-02T00:00:00.000Z" });
      assert.deepEqual(session && [session.localDate, session.participants, session.bookings], ["2020-01-01", 1, 1]);
      const [erased] = await guests.listGuestBookingsForSession(ownerA, key("walk", "sample-walk-pm", "2020-01-01", "14:00"));
      assert.deepEqual(erased && [erased.publicBookingId, erased.guest, erased.adultCount], [past.publicBookingId, null, 1]);
    });
  });

  it("freezes booking consent, keeps Admin cases private, and reconciles actual fee/refund states", async () => {
    await withSchema(async ({ pool, store, guests, addRule }) => {
      await addRule("tea", rule("sample-am"));
      await guests.setProviderSupportSettings(ownerA, { supportEnabled: true, consentVersion: EXPERIENCE_SUPPORT_CONSENT_VERSION, expectedVersion: 1 });
      const support = new ExperienceSupportRepository(pool);
      const cancellations = new BookingCancellations(pool);
      const messages = new GuestBookingMessages(pool);

      const historical = await guests.startGuestBooking(request({ guestEmail: "historical@example.com" }));
      await payFor(store, historical, 4_000, "support-history");
      await pool.query("ALTER TABLE bookings DISABLE TRIGGER bookings_protect_snapshots");
      await pool.query("UPDATE bookings SET pricing_snapshot=jsonb_set(pricing_snapshot,'{platformFee,supportConsentVersion}',to_jsonb('2025-01-01'::text)) WHERE public_booking_id=$1", [historical.publicBookingId]);
      await pool.query("ALTER TABLE bookings ENABLE TRIGGER bookings_protect_snapshots");
      const caseValue = await support.updateCase({ actorId: "admin-a" }, historical.publicBookingId, {
        commandId: randomUUID(), expectedRevision: 0, assignedAdminUserId: "admin-b", internalMemo: "Private Admin-only note",
      });
      assert.equal(caseValue.internalMemo, "Private Admin-only note");
      assert.deepEqual(caseValue.events.map((event) => event.type).sort(), ["ASSIGNEE_CHANGED", "INTERNAL_MEMO_CHANGED"]);
      const firstNotice = (await support.listNotifications({ actorId: "admin-a" })).find((item) => item.publicBookingId === historical.publicBookingId && item.topic === "BOOKING_RECEIVED");
      assert.ok(firstNotice);
      const contactCommandId = randomUUID();
      assert.deepEqual(await messages.sendSupportMessage({ actorId: "admin-a" }, historical.publicBookingId, { commandId: contactCommandId, message: "NIHO support contact" }), { status: "received", repeated: false });
      assert.deepEqual(await messages.sendSupportMessage({ actorId: "admin-a" }, historical.publicBookingId, { commandId: contactCommandId, message: "NIHO support contact" }), { status: "received", repeated: true });
      assert.equal((await support.listNotifications({ actorId: "admin-a" })).some((item) => item.publicBookingId === historical.publicBookingId && item.topic === "GUEST_MESSAGE"), false);
      const thread = await pool.query("SELECT id FROM guest_question_threads WHERE booking_id=(SELECT id FROM bookings WHERE public_booking_id=$1)", [historical.publicBookingId]);
      assert.ok(thread.rows[0]?.id);
      await pool.query(
        `INSERT INTO guest_question_messages (id,provider_id,thread_id,author,source,body,client_request_key)
         VALUES ($1::uuid,'provider-a',$2::uuid,'GUEST','BOOKING_PAGE','A guest question','notice-key-' || $1::text)`,
        [randomUUID(), thread.rows[0].id],
      );
      assert.equal((await support.listNotifications({ actorId: "admin-a" })).filter((item) => item.publicBookingId === historical.publicBookingId && item.topic === "GUEST_MESSAGE").length, 1);
      await support.markNotificationRead({ actorId: "admin-a" }, firstNotice.id);
      assert.equal((await support.listNotifications({ actorId: "admin-a" })).find((item) => item.id === firstNotice.id)?.read, true);
      assert.equal((await support.listNotifications({ actorId: "admin-b" })).find((item) => item.id === firstNotice.id)?.read, false);

      await cancellations.cancelAsSupport({ actorId: "admin-a" }, historical.publicBookingId, {
        commandId: randomUUID(), reason: "GUEST_REQUEST", note: null, refund: { kind: "FULL" },
      });
      const afterAction = await support.getCase({ actorId: "admin-a" }, historical.publicBookingId);
      assert.equal(afterAction?.internalMemo, "Private Admin-only note");
      assert.ok(afterAction?.events.some((event) => event.type === "SUPPORT_ACTION" && event.action === "SUPPORT_CANCEL" && event.outcome === "CANCELLED"));
      const hostView = await guests.getGuestBookingForHost(ownerA, historical.publicBookingId);
      const hostHistory = hostView.supportHistory ?? [];
      assert.deepEqual(hostHistory.map(({ type }) => type), ["GUEST_CONTACT_SENT", "SUPPORT_ACTION"]);
      assert.deepEqual([hostHistory.at(-1)?.action, hostHistory.at(-1)?.outcome], ["SUPPORT_CANCEL", "CANCELLED"]);
      assert.doesNotMatch(JSON.stringify(hostView.supportHistory), /admin-a|Private Admin-only note|commandId/);

      const legacy = await guests.startGuestBooking(request({ occurrenceDate: day(3), guestEmail: "legacy@example.com" }));
      await payFor(store, legacy, 4_000, "support-legacy-null");
      await pool.query("ALTER TABLE bookings DISABLE TRIGGER bookings_protect_snapshots");
      await pool.query("UPDATE bookings SET pricing_snapshot=pricing_snapshot #- '{platformFee,supportConsentVersion}' #- '{platformFee,supportAgreementRevision}' WHERE public_booking_id=$1", [legacy.publicBookingId]);
      await pool.query("ALTER TABLE bookings ENABLE TRIGGER bookings_protect_snapshots");
      assert.equal(await support.getCase({ actorId: "admin-a" }, legacy.publicBookingId), null);
      await assert.rejects(() => cancellations.cancelAsSupport({ actorId: "admin-a" }, legacy.publicBookingId, {
        commandId: randomUUID(), reason: "GUEST_REQUEST", note: null, refund: { kind: "FULL" },
      }), StoreAccessDeniedError);

      const regular = await guests.startGuestBooking(request({ occurrenceDate: day(4), guestEmail: "settlement@example.com" }));
      await payFor(store, regular, 4_000, "support_settlement");
      const initial = await support.ensureSettlement(regular.publicBookingId);
      assert.deepEqual([initial.supportEnabled, initial.feeRateBasisPoints, initial.estimatedPlatformFee], [true, 1500, 600]);
      const evidence = {
        connectedAccountId: regular.stripeConnectAccountRef, currency: "JPY", grossAmount: 4_000,
        chargeRef: "ch_SampleCharge001", balanceTransactionRef: "txn_SampleBalance001", applicationFeeRef: "fee_SampleFee001",
        feePayer: "ACCOUNT" as const, processingFeeAmount: 360, processingFeeCurrency: "JPY",
        applicationFeeAmount: 600, applicationFeeRefunded: 0, successfulRefundAmount: 0, pendingRefundAmount: 0,
        refunds: [], refundHistoryTruncated: false,
      };
      const estimate = await support.recordStripeEvidence(regular.publicBookingId, evidence);
      assert.equal(estimate.status, "PROCESSING");
      assert.equal(estimate.final, false);
      assert.equal(estimate.compensationAmount, 360);
      const command = await support.prepareCompensation(regular.publicBookingId);
      assert.equal(command?.amount, 360);
      assert.equal(command?.currency, "JPY");
      assert.ok(command);
      await support.markCompensation(command.commandId, { status: "TRANSFERRED", stripeTransferRef: "tr_SampleTransfer001" });
      const settled = await support.recordStripeEvidence(regular.publicBookingId, evidence);
      assert.deepEqual([settled.final, settled.hostNetAfterRefunds, settled.nihoNetAfterProcessing], [true, 3_400, 240]);

      const partial = await support.recordStripeEvidence(regular.publicBookingId, {
        ...evidence, applicationFeeRefunded: 150, successfulRefundAmount: 1_000,
        refunds: [{ stripeRefundRef: "re_SampleRefund001", internalRefundId: null, amount: 1_000, currency: "JPY", status: "succeeded" }],
      });
      assert.deepEqual([partial.final, partial.successfulRefundAmount, partial.hostNetAfterRefunds, partial.nihoNetAfterProcessing], [true, 1_000, 2_550, 90]);
      const pending = await support.recordStripeEvidence(regular.publicBookingId, {
        ...evidence, applicationFeeRefunded: 150, successfulRefundAmount: 1_000, pendingRefundAmount: 500,
        refunds: [
          { stripeRefundRef: "re_SampleRefund001", internalRefundId: null, amount: 1_000, currency: "JPY", status: "succeeded" },
          { stripeRefundRef: "re_SampleRefund002", internalRefundId: null, amount: 500, currency: "JPY", status: "pending" },
        ],
      });
      assert.deepEqual([pending.final, pending.status, pending.pendingRefundAmount], [false, "PROCESSING", 500]);
      const failed = await support.recordStripeEvidence(regular.publicBookingId, {
        ...evidence, applicationFeeRefunded: 150, successfulRefundAmount: 1_000, pendingRefundAmount: 500,
        refunds: [
          { stripeRefundRef: "re_SampleRefund001", internalRefundId: null, amount: 1_000, currency: "JPY", status: "succeeded" },
          { stripeRefundRef: "re_SampleRefund002", internalRefundId: null, amount: 500, currency: "JPY", status: "pending" },
          { stripeRefundRef: "re_SampleRefund003", internalRefundId: null, amount: 100, currency: "JPY", status: "failed" },
        ],
      });
      assert.deepEqual([failed.final, failed.failedRefundCount, failed.status], [false, 1, "PROCESSING"]);

      const fullyRefunded = await guests.startGuestBooking(request({ occurrenceDate: day(5), guestEmail: "full-refund@example.com" }));
      await payFor(store, fullyRefunded, 4_000, "support_full_refund");
      await support.ensureSettlement(fullyRefunded.publicBookingId);
      const fullEvidence = {
        ...evidence, connectedAccountId: fullyRefunded.stripeConnectAccountRef,
        refunds: [{ stripeRefundRef: "re_SampleFullRefund1", internalRefundId: null, amount: 4_000, currency: "JPY", status: "succeeded" as const }],
        successfulRefundAmount: 4_000, applicationFeeRefunded: 600,
      };
      await support.recordStripeEvidence(fullyRefunded.publicBookingId, fullEvidence);
      const fullCommand = await support.prepareCompensation(fullyRefunded.publicBookingId);
      assert.ok(fullCommand);
      await support.markCompensation(fullCommand.commandId, { status: "TRANSFERRED", stripeTransferRef: "tr_SampleTransfer002" });
      const full = await support.recordStripeEvidence(fullyRefunded.publicBookingId, fullEvidence);
      assert.deepEqual([full.final, full.successfulRefundAmount, full.hostNetAfterRefunds, full.nihoNetAfterProcessing], [true, 4_000, 0, -360]);

      const settledBeforeRefund = await guests.startGuestBooking(request({ occurrenceDate: day(6), guestEmail: "settled-refund@example.com" }));
      await payFor(store, settledBeforeRefund, 4_000, "support_settled_refund");
      await support.ensureSettlement(settledBeforeRefund.publicBookingId);
      const appPaidEvidence = {
        ...evidence, connectedAccountId: settledBeforeRefund.stripeConnectAccountRef, feePayer: "APPLICATION" as const,
      };
      const settledBeforeCancellation = await support.recordStripeEvidence(settledBeforeRefund.publicBookingId, appPaidEvidence);
      assert.equal(settledBeforeCancellation.final, true);
      assert.equal(settledBeforeCancellation.status, "SETTLED");
      await cancellations.cancelAsSupport({ actorId: "admin-a" }, settledBeforeRefund.publicBookingId, {
        commandId: randomUUID(), reason: "GUEST_REQUEST", note: null, refund: { kind: "FULL" },
      });
      assert.ok((await support.claimDueSettlements()).includes(settledBeforeRefund.publicBookingId));
    });
  });
});

/** The SITE fingerprint as it was before the sales channel existed (#638), for a request without answers. */
function siteFingerprintBefore638(input: StartGuestBookingInput): string {
  return createHash("sha256").update(JSON.stringify([
    input.offerId, input.occurrenceDate, input.adultCount, input.childCount, input.expectedTotalYen,
    input.bookingQuestionsFingerprint, [], input.termsConsentVersion, input.conditionsConsentVersion ?? null,
    input.guestName, input.guestEmail, null, input.guestLanguage, null,
    ["utmSource", "utmMedium", "utmCampaign", "utmContent"].map((key) => input.utm?.[key as keyof typeof input.utm] ?? null),
  ]), "utf8").digest("hex");
}

async function channelOf(pool: Pool, start: GuestBookingStart): Promise<{ sales_channel: string; embed_origin: string | null; request_fingerprint: string }> {
  const result = await pool.query(
    `SELECT g.sales_channel, g.embed_origin, g.request_fingerprint FROM booking_guests g
       JOIN bookings b ON b.provider_id=g.provider_id AND b.id=g.booking_id WHERE b.public_booking_id=$1`,
    [start.publicBookingId],
  );
  return result.rows[0];
}

describe("PostgreSQL guest bookings made from the widget on the host's site (#638 PR 2)", { skip: databaseUrl === undefined }, () => {
  const ORIGIN = "https://host-site.example.test";

  it("keeps the sales channel and the framing origin, and a SITE booking exactly as before", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      await addRule("walk", rule("sample-walk-am"));
      const siteRequest = walkRequest({ guestEmail: "site@example.com", utm: { utmSource: "newsletter" } });
      const site = await guests.startGuestBooking(siteRequest);
      assert.equal(site.embedOrigin, null);
      assert.deepEqual(await channelOf(pool, site), { sales_channel: "SITE", embed_origin: null, request_fingerprint: siteFingerprintBefore638(siteRequest) });

      const embedRequest = walkRequest({ guestEmail: "embed@example.com", occurrenceDate: day(3), salesChannel: "EMBED", embedOrigin: ORIGIN });
      const embed = await guests.startGuestBooking(embedRequest);
      assert.equal(embed.embedOrigin, ORIGIN);
      const stored = await channelOf(pool, embed);
      assert.deepEqual([stored.sales_channel, stored.embed_origin], ["EMBED", ORIGIN]);
      assert.notEqual(stored.request_fingerprint, siteFingerprintBefore638(embedRequest));

      // An embedded booking whose origin is not known keeps the channel without an origin.
      const unknown = await guests.startGuestBooking(walkRequest({ guestEmail: "unknown@example.com", occurrenceDate: day(4), salesChannel: "EMBED" }));
      assert.equal(unknown.embedOrigin, null);
      assert.deepEqual([(await channelOf(pool, unknown)).sales_channel, (await channelOf(pool, unknown)).embed_origin], ["EMBED", null]);
    });
  });

  it("returns the same booking and origin for the same request, and refuses another channel or origin under its key", async () => {
    await withSchema(async ({ guests, addRule }) => {
      await addRule("walk", rule("sample-walk-am"));
      const key = randomUUID();
      const first = await guests.startGuestBooking(walkRequest({ clientRequestKey: key, salesChannel: "EMBED", embedOrigin: ORIGIN }));
      const again = await guests.startGuestBooking(walkRequest({ clientRequestKey: key, salesChannel: "EMBED", embedOrigin: ORIGIN }));
      assert.deepEqual(again, first);
      assert.equal(again.embedOrigin, ORIGIN);
      for (const changed of [
        { salesChannel: "SITE" as const },
        {},
        { salesChannel: "EMBED" as const, embedOrigin: "https://other-site.example.test" },
        { salesChannel: "EMBED" as const, embedOrigin: null },
      ] satisfies Partial<StartGuestBookingInput>[]) {
        await refused(guests.startGuestBooking(walkRequest({ clientRequestKey: key, ...changed })), "REQUEST_MISMATCH");
      }
      // A SITE booking repeated as embedded is another request too.
      const siteKey = randomUUID();
      const site = await guests.startGuestBooking(walkRequest({ clientRequestKey: siteKey, guestEmail: "site@example.com", occurrenceDate: day(3) }));
      assert.equal((await guests.startGuestBooking(walkRequest({ clientRequestKey: siteKey, guestEmail: "site@example.com", occurrenceDate: day(3) }))).embedOrigin, null);
      await refused(guests.startGuestBooking(walkRequest({ clientRequestKey: siteKey, guestEmail: "site@example.com", occurrenceDate: day(3), salesChannel: "EMBED" })), "REQUEST_MISMATCH");
      assert.equal(site.embedOrigin, null);
    });
  });

  it("refuses an unknown channel, a malformed origin and an origin on a SITE booking", async () => {
    await withSchema(async ({ pool, guests, addRule }) => {
      await addRule("walk", rule("sample-walk-am"));
      await refused(guests.startGuestBooking(walkRequest({ salesChannel: "PARTNER" as never })), "INPUT_INVALID", { field: "salesChannel" });
      await refused(guests.startGuestBooking(walkRequest({ embedOrigin: ORIGIN })), "INPUT_INVALID", { field: "embedOrigin" });
      await refused(guests.startGuestBooking(walkRequest({ salesChannel: "SITE", embedOrigin: ORIGIN })), "INPUT_INVALID", { field: "embedOrigin" });
      for (const origin of [
        "http://host-site.example.test", "https://Host-Site.example.test", "https://host-site.example.test/", "https://host-site.example.test/book?x=1",
        "https://user@host-site.example.test", "https://", "null", `https://${"a".repeat(250)}.test`, 42 as never,
      ]) {
        await refused(guests.startGuestBooking(walkRequest({ salesChannel: "EMBED", embedOrigin: origin })), "INPUT_INVALID", { field: "embedOrigin" });
      }
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM booking_guests")).rows[0].n, 0);
      // The database refuses the same shapes on its own.
      const ok = await guests.startGuestBooking(walkRequest({ salesChannel: "EMBED", embedOrigin: "https://host-site.example.test:8443" }));
      assert.equal(ok.embedOrigin, "https://host-site.example.test:8443");
      await assert.rejects(() => pool.query("UPDATE booking_guests SET embed_origin='https://host-site.example.test/path'"), /booking_guests_embed_origin_check/);
      await assert.rejects(() => pool.query("UPDATE booking_guests SET sales_channel='SITE'"), /booking_guests_embed_origin_check/);
      await assert.rejects(() => pool.query("UPDATE booking_guests SET sales_channel='PARTNER', embed_origin=NULL"), /check/);
    });
  });

  it("finds the return origin by the attached Checkout Session, only for an embedded booking with one", async () => {
    await withSchema(async ({ guests, addRule }) => {
      await addRule("walk", rule("sample-walk-am"));
      const embed = await guests.startGuestBooking(walkRequest({ guestEmail: "embed@example.com", salesChannel: "EMBED", embedOrigin: ORIGIN }));
      assert.equal(await guests.findEmbedReturnOrigin("cs_test_embed1"), null);
      await guests.attachCheckoutSession(embed.publicBookingId, "cs_test_embed1");
      assert.equal(await guests.findEmbedReturnOrigin("cs_test_embed1"), ORIGIN);

      const site = await guests.startGuestBooking(walkRequest({ guestEmail: "site@example.com", occurrenceDate: day(3) }));
      await guests.attachCheckoutSession(site.publicBookingId, "cs_test_site1");
      assert.equal(await guests.findEmbedReturnOrigin("cs_test_site1"), null);
      const noOrigin = await guests.startGuestBooking(walkRequest({ guestEmail: "no-origin@example.com", occurrenceDate: day(4), salesChannel: "EMBED" }));
      await guests.attachCheckoutSession(noOrigin.publicBookingId, "cs_test_noorigin1");
      assert.equal(await guests.findEmbedReturnOrigin("cs_test_noorigin1"), null);

      assert.equal(await guests.findEmbedReturnOrigin("cs_test_unknown"), null);
      for (const malformed of ["", "cs_", "pi_test_embed1", "cs_test-embed1", "cs_test embed1", `cs_${"a".repeat(251)}`, "{CHECKOUT_SESSION_ID}", 7 as never]) {
        assert.equal(await guests.findEmbedReturnOrigin(malformed), null, String(malformed));
      }
    });
  });

  it("returns the origin only right after the request, for a paid booking or an active hold", async () => {
    await withSchema(async ({ pool, store, guests, addRule }) => {
      await addRule("walk", rule("sample-walk-am"));
      const embedded = async (email: string, date: number, session: string) => {
        const start = await guests.startGuestBooking(walkRequest({ guestEmail: email, occurrenceDate: day(date), salesChannel: "EMBED", embedOrigin: ORIGIN }));
        await guests.attachCheckoutSession(start.publicBookingId, session);
        return start;
      };
      const held = await embedded("held@example.com", 2, "cs_test_held");
      assert.equal(await guests.findEmbedReturnOrigin("cs_test_held"), ORIGIN);

      const paid = await embedded("paid@example.com", 3, "cs_test_paid");
      await payFor(store, paid, 3000, "embed-paid");
      assert.equal(await statusOf(pool, paid), "CONFIRMED");
      assert.equal(await guests.findEmbedReturnOrigin("cs_test_paid"), ORIGIN);

      const lapsed = await embedded("lapsed@example.com", 4, "cs_test_lapsed");
      await lapse(pool, [lapsed]);
      assert.equal(await statusOf(pool, lapsed), "HOLD");
      assert.equal(await guests.findEmbedReturnOrigin("cs_test_lapsed"), null);

      const expired = await embedded("expired@example.com", 5, "cs_test_expired");
      await endSession(guests, expired, "cs_test_expired", "embed-expired");
      assert.equal(await statusOf(pool, expired), "EXPIRED");
      assert.equal(await guests.findEmbedReturnOrigin("cs_test_expired"), null);

      const cancelled = await embedded("cancelled@example.com", 6, "cs_test_cancelled");
      await payFor(store, cancelled, 3000, "embed-cancelled");
      await pool.query("UPDATE bookings SET status='CANCELLED', confirmed_at=NULL, cancelled_at=clock_timestamp() WHERE public_booking_id=$1", [cancelled.publicBookingId]);
      assert.equal(await guests.findEmbedReturnOrigin("cs_test_cancelled"), null);

      // An old request has no link, even while it is paid.
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      assert.equal(await guests.findEmbedReturnOrigin("cs_test_paid", { maxAgeSeconds: 1 }), null);
      assert.equal(await guests.findEmbedReturnOrigin("cs_test_paid"), ORIGIN);
      for (const maxAgeSeconds of [0, -1, 1.5, Number.NaN]) {
        await assert.rejects(() => guests.findEmbedReturnOrigin("cs_test_paid", { maxAgeSeconds }), StoreValidationError, String(maxAgeSeconds));
      }
    });
  });

  it("erases the origin with the guest's details and keeps the channel, which the host list shows without the origin", async () => {
    await withSchema(async (context) => {
      const { pool, store, guests, addRule } = context;
      await addRule("walk", rule("sample-walk-am"));
      const embed = await guests.startGuestBooking(walkRequest({ guestEmail: "embed@example.com", salesChannel: "EMBED", embedOrigin: ORIGIN }));
      await guests.attachCheckoutSession(embed.publicBookingId, "cs_test_embed_erase");
      await payFor(store, embed, 3000, "embed-erase");
      const site = await guests.startGuestBooking(walkRequest({ guestEmail: "site@example.com", occurrenceDate: day(3) }));
      await payFor(store, site, 3000, "site-erase");

      const listed = (await guests.listGuestBookingsForHost(ownerA)).bookings;
      assert.deepEqual(
        listed.map((booking) => [booking.publicBookingId, booking.salesChannel]),
        [[embed.publicBookingId, "EMBED"], [site.publicBookingId, "SITE"]],
      );
      assert.equal((await guests.getGuestBookingForHost(ownerA, embed.publicBookingId)).salesChannel, "EMBED");
      assert.ok(!JSON.stringify(listed).includes("host-site.example.test"));

      await pool.query("ALTER TABLE bookings DISABLE TRIGGER bookings_protect_snapshots");
      await pool.query(
        "UPDATE bookings SET occurrence_snapshot = jsonb_set(occurrence_snapshot, '{endUtc}', to_jsonb('2020-01-01T01:30:00.000Z'::text)) WHERE public_booking_id=$1",
        [embed.publicBookingId],
      );
      await pool.query("ALTER TABLE bookings ENABLE TRIGGER bookings_protect_snapshots");
      assert.equal(await guests.eraseGuestData({ endedBefore: new Date().toISOString() }), 1);
      const erased = await channelOf(pool, embed);
      assert.deepEqual([erased.sales_channel, erased.embed_origin], ["EMBED", null]);
      assert.equal(await guests.findEmbedReturnOrigin("cs_test_embed_erase"), null);
      assert.equal((await guests.getGuestBookingForHost(ownerA, embed.publicBookingId)).salesChannel, "EMBED");
      // An erased row cannot take an origin back.
      await assert.rejects(() => pool.query(
        "UPDATE booking_guests SET embed_origin=$1 WHERE pii_erased_at IS NOT NULL", [ORIGIN],
      ), /booking_guests_embed_origin_check/);
    });
  });
});
