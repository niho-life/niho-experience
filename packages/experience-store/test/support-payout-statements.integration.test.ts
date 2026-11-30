import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import type { Pool } from "pg";
import { addLocalDays, type ScheduleRule } from "@niho-experience/experience-domain";
import { BookingCancellations } from "../src/booking-cancellations.ts";
import { StoreAccessDeniedError, StoreConflictError } from "../src/errors.ts";
import { ExperiencePublicationRepository } from "../src/experience-publication.ts";
import { GuestBookingRepository } from "../src/guest-bookings.ts";
import { HostAccounts } from "../src/host-accounts.ts";
import { ProviderNihoSupportSales } from "../src/niho-support-sales.ts";
import { ExperienceStore } from "../src/repository.ts";
import { nextMonth, payoutDueOn, payoutMonthOf } from "../src/support-monthly.ts";
import { SupportPayoutStatements } from "../src/support-payout-statements.ts";
import type { HostActor } from "../src/types.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";
import { seedNotificationAddresses } from "./helpers/notification-address.ts";

/*
 * #507 (4): the monthly reward's ledger on a real schema (migration 0103), synthetic data: one statement per host and Japan-time month with each
 * booking's own line, the 15% rounded down per booking, refunds taken off once, exceptions that stop a month, one immutable send command per
 * statement, one sender per command, and the Transfer kept apart from the bank's arrival. Nothing sends money. Needs TEST_DATABASE_URL.
 */
const databaseUrl = process.env.TEST_DATABASE_URL;
const skip = databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false;
const PLATFORM = "acct_PlatformSynthetic1";
const HOST_ACCOUNT = "acct_HostPayoutSyn01";
const AGREEMENT = "niho-support-synthetic-v1";
const CONSENT = "publication-niho-support-synthetic-v1";
const SELLER = { legalName: "Synthetic NIHO Seller KK", disclosureUrl: "https://travel-stg.example.test/legal", sellerRef: "niho-support-seller-synthetic", platformAccountId: PLATFORM };
const ADMIN = { actorId: "admin-support-payout" } as const;
const CHECKS = { manuscriptReady: true, photosReady: true } as const;
const emptyQuestions = createHash("sha256").update("[]").digest("hex");
const manuscript = {
  lead: "A synthetic lead.", description: "A synthetic description.", facts: { language: "English" },
  highlights: ["A synthetic highlight."], included: ["Synthetic materials"], notIncluded: [],
  knowBeforeYouGo: ["Synthetic guidance."], notSuitableFor: [], timeline: [],
  meetingOverview: "Near a synthetic station.", meetingPointDisclosure: "AFTER_BOOKING", meetingPoint: null,
} as const;
const day = (offset: number) => addLocalDays(new Date(Date.now() + 9 * 60 * 60 * 1_000).toISOString().slice(0, 10), offset);
/** A moment after every month the tests use has ended. */
const LATER = new Date(Date.now() + 400 * 24 * 60 * 60 * 1000);

async function withDb(run: (pool: Pool) => Promise<void>): Promise<void> {
  const db = await createIsolatedDatabase(databaseUrl, "support_payout", { max: 6 });
  try { await run(db.pool); } finally { await db.dispose(); }
}

async function setup(pool: Pool, providerId = "provider-support-payout", ruleOver: Partial<ScheduleRule> = {}) {
  await pool.query("INSERT INTO experience_providers (id) VALUES ($1)", [providerId]);
  await pool.query("INSERT INTO experience_provider_media_state (provider_id) VALUES ($1)", [providerId]);
  const accounts = new HostAccounts(pool);
  const { hostAccountId } = await accounts.provisionHostAccount({ email: `${providerId}@example.test`, nowUtc: new Date().toISOString() });
  await accounts.grantProviderOwner({ providerId, hostAccountId, nowUtc: new Date().toISOString() });
  await seedNotificationAddresses(pool, hostAccountId);
  await pool.query(
    `INSERT INTO experience_provider_public_profiles
       (provider_id,public_display_name,public_display_name_en,provider_kind,consent_version,consented_at,consent_source,consented_by_host_account_id,consented_by_admin_actor_id)
     VALUES ($1,'合成の主催者','Synthetic Host','PERSON','host-terms-synthetic-v1',clock_timestamp(),'OWNER',$2,NULL)`, [providerId, hostAccountId]);
  const actor: HostActor = { providerId, actorId: hostAccountId };
  const publications = new ExperiencePublicationRepository(pool);
  const draft = await publications.createDraft(actor, { slug: `walk-${providerId}`, publicTitle: "Synthetic walk", content: manuscript, currency: "JPY", unitAmount: 10_000 });
  const rule: ScheduleRule = {
    id: "walk-daily", timeZone: "Asia/Tokyo", startsOn: day(-1), localStartTime: "10:00", durationMinutes: 90,
    capacity: 6, bookingCutoffMinutes: 60, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, recurrence: { kind: "DAILY" },
    ...ruleOver,
  };
  await new ExperienceStore(pool).saveScheduleRule(actor, draft.id, rule, null, randomUUID());
  const photoId = randomUUID();
  await publications.addMedia(actor, draft.id, {
    id: photoId, objectKey: `experience-products/${photoId}.jpg`, sourceRefHash: createHash("sha256").update(providerId).digest("hex"),
    width: 640, height: 480, byteSize: 2048, altText: "Synthetic photo", altTextJa: "合成写真", publicCredit: null,
  });
  await pool.query(
    `INSERT INTO experience_product_sale_terms (provider_id,product_id,minimum_participants,max_party_size,cancellation_policy,booking_questions,booking_questions_fingerprint,conditions_version)
     VALUES ($1,$2,1,6,'FREE_UNTIL_24H','[]'::jsonb,$3,NULL)`, [providerId, draft.id, emptyQuestions]);
  await new ProviderNihoSupportSales(pool).choose(actor, draft.id, { commandId: randomUUID(), expectedStateVersion: null, agreementVersion: AGREEMENT, accepted: true, seller: SELLER });
  const current = await publications.getProduct(actor, draft.id);
  await publications.openBooking(actor, draft.id, {
    expectedDraftVersion: current.version, expectedStateVersion: null, consentVersion: CONSENT, checks: CHECKS,
    nihoSupportCheck: { agreementVersion: AGREEMENT, sellerDisplayName: SELLER.legalName, sellerNihoAccountRef: SELLER.sellerRef, accountCheck: { stripeConnectAccountRef: PLATFORM, checkedAtUtc: new Date().toISOString() } },
  });
  return { actor, draft, rule, hostAccountId };
}

let counter = 0;
/** A paid, confirmed booking on the occurrence `offset` days from today. */
async function paidBooking(pool: Pool, slug: string, offerId: string, offset: number, email: string) {
  const guests = new GuestBookingRepository(pool);
  counter += 1;
  const started = await guests.startGuestBooking({
    slug, offerId, occurrenceDate: day(offset), adultCount: 1, childCount: 0, expectedTotalYen: 10_000, bookingQuestionsFingerprint: emptyQuestions, answers: [],
    termsConsentVersion: CONSENT, currentConsentVersion: CONSENT, conditionsConsentVersion: null, salesPlanRevision: 1, guestName: "Synthetic Guest",
    guestEmail: email, guestLanguage: "JA", clientRequestKey: randomUUID(), nihoSupportSalesEnabled: true,
  });
  await guests.attachCheckoutSession(started.publicBookingId, `cs_test_payout_${counter}_${randomUUID().replaceAll("-", "").slice(0, 12)}`);
  await new ExperienceStore(pool).confirmBookingPayment({ providerId: started.booking.providerId }, {
    publicBookingId: started.publicBookingId, connectedAccountId: PLATFORM, stripePaymentRef: `pi_SupportPayout${String(counter).padStart(4, "0")}`,
    stripeEventId: `evt_SupportPayout${String(counter).padStart(4, "0")}`, stripeEventType: "checkout.session.completed", eventOccurredAtUtc: new Date().toISOString(), amount: 10_000, currency: "JPY",
  });
  return started;
}

async function payoutAccount(pool: Pool, providerId: string, hostAccountId: string, ready = true) {
  const id = randomUUID();
  await pool.query("INSERT INTO experience_connect_accounts (id,provider_id,purpose,stripe_account_ref,creation_params,created_by_host_account_id) VALUES ($1,$2,'PAYOUT',$3,'{}'::jsonb,$4)", [id, providerId, HOST_ACCOUNT, hostAccountId]);
  await pool.query(
    `INSERT INTO experience_connect_account_snapshots (connect_account_id,stripe_account_ref,state,payout_ready,details_submitted,payouts_enabled,transfers_active,requirements_hash,read_at)
     VALUES ($1,$2,$3,$4,true,true,true,repeat('a',64),clock_timestamp())`, [id, HOST_ACCOUNT, ready ? "READY" : "VERIFYING", ready]);
}

const localDateOf = async (pool: Pool, publicBookingId: string) => String((await pool.query("SELECT occurrence_snapshot->>'localDate' AS d FROM bookings WHERE public_booking_id=$1::uuid", [publicBookingId])).rows[0]?.d);

describe("a host's month of NIHOサポート 15%", { skip }, () => {
  it("pages actual providers without calculating on read, and keeps a month-end overnight booking pending through its snapshot end", async () => {
    await withDb(async (pool) => {
      const { actor, draft, rule, hostAccountId } = await setup(pool, "provider-support-overnight", { localStartTime: "23:30", durationMinutes: 120 });
      await payoutAccount(pool, actor.providerId, hostAccountId);
      const today = day(0);
      const [year, monthNumber] = today.split("-").map(Number) as [number, number, number];
      const lastDayNextMonth = new Date(Date.UTC(year, monthNumber + 1, 0)).toISOString().slice(0, 10);
      const offset = Math.round((Date.parse(`${lastDayNextMonth}T00:00:00.000Z`) - Date.parse(`${today}T00:00:00.000Z`)) / (24 * 60 * 60 * 1000));
      const booking = await paidBooking(pool, draft.slug, rule.id, offset, "overnight@example.test");
      const payoutMonth = payoutMonthOf(await localDateOf(pool, booking.publicBookingId));
      const monthBoundaryUtc = new Date(`${nextMonth(payoutMonth)}T00:00:00+09:00`);
      const statements = new SupportPayoutStatements(pool);

      const page = await statements.listProvidersForMonth(payoutMonth, { limit: 1, now: monthBoundaryUtc });
      assert.deepEqual(page.items.map((item) => [item.providerId, item.statement, item.bookings[0]?.payoutStatus]), [[actor.providerId, null, "NEEDS_ATTENTION"]], "GET is bounded and does not calculate");
      const pending = await statements.calculate(actor.providerId, payoutMonth, monthBoundaryUtc);
      assert.deepEqual([pending.status, pending.exceptions, pending.lines.length], ["NEEDS_ATTENTION", ["OCCURRENCE_IN_PROGRESS"], 0]);

      const endUtc = String((await pool.query("SELECT occurrence_snapshot->>'endUtc' AS end_utc FROM bookings WHERE public_booking_id=$1::uuid", [booking.publicBookingId])).rows[0]?.end_utc);
      const ready = await statements.calculate(actor.providerId, payoutMonth, new Date(endUtc));
      assert.deepEqual([ready.status, ready.exceptions, ready.lines.length], ["READY", [], 1]);
    });
  });

  it("is calculated per Japan-time month with each booking's line, the 15% rounded down, a refund taken off once, and replaced while open", async () => {
    await withDb(async (pool) => {
      const { actor, draft, rule, hostAccountId } = await setup(pool);
      await payoutAccount(pool, actor.providerId, hostAccountId);
      const statements = new SupportPayoutStatements(pool);
      const a = await paidBooking(pool, draft.slug, rule.id, 3, "a@example.test");
      const b = await paidBooking(pool, draft.slug, rule.id, 3, "b@example.test");
      const month = payoutMonthOf(await localDateOf(pool, a.publicBookingId));
      assert.equal(month, payoutMonthOf(await localDateOf(pool, b.publicBookingId)));

      // The month has not ended yet: nothing is calculated.
      await assert.rejects(statements.calculate(actor.providerId, month, new Date(`${month}T00:00:00.000Z`)), StoreConflictError);

      const first = await statements.calculate(actor.providerId, month, LATER);
      assert.deepEqual([first.status, first.exceptions, first.bookingCount, first.capturedYen, first.nihoYen, first.hostYen, first.dueOn], ["READY", [], 2, 20_000, 3_000, 17_000, payoutDueOn(month)]);
      assert.deepEqual(first.lines.map((line) => [line.capturedYen, line.refundedYen, line.nihoYen, line.hostYen]), [[10_000, 0, 1_500, 8_500], [10_000, 0, 1_500, 8_500]]);

      // The office refunds 2,000 of one booking: the new calculation has it once (NIHO 1,200, host 6,800 for it), and the old lines are replaced.
      const cancellations = new BookingCancellations(pool);
      const preview = await cancellations.previewSupportOperation(ADMIN, { action: "CANCEL", publicBookingId: a.publicBookingId, refund: { kind: "PARTIAL", amount: 2_000 } });
      const cancelled = await cancellations.cancelAsSupport(ADMIN, a.publicBookingId, { commandId: randomUUID(), expectedSnapshot: preview.expectedSnapshot, reason: "GUEST_REQUEST", refund: { kind: "PARTIAL", amount: 2_000 } });
      // Until Stripe confirms it the refund is in progress: the month waits, whole.
      const waiting = await statements.calculate(actor.providerId, month, LATER);
      assert.deepEqual([waiting.status, waiting.exceptions], ["NEEDS_ATTENTION", ["REFUND_IN_PROGRESS"]]);
      assert.equal(waiting.version, first.version + 1);
      await pool.query("UPDATE booking_refunds SET status='SUCCEEDED',stripe_refund_ref='re_SupportPayout001',settled_at=clock_timestamp() WHERE id=$1::uuid", [cancelled.refunds[0]!.refundId]);
      const second =await statements.calculate(actor.providerId, month, LATER);
      assert.deepEqual([second.status, second.refundedYen, second.confirmedYen, second.nihoYen, second.hostYen], ["READY", 2_000, 18_000, 2_700, 15_300]);
      assert.equal(second.nihoYen + second.hostYen, second.confirmedYen);
      const lineOfA = second.lines.find((line) => line.publicBookingId === a.publicBookingId)!;
      assert.deepEqual([lineOfA.refundedYen, lineOfA.nihoYen, lineOfA.hostYen], [2_000, 1_200, 6_800]);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM experience_support_payout_lines")).rows[0]?.n, 2, "replaced, not added");
      // A booking is in one statement, once.
      await assert.rejects(pool.query(
        "INSERT INTO experience_support_payout_lines (statement_id,provider_id,booking_id,local_date,captured_amount,refunded_amount,disputed_amount,confirmed_amount,niho_amount,host_amount) SELECT statement_id,provider_id,booking_id,local_date,captured_amount,0,0,captured_amount,niho_amount,host_amount FROM experience_support_payout_lines WHERE refunded_amount=0 LIMIT 1"), { code: "23505" });
      // The line's own arithmetic is the database's too.
      await assert.rejects(pool.query("UPDATE experience_support_payout_lines SET host_amount=host_amount+1"), /replaced, never edited/);
    });
  });

  it("waits, whole, for a month with no ready payout account, an open dispute or a payment under review, and a month with nothing to pay needs no command", async () => {
    await withDb(async (pool) => {
      const { actor, draft, rule, hostAccountId } = await setup(pool);
      const statements = new SupportPayoutStatements(pool);
      const a = await paidBooking(pool, draft.slug, rule.id, 3, "a@example.test");
      const month = payoutMonthOf(await localDateOf(pool, a.publicBookingId));
      assert.deepEqual((await statements.calculate(actor.providerId, month, LATER)).exceptions, ["NO_PAYOUT_ACCOUNT"]);
      await payoutAccount(pool, actor.providerId, hostAccountId, false);
      assert.deepEqual((await statements.calculate(actor.providerId, month, LATER)).exceptions, ["PAYOUT_ACCOUNT_NOT_READY"]);
      await pool.query("UPDATE experience_connect_account_snapshots SET state='READY',payout_ready=true");
      assert.equal((await statements.calculate(actor.providerId, month, LATER)).status, "READY");
      await pool.query(
        `INSERT INTO managed_booking_disputes (provider_id,booking_id,stripe_dispute_ref,amount,currency,status,stripe_event_id,occurred_at)
         SELECT provider_id,id,'dp_SupportPayout1',10000,'JPY','UNDER_REVIEW','evt_SupportDispute1',clock_timestamp() FROM bookings WHERE public_booking_id=$1::uuid`, [a.publicBookingId]);
      assert.deepEqual((await statements.calculate(actor.providerId, month, LATER)).exceptions, ["DISPUTE_OPEN"]);
      await pool.query("UPDATE managed_booking_disputes SET status='LOST'");
      const lost = await statements.calculate(actor.providerId, month, LATER);
      assert.deepEqual([lost.status, lost.lostDisputeYen, lost.hostYen], ["NOTHING_TO_PAY", 10_000, 0]);
      await assert.rejects(statements.createSendCommand(ADMIN, actor.providerId, month, { commandId: randomUUID(), expectedVersion: lost.version }, LATER), StoreConflictError);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM experience_support_payout_commands")).rows[0]?.n, 0);
    });
  });
});

describe("the send command, the transfer and the arrival", { skip }, () => {
  it("reads the immutable send state and retries only a versioned known-no-send or explicitly authorized unknown", async () => {
    await withDb(async (pool) => {
      const { actor, draft, rule, hostAccountId } = await setup(pool);
      await payoutAccount(pool, actor.providerId, hostAccountId);
      const booking = await paidBooking(pool, draft.slug, rule.id, 3, "retry-authorization@example.test");
      const month = payoutMonthOf(await localDateOf(pool, booking.publicBookingId));
      const statements = new SupportPayoutStatements(pool);
      const statement = await statements.calculate(actor.providerId, month, LATER);
      const { command } = await statements.createSendCommand(ADMIN, actor.providerId, month, { commandId: randomUUID(), expectedVersion: statement.version }, LATER);

      const initial = await statements.readSend(command.id, LATER);
      assert.deepEqual([initial.transfer.status, initial.command.idempotencyKey, initial.command.createdAtUtc, initial.statement.drift],
        ["PENDING", `experience-support-payout:${command.id}`, command.createdAtUtc, []]);
      const first = await statements.beginSend(command.id);
      assert.ok(first);
      await assert.rejects(statements.recordTransfer(command.id, { kind: "NOT_SENT", expectedVersion: first.transfer.version + 1 }), StoreConflictError);
      assert.equal((await statements.recordTransfer(command.id, { kind: "NOT_SENT", expectedVersion: first.transfer.version })).status, "PENDING");

      const second = await statements.beginSend(command.id);
      assert.ok(second);
      const unknown = await statements.recordTransfer(command.id, { kind: "UNKNOWN" });
      await assert.rejects(statements.authorizeRetry(command.id, {
        expectedVersion: unknown.version, idempotencyKey: "experience-support-payout:another", confirmedNoTransfer: true,
      }), StoreConflictError);
      await assert.rejects(statements.authorizeRetry(command.id, {
        expectedVersion: unknown.version + 1, idempotencyKey: command.idempotencyKey, confirmedNoTransfer: true,
      }), StoreConflictError);
      const retried = await statements.authorizeRetry(command.id, {
        expectedVersion: unknown.version, idempotencyKey: command.idempotencyKey, confirmedNoTransfer: true,
      });
      assert.equal(retried.status, "PENDING");
      assert.ok(await statements.beginSend(command.id), "the authorized cohort may use the same immutable command again");
    });
  });

  it("refuses to freeze a statement when a refund was requested or succeeded after calculation", async () => {
    await withDb(async (pool) => {
      const { actor, draft, rule, hostAccountId } = await setup(pool);
      await payoutAccount(pool, actor.providerId, hostAccountId);
      const booking = await paidBooking(pool, draft.slug, rule.id, 3, "refund-after-review@example.test");
      const month = payoutMonthOf(await localDateOf(pool, booking.publicBookingId));
      const statements = new SupportPayoutStatements(pool);
      const before = await statements.calculate(actor.providerId, month, LATER);
      const reviewAt = new Date(`${nextMonth(month)}T03:00:00+09:00`);
      assert.deepEqual((await statements.listProvidersForMonth(month, { now: reviewAt, needsAttention: true })).items, []);
      assert.equal((await statements.listProvidersForMonth(month, { now: LATER, needsAttention: true })).items[0]?.pastDue, true);
      const cancellations = new BookingCancellations(pool);
      const refund = { kind: "PARTIAL" as const, amount: 2_000 };
      const preview = await cancellations.previewSupportOperation(ADMIN, { action: "CANCEL", publicBookingId: booking.publicBookingId, refund });
      const cancellation = await cancellations.cancelAsSupport(ADMIN, booking.publicBookingId, {
        commandId: randomUUID(), expectedSnapshot: preview.expectedSnapshot, reason: "GUEST_REQUEST", refund,
      });
      const attention = await statements.listProvidersForMonth(month, { now: reviewAt, needsAttention: true });
      assert.deepEqual(attention.items.map((item) => [item.providerId, item.statement?.status, item.bookings[0]?.exceptions]),
        [[actor.providerId, "READY", ["REFUND_IN_PROGRESS"]]], "a new refund is exposed even while the saved statement is READY");
      const send = () => statements.createSendCommand(ADMIN, actor.providerId, month, { commandId: randomUUID(), expectedVersion: before.version }, LATER);
      await assert.rejects(send(), /bookings changed after the statement was calculated/);
      await cancellations.recordRefundSubmission(cancellation.refunds[0]!.refundId, { kind: "accepted", stripeRefundRef: "re_SupportRefundAfterReview", status: "succeeded" });
      await assert.rejects(send(), /bookings changed after the statement was calculated/);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM experience_support_payout_commands")).rows[0]?.n, 0);
      const recalculated = await statements.calculate(actor.providerId, month, LATER);
      const refreshed = await statements.createSendCommand(ADMIN, actor.providerId, month, { commandId: randomUUID(), expectedVersion: recalculated.version }, LATER);
      assert.equal(refreshed.command.amountYen, 6_800);
    });
  });

  it("is one immutable command per host and month, answered again for the same statement, and takes only a READY statement at its version", async () => {
    await withDb(async (pool) => {
      const { actor, draft, rule, hostAccountId } = await setup(pool);
      await payoutAccount(pool, actor.providerId, hostAccountId);
      const statements = new SupportPayoutStatements(pool);
      const a = await paidBooking(pool, draft.slug, rule.id, 3, "a@example.test");
      const month = payoutMonthOf(await localDateOf(pool, a.publicBookingId));
      const statement = await statements.calculate(actor.providerId, month, LATER);
      await assert.rejects(statements.createSendCommand(ADMIN, actor.providerId, month, { commandId: randomUUID(), expectedVersion: statement.version + 1 }, LATER), StoreConflictError, "a stale version");
      await assert.rejects(statements.createSendCommand({ actorId: "" }, actor.providerId, month, { commandId: randomUUID(), expectedVersion: statement.version }, LATER));

      const commandId = randomUUID();
      const made = await statements.createSendCommand(ADMIN, actor.providerId, month, { commandId, expectedVersion: statement.version }, LATER);
      assert.equal(made.replayed, false);
      assert.deepEqual([made.command.amountYen, made.command.destinationAccountRef, made.command.idempotencyKey, made.transfer.status], [8_500, HOST_ACCOUNT, `experience-support-payout:${commandId}`, "PENDING"]);
      const again = await statements.createSendCommand(ADMIN, actor.providerId, month, { commandId: randomUUID(), expectedVersion: statement.version }, LATER);
      assert.deepEqual([again.replayed, again.command.id], [true, made.command.id], "one command per month, whoever asks");
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM experience_support_payout_commands")).rows[0]?.n, 1);

      // The command, the statement and its lines never change; the month is frozen.
      await assert.rejects(pool.query("UPDATE experience_support_payout_commands SET amount=1"), /immutable/);
      await assert.rejects(pool.query("DELETE FROM experience_support_payout_commands"), /immutable/);
      await assert.rejects(pool.query("UPDATE experience_support_payout_statements SET host_amount=host_amount"), /immutable/);
      await assert.rejects(pool.query("DELETE FROM experience_support_payout_lines"), /immutable/);
      // A second command for the month: refused (the statement is commanded, so it is no longer READY).
      await assert.rejects(pool.query("INSERT INTO experience_support_payout_commands (id,statement_id,provider_id,payout_month,amount,currency,destination_account_ref,transfer_group,idempotency_key,created_by) SELECT $1::uuid,statement_id,provider_id,payout_month,amount,'JPY',$2::text,'g','k2','a' FROM experience_support_payout_commands", [randomUUID(), HOST_ACCOUNT]), { code: "23514" });
      const frozen = await statements.calculate(actor.providerId, month, LATER);
      assert.deepEqual([frozen.status, frozen.drift, frozen.version], ["COMMANDED", [], statement.version + 1], "frozen: nothing recalculated");
      // A refund after the month was commanded is reported as drift, never netted into a later month or into the frozen lines.
      const preview = await new BookingCancellations(pool).previewSupportOperation(ADMIN, { action: "CANCEL", publicBookingId: a.publicBookingId, refund: { kind: "PARTIAL", amount: 1_000 } });
      const cancelled = await new BookingCancellations(pool).cancelAsSupport(ADMIN, a.publicBookingId, { commandId: randomUUID(), expectedSnapshot: preview.expectedSnapshot, reason: "GUEST_REQUEST", refund: { kind: "PARTIAL", amount: 1_000 } });
      await pool.query("UPDATE booking_refunds SET status='SUCCEEDED',stripe_refund_ref='re_SupportPayout002',settled_at=clock_timestamp() WHERE id=$1::uuid", [cancelled.refunds[0]!.refundId]);
      const drifted =await statements.calculate(actor.providerId, month, LATER);
      assert.deepEqual([drifted.status, drifted.hostYen, drifted.drift], ["COMMANDED", 8_500, [a.publicBookingId]]);
    });
  });

  it("lets exactly one sender take a command, keeps an unknown result apart, and records the Transfer and the bank's arrival separately", async () => {
    await withDb(async (pool) => {
      const { actor, draft, rule, hostAccountId } = await setup(pool);
      await payoutAccount(pool, actor.providerId, hostAccountId);
      const statements = new SupportPayoutStatements(pool);
      const a = await paidBooking(pool, draft.slug, rule.id, 3, "a@example.test");
      const month = payoutMonthOf(await localDateOf(pool, a.publicBookingId));
      const range = { from: new Date(`${month}T00:00:00+09:00`).toISOString(), to: new Date(`${nextMonth(month)}T00:00:00+09:00`).toISOString() };
      const statement = await statements.calculate(actor.providerId, month, LATER);
      const { command } = await statements.createSendCommand(ADMIN, actor.providerId, month, { commandId: randomUUID(), expectedVersion: statement.version }, LATER);

      // Two senders at once: one takes it.
      const taken = await Promise.all([statements.beginSend(command.id), statements.beginSend(command.id)]);
      assert.equal(taken.filter((item) => item !== null).length, 1);
      assert.equal(await statements.beginSend(command.id), null, "not again while submitting");
      const transferInProgress = await new GuestBookingRepository(pool).listSalesForHost(actor, range, ["support"]);
      assert.equal(transferInProgress.platform.entries[0]?.payoutState, "review");
      // The answer is not known (a timeout): the command is not taken again; it waits to be reconciled.
      assert.equal((await statements.recordTransfer(command.id, { kind: "UNKNOWN" })).status, "RESULT_UNKNOWN");
      assert.equal(await statements.beginSend(command.id), null, "an unknown result is reconciled, not re-sent");
      assert.equal(await statements.beginPayout(command.id, (await statements.readSend(command.id)).transfer.version), null, "no payout before a Transfer");
      // Reconciled: Stripe has the Transfer.
      const transferred = await statements.recordTransfer(command.id, { kind: "TRANSFERRED", stripeTransferRef: "tr_SupportPayout01", transferredAtUtc: new Date().toISOString() });
      assert.deepEqual([transferred.status, transferred.stripeTransferRef, transferred.payoutStatus, transferred.payoutArrivedAtUtc], ["TRANSFERRED", "tr_SupportPayout01", null, null]);
      assert.deepEqual(await statements.listEarlierSendIds(nextMonth(month), null, LATER), [command.id], "a Transfer without a bank Payout remains visible after the next month closes");
      // The same answer again is the same state; another Transfer is refused.
      assert.equal((await statements.recordTransfer(command.id, { kind: "TRANSFERRED", stripeTransferRef: "tr_SupportPayout01", transferredAtUtc: new Date().toISOString() })).status, "TRANSFERRED");
      await assert.rejects(statements.recordTransfer(command.id, { kind: "TRANSFERRED", stripeTransferRef: "tr_SupportPayout02", transferredAtUtc: new Date().toISOString() }), StoreConflictError);
      // The host's view says Transferred, not paid into the bank.
      const month1 = (await statements.listForHost(actor))[0]!;
      assert.deepEqual([month1.transfer?.status, month1.transfer?.payoutStatus, month1.transfer?.payoutArrivedAtUtc], ["TRANSFERRED", null, null]);
      // The payout is claimed before Stripe, then its server-authenticated states and the office-confirmed bank arrival are separate evidence.
      const firstClaim = await statements.beginPayout(command.id, transferred.version);
      assert.equal(firstClaim?.payoutStatus, "SUBMITTING");
      const payoutInProgress = await new GuestBookingRepository(pool).listSalesForHost(actor, range, ["support"]);
      assert.equal(payoutInProgress.platform.entries[0]?.payoutState, "review");
      await assert.rejects(statements.releasePayoutClaim(command.id, transferred.version), StoreConflictError);
      const released = await statements.releasePayoutClaim(command.id, firstClaim!.version);
      assert.equal(released.payoutStatus, null);
      const claim = await statements.beginPayout(command.id, released.version);
      assert.equal(claim?.payoutIdempotencyKey, firstClaim?.payoutIdempotencyKey);
      await assert.rejects(pool.query("UPDATE experience_support_payout_transfers SET payout_status='PAID',version=version+1"), /does not move|check constraint/);
      const inTransit = await statements.recordPayoutObservation(command.id, {
        expectedVersion: claim!.version, payoutRef: "po_SupportPayout01", status: "IN_TRANSIT", expectedArrivalAtUtc: "2026-12-16T00:00:00.000Z",
        failureCode: null, observedAtUtc: "2026-12-15T00:00:00.000Z",
      });
      assert.deepEqual(await statements.listEarlierSendIds(nextMonth(month), null, LATER), [command.id]);
      const paid = await statements.recordPayoutObservation(command.id, {
        expectedVersion: inTransit.version, payoutRef: "po_SupportPayout01", status: "PAID", expectedArrivalAtUtc: "2026-12-16T00:00:00.000Z",
        failureCode: null, observedAtUtc: "2026-12-16T00:00:00.000Z",
      });
      assert.equal(paid.payoutArrivedAtUtc, null, "Stripe PAID is expected availability, not confirmed arrival");
      const arrived = await statements.confirmPayoutArrival(ADMIN, command.id, {
        expectedVersion: paid.version, payoutRef: "po_SupportPayout01", arrivedAtUtc: "2026-12-16T01:00:00.000Z", evidenceReference: "office-bank-ledger:synthetic-1",
      });
      assert.equal(arrived.payoutArrivedAtUtc, "2026-12-16T01:00:00.000Z");
      // Stripe documents that a later failure can follow PAID. It keeps the prior paid evidence and cannot be overwritten by a stale PAID read.
      const failed = await statements.recordPayoutObservation(command.id, {
        expectedVersion: arrived.version, payoutRef: "po_SupportPayout01", status: "FAILED", expectedArrivalAtUtc: "2026-12-16T00:00:00.000Z",
        failureCode: "account_closed", observedAtUtc: "2026-12-17T00:00:00.000Z",
      });
      assert.deepEqual([failed.payoutStatus, failed.payoutArrivedAtUtc, failed.payoutStripePaidAtUtc], ["FAILED", "2026-12-16T01:00:00.000Z", "2026-12-16T00:00:00.000Z"]);
      assert.deepEqual(await statements.listEarlierSendIds(nextMonth(month), null, LATER), []);
      await assert.rejects(statements.recordPayoutObservation(command.id, {
        expectedVersion: paid.version, payoutRef: "po_SupportPayout01", status: "PAID", expectedArrivalAtUtc: "2026-12-16T00:00:00.000Z",
        failureCode: null, observedAtUtc: "2026-12-16T00:00:00.000Z",
      }), StoreConflictError, "an old PAID observation cannot overwrite the later failure");
      assert.equal(Number((await pool.query("SELECT count(*)::int AS n FROM experience_support_payout_events WHERE command_id=$1::uuid", [command.id])).rows[0]?.n), 4);
      await assert.rejects(pool.query("UPDATE experience_support_payout_transfers SET status='PENDING',version=version+1"), /does not move/);
      await assert.rejects(pool.query("DELETE FROM experience_support_payout_transfers"), /never deleted/);
    });
  });

  it("shows a host only its own months", async () => {
    await withDb(async (pool) => {
      const one = await setup(pool, "provider-support-payout");
      const two = await setup(pool, "provider-support-payout-b");
      await payoutAccount(pool, one.actor.providerId, one.hostAccountId);
      const statements = new SupportPayoutStatements(pool);
      const a = await paidBooking(pool, one.draft.slug, one.rule.id, 3, "a@example.test");
      await statements.calculate(one.actor.providerId, payoutMonthOf(await localDateOf(pool, a.publicBookingId)), LATER);
      assert.equal((await statements.listForHost(one.actor)).length, 1);
      assert.deepEqual(await statements.listForHost(two.actor), []);
      const month = payoutMonthOf(await localDateOf(pool, a.publicBookingId));
      const range = { from: new Date(`${month}T00:00:00+09:00`).toISOString(), to: new Date(`${nextMonth(month)}T00:00:00+09:00`).toISOString() };
      const overview = await new GuestBookingRepository(pool).listSalesForHost(one.actor, range, ["support"]);
      const [sale] = overview.platform.entries;
      assert.equal(sale?.publicBookingId, a.publicBookingId);
      assert.equal(sale?.dueOn, payoutDueOn(month));
      assert.equal(sale?.providerAmount, (await statements.listForHost(one.actor))[0]?.lines[0]?.hostYen);
      assert.equal(sale?.estimated, false);
      assert.deepEqual(overview.entries, []);
      await assert.rejects(statements.listForHost({ providerId: one.actor.providerId, actorId: two.actor.actorId }), StoreAccessDeniedError);
    });
  });
});
