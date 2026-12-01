import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { addLocalDays, occurrenceIdFor, type ScheduleRule } from "@niho-experience/experience-domain";
import type { Pool } from "pg";
import { StoreValidationError } from "../src/errors.ts";
import { GuestBookingRepository, type GuestBookingStart, type StartGuestBookingInput } from "../src/guest-bookings.ts";
import { GuestBookingAccess } from "../src/booking-access.ts";
import { GUEST_MAIL_LIMITS, GuestMailOutbox, MEETING_GUIDE_DAY_BEFORE_TOPIC } from "../src/guest-mail-outbox.ts";
import { GuestMeetingGuideRepository } from "../src/guest-meeting-guides.ts";
import { HOST_NOTIFICATION_TOPICS, HostNotificationOutbox, parseGuestEmailDeliveryFailedPayload } from "../src/host-notification-outbox.ts";
import { ExperienceStore } from "../src/repository.ts";
import { consentSupportOffForTest, seedTestPublications } from "./helpers/experience-publication-fixtures.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";

const databaseUrl = process.env.TEST_DATABASE_URL;
const ownerA = { providerId: "provider-a", actorId: "owner-a" } as const;
const CONSENT = "sample-terms-2026-10";
const NO_QUESTIONS = createHash("sha256").update("[]", "utf8").digest("hex");

function day(offset: number): string {
  return addLocalDays(new Date(Date.now() + 9 * 60 * 60 * 1_000).toISOString().slice(0, 10), offset);
}

const RULE: ScheduleRule = {
  id: "sample-walk-am", timeZone: "Asia/Tokyo", startsOn: day(1), localStartTime: "10:00", durationMinutes: 90, capacity: 12,
  bookingCutoffMinutes: 60, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, recurrence: { kind: "DAILY" },
};

/** One adult on the synthetic walk on day 2. */
function request(overrides: Partial<StartGuestBookingInput> = {}): StartGuestBookingInput {
  return {
    slug: "sample-walk", offerId: "sample-walk-am", occurrenceDate: day(2), adultCount: 1, childCount: 0, expectedTotalYen: 3000,
    bookingQuestionsFingerprint: NO_QUESTIONS, answers: [], termsConsentVersion: CONSENT, currentConsentVersion: CONSENT,
    conditionsConsentVersion: null, guestName: "Sample Guest", guestEmail: "guest@example.com", guestLanguage: "EN",
    clientRequestKey: randomUUID(), ...overrides,
  };
}

interface Context {
  readonly pool: Pool;
  readonly store: ExperienceStore;
  readonly guests: GuestBookingRepository;
  readonly outbox: GuestMailOutbox;
}

/** A fresh schema with every migration, a synthetic provider selling a walk (children half price) on a daily rule. */
async function withSchema(run: (context: Context) => Promise<void>): Promise<void> {
  const db = await createIsolatedDatabase(databaseUrl, "guest_mail_outbox", { max: 4 });
  const pool = db.pool;
  try {
    await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-a')");
    await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ('provider-a','owner-a','OWNER',true)");
    await pool.query(
      `INSERT INTO experience_products
         (provider_id,id,slug,status,public_title,content,currency,unit_amount,cancellation_terms_ref,seller_niho_account_ref,stripe_connect_account_ref,seller_display_name)
       VALUES ('provider-a','walk','sample-walk','PUBLISHED','Synthetic walk','{}','JPY',3000,'terms-v1','seller-provider-a','acct_SampleA0001','Sample Seller A')`,
    );
    const store = new ExperienceStore(pool);
    const guests = new GuestBookingRepository(pool);
    await consentSupportOffForTest(guests, ownerA);
    await guests.setSaleTerms(ownerA, "walk", {
      childPricing: { priceYen: 1500, minAge: 4, maxAge: 12, adultRequired: true }, minimumParticipants: 1, maxPartySize: 6,
      cancellationPolicy: "FREE_UNTIL_48H", bookingQuestions: [], conditionsVersion: null,
    });
    await store.saveScheduleRule(ownerA, "walk", RULE, null, randomUUID());
    await seedTestPublications(pool);
    await run({ pool, store, guests, outbox: new GuestMailOutbox(pool) });
  } finally {
    await db.dispose();
  }
}

async function payFor(store: ExperienceStore, start: { publicBookingId: string }, amount: number, event: string) {
  return store.confirmBookingPayment({ providerId: "provider-a" }, {
    publicBookingId: start.publicBookingId, connectedAccountId: "acct_SampleA0001", stripePaymentRef: `pi_sample_${event}`,
    stripeEventId: `evt_sample_${event}`, stripeEventType: "checkout.session.completed", eventOccurredAtUtc: new Date().toISOString(),
    amount, currency: "JPY",
  });
}

async function confirmedGuest(context: Context, event: string, overrides: Partial<StartGuestBookingInput> = {}): Promise<GuestBookingStart> {
  const start = await context.guests.startGuestBooking(request(overrides));
  assert.equal((await payFor(context.store, start, start.totalAmount, event)).booking.status, "CONFIRMED");
  return start;
}

async function outboxRows(pool: Pool, where = "TRUE") {
  return (await pool.query(
    `SELECT id::text AS id, aggregate_id, topic, attempts, available_at, processed_at
       FROM outbox_messages WHERE ${where} ORDER BY id`,
  )).rows;
}

/** As if the lease or the backoff of every pending row had already run out. */
async function makeDue(pool: Pool): Promise<void> {
  await pool.query("UPDATE outbox_messages SET available_at = clock_timestamp() - interval '1 second' WHERE processed_at IS NULL");
}

describe("PostgreSQL guest mail outbox (#285 slice 5)", { skip: databaseUrl === undefined }, () => {
  it("snapshots owner logistics on confirmation, sends the scheduled guide, suppresses cancellation, and purges old private copies", async () => {
    await withSchema(async (context) => {
      const { pool, guests, outbox } = context;
      const guides = new GuestMeetingGuideRepository(pool);
      const access = new GuestBookingAccess(pool);
      const photoAssetId = randomUUID();
      await pool.query(
        `INSERT INTO experience_product_media_assets
          (id,provider_id,product_id,source_position,object_key,source_ref_hash,width,height,byte_size,alt_text,rights_confirmed_at)
         VALUES ($1,'provider-a','walk',0,$2,$3,640,480,3,'Synthetic meeting place',clock_timestamp())`,
        [photoAssetId, `experience-products/${photoAssetId}.jpg`, "a".repeat(64)],
      );
      const guide = {
        collectionOverview: "Blue flag by the synthetic station",
        address: "1-2-3 Sample, Kamakura",
        accessInstructions: "Walk east for two minutes.",
        entranceInstructions: "Use the garden gate.",
        mapUrl: "https://maps.example.test/synthetic",
        photoAssetId,
        itemsToBring: ["Water bottle"],
        weatherPlan: "Move indoors in heavy rain.",
      };
      assert.equal((await guides.saveForProduct(ownerA, "walk", null, guide)).version, 1);

      const targetDate = day(2);
      const start = await confirmedGuest(context, "meeting-guide", { occurrenceDate: targetDate, guestEmail: "guide@example.com" });
      const bookingRow = await pool.query<{ id: string; public_booking_id: string }>(
        "SELECT id::text, public_booking_id::text FROM bookings WHERE public_booking_id=$1::uuid", [start.publicBookingId],
      );
      const bookingId = bookingRow.rows[0]!.id;
      const captured = await pool.query("SELECT guide_version::text, guide FROM booking_meeting_guide_snapshots WHERE booking_id=$1::bigint", [bookingId]);
      assert.deepEqual(captured.rows[0], { guide_version: "1", guide });

      const hostPush = new HostNotificationOutbox(pool);
      const dateBefore = addLocalDays(targetDate, -1);
      const summaryAt = new Date(`${dateBefore}T09:00:00.000Z`); // 18:00 JST the day before this booking
      assert.equal(await hostPush.enqueueDueDayBeforeSummaries(summaryAt), 1);
      assert.equal(await hostPush.enqueueDueDayBeforeSummaries(summaryAt), 0);
      const summary = await pool.query("SELECT payload FROM outbox_messages WHERE topic=$1", [HOST_NOTIFICATION_TOPICS.dayBeforeSummary]);
      assert.deepEqual(summary.rows[0]!.payload, { v: 1, localDate: targetDate, bookingCount: 1, participantCount: 1 });
      assert.doesNotMatch(JSON.stringify(summary.rows[0]!.payload), /guide@example\.com|Sample Guest|1-2-3 Sample/);

      const grant = await access.issueBookingAccessGrant(start.publicBookingId);
      assert.ok(grant);
      const session = await access.openBookingSession(grant!.token);
      assert.ok(session);
      const view = await access.readBookingSession(session!.sessionId, start.publicBookingId);
      assert.equal(view?.meetingGuide?.address, guide.address);
      assert.deepEqual(await access.readBookingMeetingPhoto(session!.sessionId, start.publicBookingId), {
        objectKey: `experience-products/${photoAssetId}.jpg`, byteSize: 3,
      });

      // Editing the product guide never rewrites this reservation's immutable copy.
      await guides.saveForProduct(ownerA, "walk", 1, { ...guide, address: "A later product edit" });
      assert.equal((await pool.query("SELECT guide->>'address' AS address FROM booking_meeting_guide_snapshots WHERE booking_id=$1::bigint", [bookingId])).rows[0]!.address, guide.address);
      await pool.query("UPDATE outbox_messages SET available_at=clock_timestamp()-interval '1 second' WHERE topic=$1 AND aggregate_id=$2", [MEETING_GUIDE_DAY_BEFORE_TOPIC, start.publicBookingId]);
      const claim = await outbox.claimMeetingGuideDayBefore({ limit: 10, leaseSeconds: 120 });
      const delivery = claim.guides.find((row) => row.email?.publicBookingId === start.publicBookingId);
      assert.ok(delivery);
      assert.equal(delivery?.email?.address, guide.address);
      assert.equal(delivery?.email?.photoAssetId, photoAssetId);
      assert.equal("guestPhone" in (delivery?.email ?? {}), false);
      await outbox.completeMeetingGuideDayBefore(delivery!.id);

      const cancelled = await confirmedGuest(context, "meeting-guide-cancelled", { guestEmail: "cancelled-guide@example.com" });
      const cancelledGrant = await access.issueBookingAccessGrant(cancelled.publicBookingId);
      assert.ok(cancelledGrant);
      const cancelledSession = await access.openBookingSession(cancelledGrant!.token);
      assert.ok(cancelledSession);
      await pool.query("UPDATE bookings SET status='CANCELLED', confirmed_at=NULL, cancelled_at=clock_timestamp() WHERE public_booking_id=$1::uuid", [cancelled.publicBookingId]);
      await pool.query("UPDATE outbox_messages SET available_at=clock_timestamp()-interval '1 second' WHERE topic=$1 AND aggregate_id=$2", [MEETING_GUIDE_DAY_BEFORE_TOPIC, cancelled.publicBookingId]);
      const cancelledClaim = await outbox.claimMeetingGuideDayBefore({ limit: 10, leaseSeconds: 120 });
      assert.equal(cancelledClaim.guides.length, 1);
      assert.equal(cancelledClaim.guides[0]!.email, null);
      assert.equal((await access.readBookingSession(cancelledSession!.sessionId, cancelled.publicBookingId))?.meetingGuide, null);
      assert.equal(await access.readBookingMeetingPhoto(cancelledSession!.sessionId, cancelled.publicBookingId), null);

      // The private snapshot outlives the booking page by no more than its documented 30-day window.
      await pool.query("ALTER TABLE bookings DISABLE TRIGGER bookings_protect_snapshots");
      await pool.query("UPDATE bookings SET occurrence_snapshot=jsonb_set(occurrence_snapshot,'{endUtc}',to_jsonb('2025-10-31T15:00:00.000Z'::text)) WHERE id=$1::bigint", [bookingId]);
      await pool.query("ALTER TABLE bookings ENABLE TRIGGER bookings_protect_snapshots");
      assert.equal(await guides.purgeEndedSnapshots({ endedBefore: "2025-12-01T00:00:00.000Z", limit: 10 }), 1);
      assert.equal((await pool.query("SELECT 1 FROM booking_meeting_guide_snapshots WHERE booking_id=$1::bigint", [bookingId])).rowCount, 0);
    });
  });

  it("gives each guest the meeting guide in the language of the booking, the host's own words when there is no English set, and never changes a copy already taken (#887)", async () => {
    await withSchema(async (context) => {
      const { pool, outbox } = context;
      const guides = new GuestMeetingGuideRepository(pool);
      const access = new GuestBookingAccess(pool);
      const photoAssetId = randomUUID();
      await pool.query(
        `INSERT INTO experience_product_media_assets
          (id,provider_id,product_id,source_position,object_key,source_ref_hash,width,height,byte_size,alt_text,rights_confirmed_at)
         VALUES ($1,'provider-a','walk',0,$2,$3,640,480,3,'Synthetic meeting place',clock_timestamp())`,
        [photoAssetId, `experience-products/${photoAssetId}.jpg`, "b".repeat(64)],
      );
      const japanese = {
        collectionOverview: "青い旗の前", address: "鎌倉市1-2-3", accessInstructions: "東へ歩きます。", entranceInstructions: "庭の門から。",
        mapUrl: "https://maps.example.test/synthetic", photoAssetId, itemsToBring: ["水筒"], weatherPlan: "雨なら屋内。",
      };
      const english = { collectionOverview: "Blue flag at the station", address: "1-2-3 Kamakura (east exit)", accessInstructions: "Walk east.", entranceInstructions: "Use the garden gate.", itemsToBring: ["Water bottle"], weatherPlan: "Move indoors." };

      // 1. A guide with only the host's own words (the old shape): both guests read it; the English guest is told it is the host's language.
      assert.equal((await guides.saveForProduct(ownerA, "walk", null, japanese)).version, 1);
      const targetDate = day(2);
      const jaBooking = await confirmedGuest(context, "guide-ja", { occurrenceDate: targetDate, guestEmail: "ja-guide@example.com", guestName: "合成 花子", guestLanguage: "JA" });
      const enBooking = await confirmedGuest(context, "guide-en", { occurrenceDate: targetDate, guestEmail: "en-guide@example.com", guestLanguage: "EN", clientRequestKey: randomUUID() });
      const readView = async (publicBookingId: string) => {
        const grant = await access.issueBookingAccessGrant(publicBookingId);
        assert.ok(grant);
        const session = await access.openBookingSession(grant!.token);
        assert.ok(session);
        return (await access.readBookingSession(session!.sessionId, publicBookingId))?.meetingGuide;
      };
      const jaOld = await readView(jaBooking.publicBookingId);
      const enOld = await readView(enBooking.publicBookingId);
      assert.equal(jaOld?.collectionOverview, "青い旗の前");
      assert.equal(jaOld?.inHostLanguage, false);
      assert.equal(enOld?.collectionOverview, "青い旗の前");
      assert.equal(enOld?.inHostLanguage, true);
      assert.equal(enOld?.addressJa, null);

      // 2. The host adds the English set: a booking confirmed from now on takes it into its copy and reads it. The copies already taken do not change.
      assert.equal((await guides.saveForProduct(ownerA, "walk", 1, { ...japanese, en: english })).version, 2);
      assert.deepEqual((await guides.readForProduct(ownerA, "walk")).guide?.en, english);
      // An older screen (it does not know the English set, so it sends none) saves the guide again: the English set stays.
      const fromOlderScreen = await guides.saveForProduct(ownerA, "walk", 2, { ...japanese });
      assert.equal(fromOlderScreen.version, 3);
      assert.deepEqual(fromOlderScreen.guide?.en, english);
      assert.deepEqual((await guides.readForProduct(ownerA, "walk")).guide?.en, english);
      const enLater = await confirmedGuest(context, "guide-en-later", { occurrenceDate: targetDate, guestEmail: "en-later@example.com", guestLanguage: "EN", clientRequestKey: randomUUID() });
      const jaLater = await confirmedGuest(context, "guide-ja-later", { occurrenceDate: targetDate, guestEmail: "ja-later@example.com", guestName: "合成 次郎", guestLanguage: "JA", clientRequestKey: randomUUID() });
      const enNew = await readView(enLater.publicBookingId);
      assert.equal(enNew?.collectionOverview, "Blue flag at the station");
      assert.equal(enNew?.address, "1-2-3 Kamakura (east exit)");
      assert.equal(enNew?.addressJa, "鎌倉市1-2-3");
      assert.equal(enNew?.inHostLanguage, false);
      assert.deepEqual(enNew?.itemsToBring, ["Water bottle"]);
      const jaNew = await readView(jaLater.publicBookingId);
      assert.equal(jaNew?.collectionOverview, "青い旗の前");
      assert.equal(jaNew?.addressJa, null);
      // The confirmation copy of a booking made with the English set carries it whole (the confirmation is not stopped by the new key).
      const laterCopy = await pool.query<{ guide: { en?: unknown } }>(
        "SELECT s.guide FROM booking_meeting_guide_snapshots s JOIN bookings b ON b.provider_id=s.provider_id AND b.id=s.booking_id WHERE b.public_booking_id=$1::uuid", [enLater.publicBookingId],
      );
      assert.deepEqual(laterCopy.rows[0]!.guide.en, english);
      // The English guest who booked before the English set existed keeps the host's words (the copy is immutable).
      assert.equal((await readView(enBooking.publicBookingId))?.collectionOverview, "青い旗の前");
      const snapshots = await pool.query<{ guide: Record<string, unknown> }>(
        "SELECT s.guide FROM booking_meeting_guide_snapshots s JOIN bookings b ON b.provider_id=s.provider_id AND b.id=s.booking_id WHERE b.public_booking_id=$1::uuid", [enBooking.publicBookingId],
      );
      assert.equal(Object.hasOwn(snapshots.rows[0]!.guide, "en"), false);

      // 3. The day-before email reads the same set, by the booking's language, from the copy.
      await pool.query("UPDATE outbox_messages SET available_at=clock_timestamp()-interval '1 second' WHERE topic=$1", [MEETING_GUIDE_DAY_BEFORE_TOPIC]);
      const claim = await outbox.claimMeetingGuideDayBefore({ limit: 20, leaseSeconds: 120 });
      const emails = Object.fromEntries(claim.guides.flatMap((row) => (row.email ? [[row.email.publicBookingId, row.email]] : [])));
      assert.equal(emails[enBooking.publicBookingId]?.collectionOverview, "青い旗の前");
      assert.equal(emails[enBooking.publicBookingId]?.inHostLanguage, true);
      assert.equal(emails[enLater.publicBookingId]?.collectionOverview, "Blue flag at the station");
      assert.equal(emails[enLater.publicBookingId]?.addressJa, "鎌倉市1-2-3");
      assert.equal(emails[enLater.publicBookingId]?.inHostLanguage, false);
      assert.equal(emails[jaLater.publicBookingId]?.collectionOverview, "青い旗の前");
      assert.equal(emails[jaLater.publicBookingId]?.addressJa, null);
      assert.equal(emails[jaBooking.publicBookingId]?.guestLanguage, "JA");

      // 4. A guide written in English (no English set; it was saved that way before): the English guest reads it as written, and neither the page nor
      // the email says anything about the host's language. The same one judgement serves both.
      await pool.query(
        "UPDATE experience_product_booking_guides SET version=3, guide=$1::jsonb WHERE provider_id='provider-a' AND product_id='walk'",
        [JSON.stringify({ ...japanese, collectionOverview: "Blue flag", address: "1-2-3 Kamakura", accessInstructions: "Walk east.", entranceInstructions: "Use the garden gate.", itemsToBring: ["Water bottle"], weatherPlan: "Indoors if it rains." })],
      );
      const enWritten = await confirmedGuest(context, "guide-en-written", { occurrenceDate: targetDate, guestEmail: "en-written@example.com", guestLanguage: "EN", clientRequestKey: randomUUID() });
      const written = await readView(enWritten.publicBookingId);
      assert.equal(written?.collectionOverview, "Blue flag");
      assert.equal(written?.inHostLanguage, false);
      await pool.query("UPDATE outbox_messages SET available_at=clock_timestamp()-interval '1 second' WHERE topic=$1", [MEETING_GUIDE_DAY_BEFORE_TOPIC]);
      const claimWritten = await outbox.claimMeetingGuideDayBefore({ limit: 20, leaseSeconds: 120 });
      const writtenEmail = claimWritten.guides.find((row) => row.email?.publicBookingId === enWritten.publicBookingId)?.email;
      assert.equal(writtenEmail?.collectionOverview, "Blue flag");
      assert.equal(writtenEmail?.inHostLanguage, false);

      // 5. A screen that knows the English set and shows it empty removes it (`en: null`); the guide then reads as it did before there was an English set.
      const current = await guides.readForProduct(ownerA, "walk");
      const withEnglish = await guides.saveForProduct(ownerA, "walk", current.version, { ...japanese, en: english });
      assert.deepEqual(withEnglish.guide?.en, english);
      const cleared = await guides.saveForProduct(ownerA, "walk", withEnglish.version, { ...japanese, en: null });
      assert.equal(Object.hasOwn(cleared.guide ?? {}, "en"), false);
      assert.equal(Object.hasOwn((await guides.readForProduct(ownerA, "walk")).guide ?? {}, "en"), false);
    });
  });

  it("claims an attended booking for the thank-you mail and suppresses a changed NO_SHOW mark", async () => {
    await withSchema(async (context) => {
      const { pool, outbox } = context;
      const first = await confirmedGuest(context, "review-first");
      const second = await confirmedGuest(context, "review-second", { clientRequestKey: randomUUID(), guestEmail: "second@example.com" });
      const bookingIds = await pool.query<{ id: string; public_booking_id: string }>(
        "SELECT id::text AS id, public_booking_id::text FROM bookings WHERE public_booking_id = ANY($1::uuid[]) ORDER BY id",
        [[first.publicBookingId, second.publicBookingId]],
      );
      for (const row of bookingIds.rows) {
        await pool.query("INSERT INTO booking_attendance (provider_id, booking_id, status, recorded_by) VALUES ('provider-a', $1::bigint, 'ATTENDED', 'owner-a')", [row.id]);
        await pool.query(
          `INSERT INTO outbox_messages (provider_id, aggregate_type, aggregate_id, topic, deduplication_key, payload)
           VALUES ('provider-a', 'booking', $1, 'guest.review_invitation', $2, '{}'::jsonb)`,
          [row.public_booking_id, `review-invite-test:${row.id}`],
        );
      }
      await pool.query("UPDATE booking_attendance SET status = 'NO_SHOW' WHERE booking_id = $1::bigint", [bookingIds.rows[1]!.id]);
      const claim = await outbox.claimReviewInvitations({ limit: 10, leaseSeconds: 120 });
      assert.equal(claim.invitations.length, 2);
      assert.equal(claim.invitations.filter((row) => row.email !== null).length, 1);
      assert.deepEqual(claim.invitations.find((row) => row.email)?.email, {
        providerId: "provider-a", bookingId: bookingIds.rows[0]!.id, guestEmail: "guest@example.com",
        guestName: "Sample Guest", guestLanguage: "EN", experienceTitle: "Synthetic walk",
      });
      for (const row of claim.invitations) await outbox.completeReviewInvitation(row.id);
      assert.deepEqual((await outbox.claimReviewInvitations({ limit: 10, leaseSeconds: 120 })).invitations, []);
    });
  });

  // #59: the language chosen at checkout travels with the booking to every email to the guest.
  it("carries the guest's checkout language into the confirmation email", async () => {
    await withSchema(async (context) => {
      const { outbox } = context;
      await confirmedGuest(context, "ja-guest", { guestName: "合成 花子", guestEmail: "ja-guest@example.com", guestLanguage: "JA" });
      await confirmedGuest(context, "en-guest", { guestName: "Sample Guest", guestEmail: "en-guest@example.com", guestLanguage: "EN" });
      const claim = await outbox.claimBookingConfirmations({ limit: 10, leaseSeconds: 120 });
      const byName = Object.fromEntries(claim.confirmations.map((row) => [row.email?.guestName ?? "", row.email?.guestLanguage]));
      assert.deepEqual(byName, { "合成 花子": "JA", "Sample Guest": "EN" });
      // Without a Japanese name in the current publication the Japanese guest reads the public title.
      assert.deepEqual(claim.confirmations.map((row) => row.email?.experienceTitle), ["Synthetic walk", "Synthetic walk"]);
    });
  });

  it("names the experience by the Japanese manuscript of the current publication for a Japanese-language booking", async () => {
    await withSchema(async (context) => {
      const { pool, outbox } = context;
      await pool.query("ALTER TABLE experience_product_publications DISABLE TRIGGER USER");
      await pool.query(`UPDATE experience_product_publications SET content = jsonb_build_object('ja', jsonb_build_object('title', '合成の散歩')) WHERE slug = 'sample-walk'`);
      await pool.query("ALTER TABLE experience_product_publications ENABLE TRIGGER USER");
      await confirmedGuest(context, "ja-title", { guestName: "合成 花子", guestEmail: "ja-title@example.com", guestLanguage: "JA" });
      await confirmedGuest(context, "en-title", { guestName: "Sample Guest", guestEmail: "en-title@example.com", guestLanguage: "EN" });
      const claim = await outbox.claimBookingConfirmations({ limit: 10, leaseSeconds: 120 });
      const titles = Object.fromEntries(claim.confirmations.map((row) => [row.email?.guestLanguage ?? "", row.email?.experienceTitle]));
      assert.deepEqual(titles, { JA: "合成の散歩", EN: "Synthetic walk" });
    });
  });

  it("marks a Japanese-only product on the confirmation, so the email can link its /ja page (#59)", async () => {
    await withSchema(async (context) => {
      const { pool, outbox } = context;
      await confirmedGuest(context, "en-product", { guestName: "Sample Guest", guestEmail: "en-product@example.com", guestLanguage: "EN" });
      const english = await outbox.claimBookingConfirmations({ limit: 10, leaseSeconds: 120 });
      assert.deepEqual(english.confirmations.map((row) => row.email?.japaneseOnly), [false]);
      await pool.query("ALTER TABLE experience_product_publications DISABLE TRIGGER USER");
      await pool.query(`UPDATE experience_product_publications SET content = jsonb_build_object('japaneseOnly', true, 'ja', jsonb_build_object('title', '合成の散歩')) WHERE slug = 'sample-walk'`);
      await pool.query("ALTER TABLE experience_product_publications ENABLE TRIGGER USER");
      await confirmedGuest(context, "ja-only", { guestName: "Sample Guest", guestEmail: "ja-only@example.com", guestLanguage: "EN" });
      await makeDue(pool);
      const claim = await outbox.claimBookingConfirmations({ limit: 10, leaseSeconds: 120 });
      assert.deepEqual(claim.confirmations.map((row) => [row.email?.guestEmail, row.email?.japaneseOnly]).sort(), [["en-product@example.com", true], ["ja-only@example.com", true]]);
    });
  });

  it("claims the confirmations of guest bookings only, with what the email needs, and never another row", async () => {
    await withSchema(async (context) => {
      const { pool, store, guests, outbox } = context;
      const family = await confirmedGuest(context, "family", { adultCount: 2, childCount: 1, expectedTotalYen: 7500, guestName: "Sample Parent", guestEmail: "Parent@Example.com" });
      // A booking made without a guest record (not on this site) writes booking.confirmed too: it is not this job's.
      const plain = await store.createBookingHold({ providerId: "provider-a" }, { productId: "walk", occurrenceId: occurrenceIdFor(RULE.id, day(3)), seats: 1, idempotencyKey: "sample-plain" });
      assert.equal((await payFor(store, plain, 3000, "plain")).booking.status, "CONFIRMED");
      // A payment under review writes another topic.
      const review = await guests.startGuestBooking(request({ guestEmail: "review@example.com" }));
      assert.equal((await payFor(store, review, 2000, "review")).booking.status, "PAYMENT_REVIEW");
      await pool.query(
        `INSERT INTO outbox_messages (provider_id, aggregate_type, aggregate_id, topic, deduplication_key, payload)
         VALUES ('provider-a','booking','not-a-uuid','booking.confirmed','sample-foreign','{}'::jsonb)`,
      );
      const before = await outboxRows(pool);
      // The family's confirmation also wrote the host's push (host.notify.new_booking), another consumer's row. The payment under
      // review wrote two: the old booking.payment_review_required (nobody reads it) and, since #885, the guest's notice, which the
      // confirmation consumer does not take.
      assert.equal(before.length, 6);
      assert.deepEqual(before.filter((row) => row.aggregate_id === review.publicBookingId).map((row) => row.topic).sort(), ["booking.payment_review_notice", "booking.payment_review_required"]);

      const claim = await outbox.claimBookingConfirmations({ limit: 10, leaseSeconds: 120 });
      assert.equal(claim.abandoned, 0);
      assert.equal(claim.confirmations.length, 1);
      const [confirmation] = claim.confirmations;
      assert.equal(confirmation!.attempts, 1);
      const snapshot = family.booking.occurrenceSnapshot;
      assert.deepEqual(confirmation!.email, {
        publicBookingId: family.publicBookingId, guestEmail: "Parent@Example.com", guestName: "Sample Parent", guestLanguage: "EN",
        experienceTitle: "Synthetic walk", experienceSlug: "sample-walk", experienceListed: true, experienceAcceptsBookings: true, japaneseOnly: false, localDate: day(2), localStartTime: "10:00", timeZone: "Asia/Tokyo",
        startUtc: snapshot.startUtc, adultCount: 2, childCount: 1, totalAmount: 7500, currency: "JPY", cancellationPolicy: "FREE_UNTIL_48H",
        cancellationWindowMinutesBeforeStart: 2880, cancellationRefundBasisPoints: 10000,
        hostDisplayName: "Sample Seller A",
      });

      // The lease holds the row; every other row is exactly as it was.
      assert.deepEqual((await outbox.claimBookingConfirmations({ limit: 10, leaseSeconds: 120 })).confirmations, []);
      const after = await outboxRows(pool);
      const claimed = after.find((row) => row.id === confirmation!.id)!;
      assert.equal(claimed.aggregate_id, family.publicBookingId);
      assert.equal(claimed.attempts, 1);
      assert.ok(claimed.available_at.getTime() > Date.now() + 100_000);
      assert.deepEqual(after.filter((row) => row.id !== confirmation!.id), before.filter((row) => row.id !== confirmation!.id));

      // Done: never claimed again, even when due. Another row's id changes nothing.
      await outbox.completeBookingConfirmation(confirmation!.id);
      const plainRow = before.find((row) => row.aggregate_id === plain.publicBookingId)!;
      await outbox.completeBookingConfirmation(plainRow.id);
      assert.equal(await outbox.retryBookingConfirmation(plainRow.id, 1), "STALE");
      await makeDue(pool);
      assert.deepEqual((await outbox.claimBookingConfirmations({ limit: 10, leaseSeconds: 120 })).confirmations, []);
      const done = await outboxRows(pool);
      assert.ok(done.find((row) => row.id === confirmation!.id)!.processed_at instanceof Date);
      assert.deepEqual(done.filter((row) => row.id !== confirmation!.id).map((row) => [row.attempts, row.processed_at]), before.filter((row) => row.id !== confirmation!.id).map(() => [0, null]));

      for (const bad of [{ limit: 0, leaseSeconds: 120 }, { limit: GUEST_MAIL_LIMITS.claimLimitMax + 1, leaseSeconds: 120 }, { limit: 1, leaseSeconds: 10 }, { limit: 1.5, leaseSeconds: 120 }]) {
        await assert.rejects(() => outbox.claimBookingConfirmations(bad), StoreValidationError);
      }
      await assert.rejects(() => outbox.completeBookingConfirmation("x"), StoreValidationError);
      await assert.rejects(() => outbox.retryBookingConfirmation(confirmation!.id, 0), StoreValidationError);
    });
  });

  it("records a correlated hard bounce without PII, suppresses later guest mail, and notifies the host", async () => {
    await withSchema(async (context) => {
      await context.pool.query("UPDATE experience_products SET public_title=$1 WHERE provider_id='provider-a' AND id='walk'", ["Long title ".repeat(24)]);
      const first = await confirmedGuest(context, "bounce-first", { guestEmail: "bounce@example.com" });
      const initial = await context.outbox.claimBookingConfirmations({ limit: 5, leaseSeconds: 60 });
      const confirmation = initial.confirmations.find((item) => item.email?.publicBookingId === first.publicBookingId)!;
      assert.ok(confirmation.deliveryRef.startsWith("ex1_"));
      const event = {
        eventId: "niho_feedback_event_01", deliveryRef: confirmation.deliveryRef,
        reportType: "BOUNCE" as const, verification: "CORRELATED_DSN" as const,
        classification: "NO_SUCH_ADDRESS" as const, reportedAt: new Date("2026-11-04T03:00:00.000Z"),
      };
      assert.equal(await context.outbox.recordDeliveryFeedback(event), "RECORDED");
      assert.equal(await context.outbox.recordDeliveryFeedback(event), "DUPLICATE");
      assert.equal(await context.outbox.recordDeliveryFeedback({
        ...event,
        eventId: "niho_feedback_event_02",
        reportedAt: new Date(event.reportedAt.getTime() + 1_000),
      }), "DUPLICATE");
      const ledger = await context.pool.query("SELECT report_type, verification, classification FROM guest_mail_delivery_feedback");
      assert.deepEqual(ledger.rows, [{ report_type: "BOUNCE", verification: "CORRELATED_DSN", classification: "NO_SUCH_ADDRESS" }]);
      const notification = await context.pool.query("SELECT topic, payload FROM outbox_messages WHERE topic=$1", [HOST_NOTIFICATION_TOPICS.guestEmailDeliveryFailed]);
      assert.equal(notification.rowCount, 1);
      assert.equal(JSON.stringify(notification.rows[0]).includes("bounce@example.com"), false);
      const parsedNotification = parseGuestEmailDeliveryFailedPayload(notification.rows[0]?.payload);
      assert.ok(parsedNotification);
      assert.equal(parsedNotification.experienceTitle.length, 200);

      await context.outbox.completeBookingConfirmation(confirmation.id);
      const second = await confirmedGuest(context, "bounce-second", { guestEmail: "bounce@example.com" });
      const suppressed = await context.outbox.claimBookingConfirmations({ limit: 5, leaseSeconds: 60 });
      assert.equal(suppressed.confirmations.some((item) => item.email?.guestEmail === "bounce@example.com"), false);
      const pending = await context.pool.query(
        "SELECT processed_at FROM outbox_messages WHERE topic='booking.confirmed' AND aggregate_id=$1 AND processed_at IS NOT NULL",
        [second.publicBookingId],
      );
      assert.equal(pending.rowCount, 1);
    });
  });

  it("shows the host a refused address as a kind only, for that guest's bookings and no other (#375)", async () => {
    await withSchema(async (context) => {
      const refused = await confirmedGuest(context, "shown-refused", { guestEmail: "shown@example.com" });
      const fine = await confirmedGuest(context, "shown-fine", { guestEmail: "fine@example.com", occurrenceDate: day(3) });
      assert.equal("mailUndeliverable" in await context.guests.getGuestBookingForHost(ownerA, refused.publicBookingId), false);
      const claim = await context.outbox.claimBookingConfirmations({ limit: 5, leaseSeconds: 60 });
      const confirmation = claim.confirmations.find((item) => item.email?.publicBookingId === refused.publicBookingId)!;
      assert.equal(await context.outbox.recordDeliveryFeedback({
        eventId: "niho_feedback_shown_01", deliveryRef: confirmation.deliveryRef, reportType: "BOUNCE",
        verification: "CORRELATED_DSN", classification: "NO_SUCH_DOMAIN", reportedAt: new Date("2026-11-04T03:00:00.000Z"),
      }), "RECORDED");
      const shown = await context.guests.getGuestBookingForHost(ownerA, refused.publicBookingId);
      assert.equal(shown.mailUndeliverable, "NO_SUCH_DOMAIN");
      assert.equal("mailUndeliverable" in await context.guests.getGuestBookingForHost(ownerA, fine.publicBookingId), false);
      const listed = (await context.guests.listGuestBookingsForHost(ownerA)).bookings.find((item) => item.publicBookingId === refused.publicBookingId);
      assert.equal(listed?.mailUndeliverable, "NO_SUCH_DOMAIN");
      // A booking of the same address made after the bounce is never mailed either (the suppression is per address), though
      // no mail of its own was refused: the host is told for it too.
      const later = await confirmedGuest(context, "shown-later", { guestEmail: "Shown@Example.com", occurrenceDate: day(4) });
      assert.equal((await context.guests.getGuestBookingForHost(ownerA, later.publicBookingId)).mailUndeliverable, "NO_SUCH_DOMAIN");
      const listedLater = (await context.guests.listGuestBookingsForHost(ownerA)).bookings.find((item) => item.publicBookingId === later.publicBookingId);
      assert.equal(listedLater?.mailUndeliverable, "NO_SUCH_DOMAIN");
      assert.ok(!JSON.stringify(shown).includes("shown@example.com"));
    });
  });

  it("records an unverified complaint candidate but does not suppress or notify", async () => {
    await withSchema(async (context) => {
      const booking = await confirmedGuest(context, "arf-candidate", { guestEmail: "arf@example.com" });
      const claim = await context.outbox.claimBookingConfirmations({ limit: 5, leaseSeconds: 60 });
      const confirmation = claim.confirmations.find((item) => item.email?.publicBookingId === booking.publicBookingId)!;
      assert.equal(await context.outbox.recordDeliveryFeedback({
        eventId: "niho_feedback_arf_0001", deliveryRef: confirmation.deliveryRef, reportType: "COMPLAINT",
        verification: "UNVERIFIED_ARF", classification: "SPAM_COMPLAINT", reportedAt: new Date("2026-11-04T03:00:00.000Z"),
      }), "RECORDED");
      const state = await context.pool.query("SELECT mail_suppressed_at FROM booking_guests");
      assert.equal(state.rows[0]?.mail_suppressed_at, null);
      const notifications = await context.pool.query("SELECT id FROM outbox_messages WHERE topic=$1", [HOST_NOTIFICATION_TOPICS.guestEmailDeliveryFailed]);
      assert.equal(notifications.rowCount, 0);
    });
  });

  it("backs off after a transient failure, gives up at the attempt cap, and closes an abandoned last attempt", async () => {
    await withSchema(async (context) => {
      const { pool, outbox } = context;
      await confirmedGuest(context, "retry");
      const dbNow = async () => (await pool.query("SELECT clock_timestamp() AS now")).rows[0].now.getTime() as number;

      const [first] = (await outbox.claimBookingConfirmations({ limit: 5, leaseSeconds: 60 })).confirmations;
      assert.equal(first!.attempts, 1);
      // Another run's count no longer owns the row.
      assert.equal(await outbox.retryBookingConfirmation(first!.id, 2), "STALE");
      assert.equal(await outbox.retryBookingConfirmation(first!.id, 1), "RETRY");
      let row = (await outboxRows(pool, `id = ${first!.id}`))[0];
      assert.ok(Math.abs(row.available_at.getTime() - (await dbNow()) - 2 * 60_000) < 5_000, "2 minutes after the first attempt");
      assert.equal(row.processed_at, null);

      await makeDue(pool);
      const [second] = (await outbox.claimBookingConfirmations({ limit: 5, leaseSeconds: 60 })).confirmations;
      assert.equal(second!.attempts, 2);
      assert.equal(await outbox.retryBookingConfirmation(second!.id, 2), "RETRY");
      row = (await outboxRows(pool, `id = ${first!.id}`))[0];
      assert.ok(Math.abs(row.available_at.getTime() - (await dbNow()) - 4 * 60_000) < 5_000, "4 minutes after the second");

      // The last attempt fails too: the row is given up.
      await pool.query("UPDATE outbox_messages SET attempts = $1 WHERE id = $2", [GUEST_MAIL_LIMITS.confirmationAttempts - 1, first!.id]);
      await makeDue(pool);
      const [last] = (await outbox.claimBookingConfirmations({ limit: 5, leaseSeconds: 60 })).confirmations;
      assert.equal(last!.attempts, GUEST_MAIL_LIMITS.confirmationAttempts);
      assert.equal(await outbox.retryBookingConfirmation(last!.id, last!.attempts), "FAILED");
      assert.ok((await outboxRows(pool, `id = ${first!.id}`))[0].processed_at instanceof Date);

      // A last attempt whose lease ran out without a report is closed by the next claim, unsent.
      await confirmedGuest(context, "abandoned", { guestEmail: "abandoned@example.com" });
      const [abandoned] = (await outbox.claimBookingConfirmations({ limit: 5, leaseSeconds: 60 })).confirmations;
      await pool.query("UPDATE outbox_messages SET attempts = $1 WHERE id = $2", [GUEST_MAIL_LIMITS.confirmationAttempts, abandoned!.id]);
      const leased = await outbox.claimBookingConfirmations({ limit: 5, leaseSeconds: 60 });
      assert.deepEqual(leased, { confirmations: [], abandoned: 0 });
      await makeDue(pool);
      assert.deepEqual(await outbox.claimBookingConfirmations({ limit: 5, leaseSeconds: 60 }), { confirmations: [], abandoned: 1 });
      assert.ok((await outboxRows(pool, `id = ${abandoned!.id}`))[0].processed_at instanceof Date);
    });
  });

  it("hands over nothing to send for erased guest data or a booking no longer confirmed, and never shares a row", async () => {
    await withSchema(async (context) => {
      const { pool, guests, outbox } = context;
      const erased = await confirmedGuest(context, "erased", { guestEmail: "erased@example.com" });
      const cancelled = await confirmedGuest(context, "cancelled", { guestEmail: "cancelled@example.com" });
      await pool.query("ALTER TABLE bookings DISABLE TRIGGER bookings_protect_snapshots");
      await pool.query(
        "UPDATE bookings SET occurrence_snapshot = jsonb_set(occurrence_snapshot, '{endUtc}', to_jsonb('2020-01-01T01:30:00.000Z'::text)) WHERE public_booking_id=$1",
        [erased.publicBookingId],
      );
      await pool.query("ALTER TABLE bookings ENABLE TRIGGER bookings_protect_snapshots");
      assert.equal(await guests.eraseGuestData({ endedBefore: new Date().toISOString() }), 1);
      await pool.query("UPDATE bookings SET status='CANCELLED', confirmed_at=NULL, cancelled_at=clock_timestamp() WHERE public_booking_id=$1", [cancelled.publicBookingId]);

      // Two claimers at once never get the same row.
      const [one, two] = await Promise.all([
        outbox.claimBookingConfirmations({ limit: 1, leaseSeconds: 60 }),
        outbox.claimBookingConfirmations({ limit: 1, leaseSeconds: 60 }),
      ]);
      const ids = [...one.confirmations, ...two.confirmations].map((row) => row.id);
      assert.equal(new Set(ids).size, ids.length);
      await makeDue(pool);
      const claim = await outbox.claimBookingConfirmations({ limit: 5, leaseSeconds: 60 });
      assert.equal(claim.confirmations.length, 2);
      assert.deepEqual(claim.confirmations.map((row) => row.email), [null, null]);
      assert.doesNotMatch(JSON.stringify(claim), /example\.com|Sample Guest/);
    });
  });

  it("writes the host's NEW_BOOKING push when a guest booking is confirmed, once, and not for other bookings or a payment under review", async () => {
    await withSchema(async (context) => {
      const { pool, store, guests } = context;
      const family = await confirmedGuest(context, "push-family", { adultCount: 2, childCount: 1, expectedTotalYen: 7500, guestName: "Sample Parent", guestEmail: "parent@example.com" });
      // The same Stripe event again (a webhook retry) adds nothing.
      assert.equal((await payFor(store, family, family.totalAmount, "push-family")).duplicateEvent, true);
      const plain = await store.createBookingHold({ providerId: "provider-a" }, { productId: "walk", occurrenceId: occurrenceIdFor(RULE.id, day(3)), seats: 1, idempotencyKey: "sample-plain-push" });
      assert.equal((await payFor(store, plain, 3000, "push-plain")).booking.status, "CONFIRMED");
      const review = await guests.startGuestBooking(request({ guestEmail: "review@example.com" }));
      assert.equal((await payFor(store, review, 2000, "push-review")).booking.status, "PAYMENT_REVIEW");

      const pushes = (await pool.query(
        `SELECT provider_id, aggregate_type, aggregate_id, deduplication_key, payload, processed_at
           FROM outbox_messages WHERE topic = 'host.notify.new_booking'`,
      )).rows;
      assert.deepEqual(pushes, [{
        provider_id: "provider-a",
        aggregate_type: "booking",
        aggregate_id: family.publicBookingId,
        deduplication_key: `host-push:new-booking:${family.publicBookingId}`,
        // The party is the adults and children; never a name, an address or an amount.
        payload: { v: 1, bookingId: family.publicBookingId, experienceTitle: "Synthetic walk", startsAt: family.booking.occurrenceSnapshot.startUtc, seats: 3 },
        processed_at: null,
      }]);
      assert.doesNotMatch(JSON.stringify(pushes), /example\.com|Sample Parent|7500/);
    });
  });
});
