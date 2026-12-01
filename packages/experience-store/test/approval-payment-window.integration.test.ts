import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import type { Pool } from "pg";
import { addLocalDays, type ScheduleRule } from "@niho-experience/experience-domain";
import { GuestCheckoutError, StoreConflictError } from "../src/errors.ts";
import { ExperiencePublicationRepository } from "../src/experience-publication.ts";
import { GuestBookingRepository, type StartGuestBookingInput } from "../src/guest-bookings.ts";
import { GuestMailOutbox } from "../src/guest-mail-outbox.ts";
import { APPROVAL_PAYMENT_WINDOW_SECONDS, ManagedBookingApprovalRepository } from "../src/managed-booking-approvals.ts";
import { lockProviderInventory } from "../src/inventory.ts";
import { ExperienceStore, expireLapsedHolds } from "../src/repository.ts";
import { withTransaction } from "../src/transaction.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";

/**
 * 承認制の支払い期限を、承認から24時間にする (#888, Epic #883 の決定 B) against a real schema, synthetic data only.
 * The approval lengthens the request's hold (migration 0111); the request's own 24 hours to be answered in stay as they were.
 */
const databaseUrl = process.env.TEST_DATABASE_URL;
const ADMIN = { actorId: "admin-approval-window-synthetic" } as const;
const PLATFORM = "acct_PlatformSynthetic1";
const PUBLICATION_CONSENT = "publication-managed-synthetic-v1";
const emptyQuestions = createHash("sha256").update("[]").digest("hex");
const HOUR_MS = 3_600_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function day(offset: number): string {
  return addLocalDays(new Date(Date.now() + 9 * HOUR_MS).toISOString().slice(0, 10), offset);
}

function bookingRequest(slug: string, offerId: string, occurrenceDate: string, revision: number, email: string, adults = 1): StartGuestBookingInput {
  return {
    slug, offerId, occurrenceDate, adultCount: adults, childCount: 0, expectedTotalYen: 10_000 * adults,
    bookingQuestionsFingerprint: emptyQuestions, answers: [], termsConsentVersion: PUBLICATION_CONSENT,
    currentConsentVersion: PUBLICATION_CONSENT, conditionsConsentVersion: null, salesPlanRevision: revision,
    guestName: "Synthetic Guest", guestEmail: email, guestLanguage: "JA", clientRequestKey: randomUUID(),
  };
}

/** One published approval-sale product with a daily 10:00 offer (capacity 6, cutoff 60 minutes), and the repositories over it. */
async function setup(name: string) {
  const db = await createIsolatedDatabase(databaseUrl, name, { max: 12 });
  const pool = db.pool;
  const publications = new ExperiencePublicationRepository(pool);
  const store = new ExperienceStore(pool);
  const guests = new GuestBookingRepository(pool, { assignmentNotifications: true });

  const profile = await publications.createAdminProvider(ADMIN, {
    publicDisplayName: "Synthetic Actual Provider", providerKind: "PERSON", consentVersion: "provider-profile-synthetic-v1",
  });
  assert.deepEqual(await publications.listAdminDraftProducts(ADMIN, profile.providerId), []);
  const managedConfig = {
    seller: { legalSellerName: "Synthetic NIHO Seller", commercialTransactionsUrl: "https://example.test/niho-seller", sellerNihoAccountRef: "niho-seller-synthetic", platformAccountId: PLATFORM },
    agreementVersion: "managed-20-synthetic-v1", agreementConfirmedAtUtc: new Date().toISOString(), agreementConfirmationMethod: "WRITTEN" as const, pilotApproved: true as const,
  };
  const schedule: ScheduleRule = {
    id: "placeholder", timeZone: "Asia/Tokyo", startsOn: day(1), localStartTime: "10:00", durationMinutes: 90,
    capacity: 6, bookingCutoffMinutes: 60, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, recurrence: { kind: "DAILY" },
  };
  const approvalDraft = await publications.createDraftAsAdmin(ADMIN, profile.providerId, {
    slug: "synthetic-managed-approval", publicTitle: "Synthetic managed approval",
    content: {
      ja: { title: "合成の承認制体験", lead: "合成の紹介", description: "合成の説明", language: "日本語", highlights: ["合成"], included: ["合成素材"], notIncluded: [], knowBeforeYouGo: ["合成注意"], notSuitableFor: [], timeline: [] },
      lead: "Synthetic lead", description: "Synthetic description", facts: { language: "Japanese" }, highlights: ["Synthetic"], included: ["Synthetic material"], notIncluded: [], knowBeforeYouGo: ["Synthetic note"], notSuitableFor: [], timeline: [],
      meetingOverview: "Synthetic meeting point", meetingPointDisclosure: "AFTER_BOOKING", meetingPoint: null,
    }, currency: "JPY", unitAmount: 10_000,
  }, { ...managedConfig, acceptanceMode: "APPROVAL" });
  const approvalMediaId = randomUUID();
  await publications.addMediaAsAdmin(ADMIN, profile.providerId, approvalDraft.id, {
    id: approvalMediaId, objectKey: `experience-products/${approvalMediaId}.jpg`, sourceRefHash: "b".repeat(64),
    width: 1200, height: 800, byteSize: 4096, altText: "Synthetic approval experience", altTextJa: "合成の承認制体験", publicCredit: null,
  });
  const approvalOfferId = randomUUID();
  await store.saveDraftScheduleRuleAsAdmin(ADMIN, profile.providerId, approvalDraft.id, {
    ...schedule, id: approvalOfferId,
  }, null, approvalOfferId);
  const approvalCurrent = await publications.getAdminDraftProduct(ADMIN, profile.providerId, approvalDraft.id);
  await publications.saveSaleTermsAsAdmin(ADMIN, profile.providerId, approvalDraft.id, {
    expectedDraftVersion: approvalCurrent.version, expectedSaleTermsVersion: null,
    saleTerms: { offerPrices: null, childPricing: null, minimumParticipants: 1, minimumChargeableParticipants: 1, maxPartySize: 6, cancellationPolicy: "FREE_UNTIL_24H", cancellationWindowMinutesBeforeStart: 1440, cancellationRefundBasisPoints: 10_000, minimumAttendance: null, bookingQuestions: [], conditionsVersion: null },
  });
  await publications.reviewAdminDraftEnglish(ADMIN, profile.providerId, approvalDraft.id, approvalCurrent.version);
  const approvalPublication = await publications.publishAdminDraft(ADMIN, profile.providerId, approvalDraft.id, {
    expectedDraftVersion: approvalCurrent.version, expectedStateVersion: null, expectedSaleTermsVersion: 1,
    consentVersion: PUBLICATION_CONSENT, accepted: true, sellerConfirmationMethod: "WRITTEN", photoRightsConfirmed: true,
    payoutConsentVersion: "not-used-for-managed", accountCheck: { stripeConnectAccountRef: PLATFORM, checkedAtUtc: new Date().toISOString() },
  });
  assert.equal((await guests.publicBookingTerms(approvalDraft.slug))?.offers[0]?.acceptanceMode, "APPROVAL");
  const approvals = new ManagedBookingApprovalRepository(pool);
  const outbox = new GuestMailOutbox(pool);
  const offerId = approvalOfferId;
  const slug = approvalDraft.slug;
  const providerId = profile.providerId;
  const request = (email: string, offset: number, adults = 1) => bookingRequest(slug, offerId, day(offset), 1, email, adults);
  /**
   * Ages a request without waiting a day: it was made 23 hours ago and its hold ends `holdInMs` from now; its start is
   * `startInMs` from now when given. The snapshots are immutable, so the guard is lifted for this one statement (as the
   * managed sales test does for an expired hold).
   */
  async function age(publicBookingId: string, input: { readonly holdInMs: number; readonly startInMs?: number }): Promise<void> {
    await pool.query("ALTER TABLE bookings DISABLE TRIGGER bookings_protect_snapshots");
    try {
      await pool.query(
        `UPDATE bookings SET created_at=clock_timestamp()-interval '23 hours',
                hold_expires_at=clock_timestamp()+($2::double precision*interval '1 millisecond'),
                occurrence_snapshot=CASE WHEN $3::double precision IS NULL THEN occurrence_snapshot ELSE jsonb_set(occurrence_snapshot,'{startUtc}',
                  to_jsonb(to_char((clock_timestamp()+($3::double precision*interval '1 millisecond')) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) END
          WHERE public_booking_id=$1::uuid`, [publicBookingId, input.holdInMs, input.startInMs ?? null],
      );
      // What the request queued for its old end moves with it, as if the day had really passed: the "expired" mail and the release.
      await pool.query(
        `UPDATE outbox_messages SET available_at=clock_timestamp()+($2::double precision*interval '1 millisecond')
          WHERE aggregate_id=$1::text AND topic='managed.guest.request_expired'`, [publicBookingId, input.holdInMs],
      );
      await pool.query(
        `UPDATE calendar_outbox_events SET available_at=clock_timestamp()+($2::double precision*interval '1 millisecond')
          WHERE payload->>'cause'='booking_hold_expired'
            AND aggregate_id=(SELECT occurrence_id FROM bookings WHERE public_booking_id=$1::uuid)`, [publicBookingId, input.holdInMs],
      );
    } finally {
      await pool.query("ALTER TABLE bookings ENABLE TRIGGER bookings_protect_snapshots");
    }
  }
  const state = async (publicBookingId: string) => (await pool.query(
    `SELECT b.status,b.hold_expires_at,b.hold_expires_at > clock_timestamp() AS hold_live,b.occurrence_id,g.approval_status
       FROM bookings b JOIN booking_guests g ON g.provider_id=b.provider_id AND g.booking_id=b.id WHERE b.public_booking_id=$1::uuid`, [publicBookingId])).rows[0]!;
  return { db, pool, guests, store, approvals, outbox, request, age, state, providerId, slug };
}

describe("the approval sets the payment window to a day from the approval (#888)", { skip: databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false }, () => {
  it("lengthens a request answered late to a day from the approval, and moves the release and the expiry mail with it", async () => {
    const t = await setup("approval_window_extend");
    try {
      const requested = await t.guests.startGuestBooking(t.request("late@example.test", 2));
      await t.age(requested.publicBookingId, { holdInMs: HOUR_MS });
      const approved = await t.approvals.approve(ADMIN, requested.publicBookingId);
      assert.equal(approved.holdExtended, true);
      const expectedEnd = Date.now() + APPROVAL_PAYMENT_WINDOW_SECONDS * 1_000;
      const end = Date.parse(approved.booking.holdExpiresAtUtc);
      assert.ok(Math.abs(end - expectedEnd) < 60_000, `the hold ends a day from the approval, got ${approved.booking.holdExpiresAtUtc}`);
      const stored = await t.state(requested.publicBookingId);
      assert.equal(new Date(stored.hold_expires_at).toISOString(), approved.booking.holdExpiresAtUtc);
      assert.equal(stored.status, "HOLD");
      assert.equal(stored.approval_status, "APPROVED");
      // The calendar releases the seat at the new end, and the "request expired" mail waits for it too (one row, not a second).
      const releases = await t.pool.query("SELECT available_at FROM calendar_outbox_events WHERE aggregate_id=$1 AND payload->>'cause'='booking_hold_expired'", [stored.occurrence_id]);
      assert.ok(releases.rows.some((row) => Math.abs(new Date(row.available_at).getTime() - end) < 1_000), "a release is due at the new end");
      const expiry = await t.pool.query("SELECT available_at FROM outbox_messages WHERE aggregate_id=$1 AND topic='managed.guest.request_expired'", [requested.publicBookingId]);
      assert.equal(expiry.rows.length, 1);
      assert.ok(Math.abs(new Date(expiry.rows[0]!.available_at).getTime() - end) < 1_000);
    } finally { await t.db.dispose(); }
  });

  it("keeps the same seat held across the old end, and gives it back to nobody until the new one", async () => {
    const t = await setup("approval_window_seat");
    try {
      // A request for every seat; once its own day has lapsed unanswered, another guest may book the occurrence (as before)...
      const unanswered = await t.guests.startGuestBooking(t.request("unanswered@example.test", 3, 6));
      await t.age(unanswered.publicBookingId, { holdInMs: 1_200 });
      await sleep(1_500);
      const another = await t.guests.startGuestBooking(t.request("another@example.test", 3, 1));
      assert.equal((await t.state(another.publicBookingId)).status, "HOLD");
      // ...but an approved one keeps all its seats after the end of the day it was made in.
      const answered = await t.guests.startGuestBooking(t.request("answered@example.test", 4, 6));
      await t.age(answered.publicBookingId, { holdInMs: 1_200 });
      await t.approvals.approve(ADMIN, answered.publicBookingId);
      await sleep(1_500);
      await assert.rejects(t.guests.startGuestBooking(t.request("late-comer@example.test", 4, 1)), GuestCheckoutError);
      const held = await t.pool.query("SELECT status,hold_expires_at > clock_timestamp() AS live FROM bookings WHERE public_booking_id=$1::uuid", [answered.publicBookingId]);
      assert.deepEqual(held.rows[0], { status: "HOLD", live: true });
      // The sweep that marks lapsed holds EXPIRED leaves it alone: its hold has not lapsed.
      const swept = await withTransaction(t.pool, async (client) => { await lockProviderInventory(client, t.providerId); return expireLapsedHolds(client, t.providerId, 100); });
      // (The checkouts above already swept the unanswered one on their way, so this finds nothing left to release.)
      assert.equal(swept, 0);
      assert.equal((await t.state(answered.publicBookingId)).status, "HOLD");
      assert.equal((await t.state(unanswered.publicBookingId)).status, "EXPIRED");
    } finally { await t.db.dispose(); }
  });

  it("takes the payment after the old end, and sends no expiry mail at it", async () => {
    const t = await setup("approval_window_pay");
    try {
      const requested = await t.guests.startGuestBooking(t.request("payer@example.test", 2));
      await t.age(requested.publicBookingId, { holdInMs: 1_200 });
      await t.approvals.approve(ADMIN, requested.publicBookingId);
      await t.guests.attachCheckoutSession(requested.publicBookingId, "cs_test_window_pay");
      await sleep(1_500);
      // The old end has passed: the mail that was due then is not (it moved), so nothing tells the guest the request ended.
      const waiting = await t.pool.query("SELECT available_at > clock_timestamp() AS in_future FROM outbox_messages WHERE aggregate_id=$1 AND topic='managed.guest.request_expired' AND processed_at IS NULL", [requested.publicBookingId]);
      assert.deepEqual(waiting.rows, [{ in_future: true }]);
      const claimed = await t.outbox.claimManagedGuestMails({ limit: 25, leaseSeconds: 60 });
      assert.equal(claimed.mails.some((mail) => mail.email?.kind === "REQUEST_EXPIRED" && mail.email.publicBookingId === requested.publicBookingId), false);
      // The payment mail knows when the approval was made (so it can say when the window is shorter than a day) and where the hold now ends.
      const paymentMail = claimed.mails.find((mail) => mail.email?.kind === "PAYMENT_READY" && mail.email.publicBookingId === requested.publicBookingId)?.email;
      assert.ok(paymentMail?.approvedAtUtc && Math.abs(Date.parse(paymentMail.approvedAtUtc) - Date.now()) < 60_000);
      assert.ok(Date.parse(paymentMail.holdExpiresAtUtc) - Date.now() > 23 * HOUR_MS);
      const paid = await t.store.confirmBookingPayment({ providerId: t.providerId }, {
        publicBookingId: requested.publicBookingId, connectedAccountId: PLATFORM, stripePaymentRef: "pi_WindowPay1",
        stripeEventId: "evt_WindowPay1", stripeEventType: "checkout.session.completed", eventOccurredAtUtc: new Date().toISOString(), amount: 10_000, currency: "JPY",
      });
      assert.equal(paid.booking.status, "CONFIRMED", "paid inside the new window, not sent to review");
    } finally { await t.db.dispose(); }
  });

  it("does not let the expiry-mail job claim the old deadline while approval extends the hold", async () => {
    const t = await setup("approval_window_expiry_mail_race");
    const holdUpdateReached = deferred();
    const resumeApproval = deferred();
    let approvalPromise: ReturnType<ManagedBookingApprovalRepository["approve"]> | undefined;
    try {
      const requested = await t.guests.startGuestBooking(t.request("expiry-race@example.test", 2));
      const received = await t.outbox.claimManagedGuestMails({ limit: 25, leaseSeconds: 60 });
      const receivedMail = received.mails.find(
        (mail) => mail.email?.kind === "REQUEST_RECEIVED" && mail.email.publicBookingId === requested.publicBookingId,
      );
      assert.ok(receivedMail);
      await t.outbox.completeManagedGuestMail(receivedMail.id);

      await t.age(requested.publicBookingId, { holdInMs: 2_500 });
      const oldEnd = Date.parse((await t.state(requested.publicBookingId)).hold_expires_at);
      const approvalPool = new Proxy(t.pool, {
        get(target, property) {
          if (property === "connect") {
            return async () => {
              const client = await target.connect();
              return new Proxy(client, {
                get(clientTarget, clientProperty) {
                  if (clientProperty === "query") {
                    return async (...args: unknown[]) => {
                      const result = await Reflect.apply(clientTarget.query, clientTarget, args);
                      if (typeof args[0] === "string" && args[0].includes("UPDATE bookings b SET hold_expires_at=")) {
                        holdUpdateReached.resolve();
                        await resumeApproval.promise;
                      }
                      return result;
                    };
                  }
                  const value = Reflect.get(clientTarget, clientProperty, clientTarget);
                  return typeof value === "function" ? value.bind(clientTarget) : value;
                },
              });
            };
          }
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      }) as Pool;

      const pendingApproval = new ManagedBookingApprovalRepository(approvalPool).approve(ADMIN, requested.publicBookingId);
      approvalPromise = pendingApproval;
      await Promise.race([
        holdUpdateReached.promise,
        pendingApproval.then(() => { throw new Error("approval completed before the hold-update pause"); }),
      ]);
      await sleep(Math.max(0, oldEnd - Date.now() + 100));

      // The old deadline is due, but the approval transaction still owns the expiry row; SKIP LOCKED must leave it untouched.
      const whileApprovalOpen = await t.outbox.claimManagedGuestMails({ limit: 25, leaseSeconds: 60 });
      assert.equal(whileApprovalOpen.mails.length, 0);
      resumeApproval.resolve();
      const approved = await pendingApproval;
      assert.equal(approved.holdExtended, true);
      assert.ok(Date.parse(approved.booking.holdExpiresAtUtc) > oldEnd);

      // After commit, the same row is scheduled for the new end, so it is still not claimed at the original deadline.
      const afterCommit = await t.outbox.claimManagedGuestMails({ limit: 25, leaseSeconds: 60 });
      assert.equal(afterCommit.mails.length, 0);

      // Advance the synthetic deadline to exercise the new due time without waiting a day.
      await t.age(requested.publicBookingId, { holdInMs: 300 });
      await sleep(400);
      const atNewEnd = await t.outbox.claimManagedGuestMails({ limit: 25, leaseSeconds: 60 });
      const expiry = atNewEnd.mails.find((mail) => mail.email?.kind === "REQUEST_EXPIRED" && mail.email.publicBookingId === requested.publicBookingId);
      assert.ok(expiry, "the expiry mail becomes claimable at the extended deadline");
      await t.outbox.completeManagedGuestMail(expiry.id);
    } finally {
      resumeApproval.resolve();
      if (approvalPromise) await approvalPromise.catch(() => undefined);
      await t.db.dispose();
    }
  });

  it("is limited by the start less the booking cutoff, never shortens a hold, and refuses an approval with no time left to pay", async () => {
    const t = await setup("approval_window_cap");
    try {
      // 1 hour of the reply day left, the experience starts in 5 hours with a 60-minute cutoff: the window ends at the cutoff, 4 hours on.
      const near = await t.guests.startGuestBooking(t.request("near@example.test", 2));
      await t.age(near.publicBookingId, { holdInMs: HOUR_MS, startInMs: 5 * HOUR_MS });
      const approved = await t.approvals.approve(ADMIN, near.publicBookingId);
      assert.equal(approved.holdExtended, true);
      assert.ok(Math.abs(Date.parse(approved.booking.holdExpiresAtUtc) - (Date.now() + 4 * HOUR_MS)) < 60_000, approved.booking.holdExpiresAtUtc);
      // A hold that already outlasts the cutoff keeps what it had (it is never shortened), and nothing is recorded as lengthened.
      const keeps = await t.guests.startGuestBooking(t.request("keeps@example.test", 3));
      await t.age(keeps.publicBookingId, { holdInMs: 2 * HOUR_MS, startInMs: 2 * HOUR_MS });
      const before = new Date((await t.state(keeps.publicBookingId)).hold_expires_at).getTime();
      const kept = await t.approvals.approve(ADMIN, keeps.publicBookingId);
      assert.equal(kept.holdExtended, false);
      assert.equal(Date.parse(kept.booking.holdExpiresAtUtc), before);
      // No time to pay in: refused as before, and the request stays as it was (still pending, hold unchanged).
      const late = await t.guests.startGuestBooking(t.request("too-late@example.test", 4));
      await t.age(late.publicBookingId, { holdInMs: 20 * 60_000, startInMs: 20 * 60_000 });
      const lateBefore = new Date((await t.state(late.publicBookingId)).hold_expires_at).getTime();
      await assert.rejects(t.approvals.approve(ADMIN, late.publicBookingId), StoreConflictError);
      const lateAfter = await t.state(late.publicBookingId);
      assert.equal(lateAfter.approval_status, "PENDING");
      assert.equal(new Date(lateAfter.hold_expires_at).getTime(), lateBefore);
    } finally { await t.db.dispose(); }
  });

  it("leaves a request already approved, and a repeated approval, as they were", async () => {
    const t = await setup("approval_window_repeat");
    try {
      const first = await t.guests.startGuestBooking(t.request("repeat@example.test", 2));
      await t.age(first.publicBookingId, { holdInMs: HOUR_MS });
      const approved = await t.approvals.approve(ADMIN, first.publicBookingId);
      assert.equal(approved.holdExtended, true);
      const again = await t.approvals.approve(ADMIN, first.publicBookingId);
      assert.equal(again.holdExtended, false);
      assert.equal(again.booking.holdExpiresAtUtc, approved.booking.holdExpiresAtUtc);
      // Approved before this change: its hold is what the request made it, whatever is left.
      const legacy = await t.guests.startGuestBooking(t.request("legacy@example.test", 3));
      await t.age(legacy.publicBookingId, { holdInMs: HOUR_MS });
      await t.approvals.approve(ADMIN, legacy.publicBookingId);
      await t.age(legacy.publicBookingId, { holdInMs: HOUR_MS });
      const before = (await t.state(legacy.publicBookingId)).hold_expires_at;
      const unchanged = await t.approvals.approve(ADMIN, legacy.publicBookingId);
      assert.equal(unchanged.holdExtended, false);
      assert.equal(new Date((await t.state(legacy.publicBookingId)).hold_expires_at).getTime(), new Date(before).getTime());
      // The reply deadline is as it was: a request not answered within its day cannot be approved, and is not lengthened.
      const lapsed = await t.guests.startGuestBooking(t.request("lapsed@example.test", 4));
      await t.age(lapsed.publicBookingId, { holdInMs: -60_000 });
      const lapsedBefore = new Date((await t.state(lapsed.publicBookingId)).hold_expires_at).getTime();
      await assert.rejects(t.approvals.approve(ADMIN, lapsed.publicBookingId), StoreConflictError);
      assert.equal(new Date((await t.state(lapsed.publicBookingId)).hold_expires_at).getTime(), lapsedBefore);
    } finally { await t.db.dispose(); }
  });

  it("the trigger lengthens a live hold only for the named row, only forward, and refuses everything else", async () => {
    const t = await setup("approval_window_trigger");
    try {
      const mine = await t.guests.startGuestBooking(t.request("trigger-a@example.test", 2));
      const other = await t.guests.startGuestBooking(t.request("trigger-b@example.test", 3));
      const rowId = async (publicBookingId: string) => String((await t.pool.query("SELECT id FROM bookings WHERE public_booking_id=$1::uuid", [publicBookingId])).rows[0]!.id);
      const [mineId, otherId] = [await rowId(mine.publicBookingId), await rowId(other.publicBookingId)];
      const change = async (setting: string | null, sql: string, id: string) => {
        const client = await t.pool.connect();
        try {
          await client.query("BEGIN");
          if (setting !== null) await client.query("SELECT set_config('experience.hold_extension', $1, true)", [setting]);
          await client.query(sql, [id]);
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally { client.release(); }
      };
      const later = "UPDATE bookings SET hold_expires_at=hold_expires_at+interval '1 hour' WHERE id=$1::bigint";
      const earlier = "UPDATE bookings SET hold_expires_at=hold_expires_at-interval '1 minute' WHERE id=$1::bigint";
      await assert.rejects(change(null, later, mineId), /immutable/);
      await assert.rejects(change(otherId, later, mineId), /immutable/);
      await assert.rejects(change("", later, mineId), /immutable/);
      await assert.rejects(change(mineId, earlier, mineId), /immutable/);
      await assert.rejects(change(mineId, "UPDATE bookings SET status='EXPIRED', hold_expires_at=hold_expires_at+interval '1 hour' WHERE id=$1::bigint", mineId), /immutable/);
      await assert.rejects(change(mineId, "UPDATE bookings SET hold_expires_at=hold_expires_at+interval '1 hour', seats=seats+1 WHERE id=$1::bigint", mineId), /immutable/);
      // Another row's snapshots stay as they were whatever the setting names.
      await assert.rejects(change(mineId, "UPDATE bookings SET pricing_snapshot=pricing_snapshot || '{}'::jsonb || jsonb_build_object('x',1) WHERE id=$1::bigint", mineId), /immutable/);
      // Never past a day from now, and never past the start of the occurrence held (the setting names the row and the hold is live).
      await t.age(mine.publicBookingId, { holdInMs: HOUR_MS, startInMs: 72 * HOUR_MS });
      await assert.rejects(change(mineId, "UPDATE bookings SET hold_expires_at=clock_timestamp()+interval '25 hours' WHERE id=$1::bigint", mineId), /immutable/);
      await assert.rejects(change(mineId, "UPDATE bookings SET hold_expires_at=clock_timestamp()+interval '24 hours 5 minutes' WHERE id=$1::bigint", mineId), /immutable/);
      await change(mineId, "UPDATE bookings SET hold_expires_at=clock_timestamp()+interval '23 hours 59 minutes' WHERE id=$1::bigint", mineId);
      await t.age(mine.publicBookingId, { holdInMs: HOUR_MS, startInMs: 5 * HOUR_MS });
      await assert.rejects(change(mineId, "UPDATE bookings SET hold_expires_at=clock_timestamp()+interval '6 hours' WHERE id=$1::bigint", mineId), /immutable/);
      await change(mineId, "UPDATE bookings SET hold_expires_at=clock_timestamp()+interval '4 hours' WHERE id=$1::bigint", mineId);
      // A hold that has already lapsed is never brought back (its seats may be someone else's now).
      await t.age(other.publicBookingId, { holdInMs: -60_000 });
      await assert.rejects(change(otherId, later, otherId), /immutable/);
      // The one allowed change (a live hold, later, within a day and before the start).
      await t.age(mine.publicBookingId, { holdInMs: HOUR_MS, startInMs: 72 * HOUR_MS });
      const before = new Date((await t.state(mine.publicBookingId)).hold_expires_at).getTime();
      await change(mineId, later, mineId);
      assert.equal(new Date((await t.state(mine.publicBookingId)).hold_expires_at).getTime() - before, HOUR_MS);
      // Every other writer, which never sets the setting, is as it was: a booking's status and clock still change, and its hold does not.
      await change(null, "UPDATE bookings SET updated_at=clock_timestamp() WHERE id=$1::bigint", mineId);
      await assert.rejects(change(null, later, mineId), /immutable/);
      await change(null, "UPDATE bookings SET status='EXPIRED', updated_at=clock_timestamp() WHERE id=$1::bigint", mineId);
      assert.equal((await t.state(mine.publicBookingId)).status, "EXPIRED");
    } finally { await t.db.dispose(); }
  });

  it("reads a lengthened hold like any other: the unchanged writers see a later end, and it lapses at the new end as a hold does", async () => {
    const t = await setup("approval_window_old_readers");
    try {
      const requested = await t.guests.startGuestBooking(t.request("readers@example.test", 2));
      await t.age(requested.publicBookingId, { holdInMs: HOUR_MS });
      const approved = await t.approvals.approve(ADMIN, requested.publicBookingId);
      assert.equal(approved.holdExtended, true);
      // What the version before this one runs on the row (none of it has changed): the pending list, a repeated approval, a decline, the Session.
      const listed = (await t.approvals.listPending(ADMIN)).requests.find((item) => item.publicBookingId === requested.publicBookingId);
      assert.equal(listed?.status, "APPROVED");
      assert.equal(listed?.holdExpiresAtUtc, approved.booking.holdExpiresAtUtc);
      assert.equal(listed?.holdActive, true);
      await assert.rejects(t.approvals.decline(ADMIN, requested.publicBookingId), StoreConflictError);
      await t.guests.attachCheckoutSession(requested.publicBookingId, "cs_test_old_readers");
      // The new end comes (the time is brought forward, as the other tests do): the hold lapses, is swept, and the guest is told.
      await t.age(requested.publicBookingId, { holdInMs: 1_000 });
      await sleep(1_300);
      const swept = await withTransaction(t.pool, async (client) => { await lockProviderInventory(client, t.providerId); return expireLapsedHolds(client, t.providerId, 100); });
      assert.equal(swept, 1);
      assert.equal((await t.state(requested.publicBookingId)).status, "EXPIRED");
      const claimed = await t.outbox.claimManagedGuestMails({ limit: 25, leaseSeconds: 60 });
      const expiry = claimed.mails.find((mail) => mail.email?.kind === "REQUEST_EXPIRED" && mail.email.publicBookingId === requested.publicBookingId);
      assert.ok(expiry, "the request-expired mail is due at the new end");
    } finally { await t.db.dispose(); }
  });

  it("holds under a race of approving, declining and sweeping a hold at its old end: never approved and expired, never lengthened and released", async () => {
    const t = await setup("approval_window_race");
    try {
      const requests: { readonly id: string; readonly delay: number }[] = [];
      for (let index = 0; index < 8; index += 1) {
        const requested = await t.guests.startGuestBooking(t.request(`race-${index}@example.test`, 2 + (index % 4)));
        // Ends within a few hundred milliseconds, so the decisions meet the old end from both sides.
        await t.age(requested.publicBookingId, { holdInMs: 250 + index * 40 });
        requests.push({ id: requested.publicBookingId, delay: 200 + index * 40 });
      }
      const sweep = () => withTransaction(t.pool, async (client) => { await lockProviderInventory(client, t.providerId); return expireLapsedHolds(client, t.providerId, 100); });
      const outcomes = await Promise.all(requests.map(async ({ id, delay }, index) => {
        await sleep(delay);
        const settled = await Promise.allSettled([
          t.approvals.approve(ADMIN, id),
          t.approvals.approve(ADMIN, id),
          index % 2 === 0 ? t.approvals.decline(ADMIN, id) : sweep(),
        ]);
        return { id, approvals: settled.slice(0, 2), other: settled[2]! };
      }));
      await sleep(600);
      for (const { id, approvals, other } of outcomes) {
        const stored = await t.state(id);
        const approved = approvals.some((result) => result.status === "fulfilled");
        const declined = other.status === "fulfilled" && stored.approval_status === "DECLINED";
        for (const result of [...approvals, other]) if (result.status === "rejected") assert.ok(result.reason instanceof StoreConflictError, String(result.reason));
        if (approved) {
          assert.equal(declined, false, "approved and declined");
          assert.equal(stored.approval_status, "APPROVED");
          assert.equal(stored.status, "HOLD");
          assert.equal(stored.hold_live, true);
          assert.ok(new Date(stored.hold_expires_at).getTime() - Date.now() > 23 * HOUR_MS, "the approved hold is a day long");
        } else {
          assert.notEqual(stored.approval_status, "APPROVED", "approved with no approval answered");
          // Not lengthened: it ended at the old end (or was declined).
          assert.ok(new Date(stored.hold_expires_at).getTime() - Date.now() < HOUR_MS);
        }
      }
      // Every seat of a request not approved is free again, and the approved ones are held: no double take.
      const holding = await t.pool.query("SELECT count(*)::int AS n FROM bookings WHERE status='HOLD' AND hold_expires_at > clock_timestamp()");
      assert.equal(holding.rows[0]!.n, outcomes.filter(({ approvals }) => approvals.some((result) => result.status === "fulfilled")).length);
    } finally { await t.db.dispose(); }
  });
});
