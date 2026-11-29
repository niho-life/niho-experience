import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import type { Pool } from "pg";
import { addLocalDays, type ScheduleRule } from "@niho-experience/experience-domain";
import { GuestBookingAccess } from "../src/booking-access.ts";
import { BookingCancellations } from "../src/booking-cancellations.ts";
import { GuestBookingMessages } from "../src/booking-messages.ts";
import { StoreConflictError, StoreNotFoundError } from "../src/errors.ts";
import { ExperiencePublicationRepository } from "../src/experience-publication.ts";
import { GuestBookingRepository, type StartGuestBookingInput } from "../src/guest-bookings.ts";
import { GuestQuestionRepository } from "../src/guest-questions.ts";
import { HostAccounts } from "../src/host-accounts.ts";
import { ProviderNihoSupportSales } from "../src/niho-support-sales.ts";
import { OfficeThreads } from "../src/office-threads.ts";
import { ExperienceStore } from "../src/repository.ts";
import type { HostActor } from "../src/types.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";
import { seedNotificationAddresses } from "./helpers/notification-address.ts";

/*
 * #507 (3): who answers what on NIHOサポート 15%. A pre-booking question goes to the plan's party when it is written and stays there; a booking's
 * messages follow its own snapshot; the host neither sees, answers nor is told of the office's threads, and cannot cancel or refund a support
 * booking; the office reads and answers them. Real schema, synthetic data. Needs TEST_DATABASE_URL (skipped without it).
 */
const databaseUrl = process.env.TEST_DATABASE_URL;
const skip = databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false;
const PLATFORM = "acct_PlatformSynthetic1";
const AGREEMENT = "niho-support-synthetic-v1";
const CONSENT = "publication-niho-support-synthetic-v1";
const SELLER = { legalName: "Synthetic NIHO Seller KK", disclosureUrl: "https://travel-stg.example.test/legal", sellerRef: "niho-support-seller-synthetic", platformAccountId: PLATFORM };
const CHECKS = { manuscriptReady: true, photosReady: true } as const;
const ADMIN = { actorId: "admin-niho-support-routing" } as const;
const emptyQuestions = createHash("sha256").update("[]").digest("hex");
const manuscript = {
  lead: "A synthetic lead.", description: "A synthetic description.", facts: { language: "English" },
  highlights: ["A synthetic highlight."], included: ["Synthetic materials"], notIncluded: [],
  knowBeforeYouGo: ["Synthetic guidance."], notSuitableFor: [], timeline: [],
  meetingOverview: "Near a synthetic station.", meetingPointDisclosure: "AFTER_BOOKING", meetingPoint: null,
} as const;
const day = (offset: number) => addLocalDays(new Date(Date.now() + 9 * 60 * 60 * 1_000).toISOString().slice(0, 10), offset);

async function withDb(run: (pool: Pool) => Promise<void>): Promise<void> {
  const db = await createIsolatedDatabase(databaseUrl, "niho_support_routing", { max: 6 });
  try { await run(db.pool); } finally { await db.dispose(); }
}

async function owner(pool: Pool, providerId: string, email: string): Promise<HostActor> {
  await pool.query("INSERT INTO experience_providers (id) VALUES ($1) ON CONFLICT DO NOTHING", [providerId]);
  await pool.query("INSERT INTO experience_provider_media_state (provider_id) VALUES ($1) ON CONFLICT DO NOTHING", [providerId]);
  const accounts = new HostAccounts(pool);
  const { hostAccountId } = await accounts.provisionHostAccount({ email, nowUtc: new Date().toISOString() });
  assert.equal((await accounts.grantProviderOwner({ providerId, hostAccountId, nowUtc: new Date().toISOString() })).kind, "granted");
  await seedNotificationAddresses(pool, hostAccountId);
  await pool.query(
    `INSERT INTO experience_provider_public_profiles
       (provider_id,public_display_name,public_display_name_en,provider_kind,consent_version,consented_at,consent_source,consented_by_host_account_id,consented_by_admin_actor_id)
     VALUES ($1,'合成の主催者','Synthetic Host','PERSON','host-terms-synthetic-v1',clock_timestamp(),'OWNER',$2,NULL) ON CONFLICT DO NOTHING`,
    [providerId, hostAccountId]);
  return { providerId, actorId: hostAccountId };
}

/** An open product on NIHO support (when `support`), or one with no sales plan at all (the host-handled baseline). */
async function product(pool: Pool, actor: HostActor, slug: string, support: boolean) {
  const publications = new ExperiencePublicationRepository(pool);
  const draft = await publications.createDraft(actor, { slug, publicTitle: `Synthetic ${slug}`, content: manuscript, currency: "JPY", unitAmount: 10_000 });
  const rule: ScheduleRule = {
    id: `${slug}-daily`, timeZone: "Asia/Tokyo", startsOn: day(-1), localStartTime: "10:00", durationMinutes: 90,
    capacity: 6, bookingCutoffMinutes: 60, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, recurrence: { kind: "DAILY" },
  };
  await new ExperienceStore(pool).saveScheduleRule(actor, draft.id, rule, null, randomUUID());
  const photoId = randomUUID();
  await publications.addMedia(actor, draft.id, {
    id: photoId, objectKey: `experience-products/${photoId}.jpg`, sourceRefHash: createHash("sha256").update(slug).digest("hex"),
    width: 640, height: 480, byteSize: 2048, altText: "Synthetic photo", altTextJa: "合成写真", publicCredit: null,
  });
  await pool.query(
    `INSERT INTO experience_product_sale_terms (provider_id,product_id,minimum_participants,max_party_size,cancellation_policy,booking_questions,booking_questions_fingerprint,conditions_version)
     VALUES ($1,$2,1,6,'FREE_UNTIL_24H','[]'::jsonb,$3,NULL)`, [actor.providerId, draft.id, emptyQuestions]);
  if (support) {
    await new ProviderNihoSupportSales(pool).choose(actor, draft.id, { commandId: randomUUID(), expectedStateVersion: null, agreementVersion: AGREEMENT, accepted: true, seller: SELLER });
    const current = await publications.getProduct(actor, draft.id);
    await publications.openBooking(actor, draft.id, {
      expectedDraftVersion: current.version, expectedStateVersion: null, consentVersion: CONSENT, checks: CHECKS,
      nihoSupportCheck: { agreementVersion: AGREEMENT, sellerDisplayName: SELLER.legalName, sellerNihoAccountRef: SELLER.sellerRef, accountCheck: { stripeConnectAccountRef: PLATFORM, checkedAtUtc: new Date().toISOString() } },
    });
  } else {
    await pool.query(
      `UPDATE experience_products SET status='PUBLISHED', seller_niho_account_ref='synthetic-host-seller',
              stripe_connect_account_ref='acct_SyntheticHost1', seller_display_name='Synthetic Host'
        WHERE provider_id=$1 AND id=$2`, [actor.providerId, draft.id],
    );
  }
  return { draft, rule };
}

const question = (slug: string, over: Record<string, unknown> = {}) => ({
  productSlug: slug, topic: "FOOD" as const, message: "Is there a vegetarian option?", guestName: "Sample Guest", guestEmail: "guest@example.com", clientRequestKey: randomUUID(), ...over,
});
const hostPushes = async (pool: Pool) => (await pool.query("SELECT count(*)::int AS n FROM outbox_messages WHERE topic LIKE 'host.%' AND aggregate_type='guest_question_thread'")).rows[0]?.n as number;

/** A paid, confirmed booking on NIHO support, made as the public checkout does. */
async function confirmedSupportBooking(pool: Pool, slug: string, offerId: string) {
  const guests = new GuestBookingRepository(pool);
  const started = await guests.startGuestBooking({
    slug, offerId, occurrenceDate: day(3), adultCount: 1, childCount: 0, expectedTotalYen: 10_000, bookingQuestionsFingerprint: emptyQuestions, answers: [],
    termsConsentVersion: CONSENT, currentConsentVersion: CONSENT, conditionsConsentVersion: null, salesPlanRevision: 1, guestName: "Synthetic Guest",
    guestEmail: "support-guest@example.test", guestLanguage: "JA", clientRequestKey: randomUUID(), nihoSupportSalesEnabled: true,
  } satisfies StartGuestBookingInput);
  await guests.attachCheckoutSession(started.publicBookingId, `cs_test_${randomUUID().replaceAll("-", "").slice(0, 20)}`);
  await new ExperienceStore(pool).confirmBookingPayment({ providerId: started.booking.providerId }, {
    publicBookingId: started.publicBookingId, connectedAccountId: PLATFORM, stripePaymentRef: "pi_NihoSupportRoute1",
    stripeEventId: "evt_NihoSupportRoute1", stripeEventType: "checkout.session.completed", eventOccurredAtUtc: new Date().toISOString(), amount: 10_000, currency: "JPY",
  });
  return started;
}

describe("pre-booking questions on NIHO support", { skip }, () => {
  it("go to the office when the product is on that plan, stay there, and are neither seen, answered nor pushed to the host; a host-handled product is as before", async () => {
    await withDb(async (pool) => {
      const actor = await owner(pool, "provider-routing-a", "routing-owner-a@example.test");
      const questions = new GuestQuestionRepository(pool);
      const office = new OfficeThreads(pool);
      await product(pool, actor, "support-walk", true);
      assert.equal(await questions.questionsOpen("support-walk"), true);
      await questions.submitQuestion(question("support-walk"));
      const thread = (await pool.query("SELECT id,handler,needs_reply FROM guest_question_threads WHERE product_id IS NOT NULL")).rows[0]!;
      assert.deepEqual([thread.handler, thread.needs_reply], ["OFFICE", true]);
      assert.equal(await hostPushes(pool), 0, "no push or mail to the host");
      // The host: nothing in the list, the count, a read, a mark-read or a reply.
      assert.deepEqual((await questions.listThreads(actor)).threads, []);
      assert.equal(await questions.countThreads(actor), 0);
      await assert.rejects(questions.getThread(actor, thread.id), StoreNotFoundError);
      await assert.rejects(questions.markThreadRead(actor, thread.id), StoreNotFoundError);
      await assert.rejects(questions.resolveThread(actor, thread.id, randomUUID(), null), StoreNotFoundError);
      await assert.rejects(questions.reply(actor, thread.id, { english: "Yes", japanese: null, commandId: randomUUID() }), StoreNotFoundError);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM guest_question_messages WHERE author='HOST'")).rows[0]?.n, 0);
      // The office: reads it, answers it (once per command), and it leaves the inbox.
      assert.deepEqual((await office.inbox()).map((row) => [row.threadId, row.kind, row.needsReply]), [[thread.id, "QUESTION", true]]);
      const read = await office.get(thread.id);
      assert.deepEqual(read.messages.map((message) => [message.author, message.body]), [["GUEST", "Is there a vegetarian option?"]]);
      const commandId = randomUUID();
      assert.deepEqual(await office.replyToQuestion(ADMIN, thread.id, { commandId, message: "Yes, we can." }), { repeated: false });
      assert.deepEqual(await office.replyToQuestion(ADMIN, thread.id, { commandId, message: "Yes, we can." }), { repeated: true });
      await assert.rejects(office.replyToQuestion(ADMIN, thread.id, { commandId, message: "Another answer" }), StoreConflictError);
      assert.deepEqual(await office.inbox(), []);
      assert.equal((await pool.query("SELECT delivery_status FROM guest_question_messages WHERE author='SUPPORT'")).rows[0]?.delivery_status, "PENDING", "queued for the guest's mail");
      const [delivery] = await questions.claimReplyDeliveries({ limit: 1, leaseSeconds: 30, linkTtlDays: 7 });
      assert.equal(delivery?.kind, "QUESTION");
      assert.deepEqual((await questions.openReplyLink(delivery.replyToken))?.messages.map(({ from, body }) => ({ from, body })), [
        { from: "guest", body: "Is there a vegetarian option?" }, { from: "support", body: "Yes, we can." },
      ]);

      // A later plan switch does not move a thread that already exists: its handler is fixed (migration 0102).
      await assert.rejects(pool.query("UPDATE guest_question_threads SET handler='HOST' WHERE id=$1", [thread.id]), /fixed when it is created/);

      // A product with no plan stays the host's: its thread is listed, pushed and answered by the host, and the office never reads it.
      const other = await owner(pool, "provider-routing-b", "routing-owner-b@example.test");
      await product(pool, other, "host-walk", false);
      await questions.submitQuestion(question("host-walk", { guestEmail: "other@example.com" }));
      const hostThread = (await pool.query("SELECT id,handler FROM guest_question_threads WHERE product_id='host-walk' OR provider_id='provider-routing-b'")).rows[0]!;
      assert.equal(hostThread.handler, "HOST");
      assert.equal((await questions.listThreads(other)).threads.length, 1);
      assert.ok(await hostPushes(pool) > 0);
      assert.equal((await questions.reply(other, hostThread.id, { english: "Yes", japanese: null, commandId: randomUUID() })).author, "HOST");
      await assert.rejects(office.get(hostThread.id), StoreNotFoundError);
      await assert.rejects(office.replyToQuestion(ADMIN, hostThread.id, { commandId: randomUUID(), message: "x" }), StoreNotFoundError);
      // Another host (or the same host's other provider) can never read the first host's office thread either.
      await assert.rejects(questions.getThread(other, thread.id), StoreNotFoundError);
    });
  });
});

describe("a booking on NIHO support: messages, cancellation, refunds", { skip }, () => {
  it("routes the guest's messages to the office from the booking's snapshot, tells the host nothing, and lets only the office answer, cancel and refund", async () => {
    await withDb(async (pool) => {
      const actor = await owner(pool, "provider-routing-c", "routing-owner-c@example.test");
      const { draft, rule } = await product(pool, actor, "support-booking", true);
      const questions = new GuestQuestionRepository(pool);
      const booking = await confirmedSupportBooking(pool, draft.slug, rule.id);
      const bookingMessages = new GuestBookingMessages(pool);

      // The host cannot open or start the booking's thread, nor cancel it.
      await assert.rejects(questions.findBookingThread(actor, booking.publicBookingId), StoreNotFoundError);
      await assert.rejects(questions.replyToBooking(actor, booking.publicBookingId, { english: "Hello", japanese: null, commandId: randomUUID() }), StoreNotFoundError);
      const cancellations = new BookingCancellations(pool);
      const hostCancel = await cancellations.cancelAsHost(actor, booking.publicBookingId, { commandId: randomUUID(), reason: "HOST_UNAVAILABLE" as never });
      assert.equal(hostCancel.outcome, "NOT_CANCELLABLE");
      assert.equal((await pool.query("SELECT status FROM bookings WHERE public_booking_id=$1::uuid", [booking.publicBookingId])).rows[0]?.status, "CONFIRMED");
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM booking_refunds")).rows[0]?.n, 0, "no refund by the host");
      const session = { productId: draft.id, offerId: rule.id, localDate: day(3), localStartTime: "10:00" };
      assert.equal((await cancellations.cancelSessionAsHost(actor, session, { commandId: randomUUID(), reason: "HOST_UNAVAILABLE" as never })).outcome, "NOT_CANCELLABLE");
      assert.equal((await pool.query("SELECT status FROM bookings WHERE public_booking_id=$1::uuid", [booking.publicBookingId])).rows[0]?.status, "CONFIRMED", "the session is not called off by the host");

      // The guest writes on the booking page (its own session): the thread is the office's, and the host hears nothing.
      const sessionId = await guestSession(pool, booking.publicBookingId);
      const pushesBefore = await hostPushes(pool);
      assert.deepEqual(await bookingMessages.sendMessage(sessionId, booking.publicBookingId, { message: "Where do we meet?", clientRequestKey: "route-key-0001" }), { status: "received", repeated: false });
      const thread = (await pool.query("SELECT id,handler,needs_reply FROM guest_question_threads WHERE booking_id IS NOT NULL")).rows[0]!;
      assert.deepEqual([thread.handler, thread.needs_reply], ["OFFICE", true]);
      assert.equal(await hostPushes(pool), pushesBefore, "no push or mail to the host");
      assert.deepEqual((await questions.listThreads(actor)).threads, []);
      await assert.rejects(questions.reply(actor, thread.id, { english: "Hi", japanese: null, commandId: randomUUID() }), StoreNotFoundError);
      assert.equal((await questions.listThreads(actor, { kind: "BOOKING" })).threads.length, 0);

      // The office reads it and answers with the booking's support message; the guest's page shows it as support's.
      const office = new OfficeThreads(pool);
      assert.deepEqual((await office.inbox()).map((row) => [row.kind, row.publicBookingId]), [["BOOKING", booking.publicBookingId]]);
      await assert.rejects(office.replyToQuestion(ADMIN, thread.id, { commandId: randomUUID(), message: "x" }), StoreConflictError, "a booking's thread has its own support message");
      await bookingMessages.sendSupportMessage(ADMIN, booking.publicBookingId, { commandId: randomUUID(), message: "We meet at the station." });
      assert.deepEqual((await bookingMessages.readConversation(sessionId, booking.publicBookingId))?.messages.map((message) => [message.from, message.body]),
        [["guest", "Where do we meet?"], ["support", "We meet at the station."]]);
      assert.deepEqual(await office.inbox(), []);

      // The office cancels with a refund to the platform payment; nobody else can.
      const preview = await cancellations.previewSupportOperation(ADMIN, { action: "CANCEL", publicBookingId: booking.publicBookingId, refund: { kind: "FULL" } });
      const cancelled = await cancellations.cancelAsSupport(ADMIN, booking.publicBookingId, { commandId: randomUUID(), expectedSnapshot: preview.expectedSnapshot, reason: "GUEST_REQUEST", refund: { kind: "FULL" } });
      assert.equal(cancelled.outcome, "CANCELLED");
      assert.deepEqual([cancelled.refunds[0]?.chargeMode, cancelled.refunds[0]?.refundApplicationFee], ["PLATFORM", false]);
      await assert.rejects(cancellations.cancelAsSupport({ actorId: "" }, booking.publicBookingId, { commandId: randomUUID(), expectedSnapshot: preview.expectedSnapshot, reason: "GUEST_REQUEST", refund: { kind: "FULL" } }));
    });
  });
});

/** The guest opens their booking from a link: the session id the page's cookie would hold. */
async function guestSession(pool: Pool, publicBookingId: string): Promise<string> {
  const access = new GuestBookingAccess(pool);
  const grant = await access.issueBookingAccessGrant(publicBookingId);
  assert.ok(grant);
  const opened = await access.openBookingSession(grant.token);
  assert.ok(opened);
  return opened.sessionId;
}
