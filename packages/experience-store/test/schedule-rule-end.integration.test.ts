import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DomainValidationError, addLocalDays, occurrenceIdFor, type ScheduleRule } from "@niho-experience/experience-domain";
import { StoreConflictError, StoreValidationError, type StoreConflictDetail } from "../src/errors.ts";
import { ExperienceStore } from "../src/repository.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";

/**
 * 「この日で終わりにする」(#866): ending a repeat on a day. A booking or a hold on a day after it refuses, naming the first such day;
 * bookings on or before it do not (those occurrences stay). Nothing is written when it is refused.
 */
const databaseUrl = process.env.TEST_DATABASE_URL;
const actor = { providerId: "provider-a", actorId: "owner-a" } as const;
const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
const day = (offset: number) => addLocalDays(today, offset);
const command = (suffix: number) => `00000000-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
const daily: ScheduleRule = {
  id: "daily", timeZone: "Asia/Tokyo", startsOn: day(5), localStartTime: "10:00", durationMinutes: 60, capacity: 4,
  bookingCutoffMinutes: 60, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, recurrence: { kind: "DAILY" },
};
const detailOf = async (work: () => Promise<unknown>): Promise<StoreConflictDetail | undefined> => {
  try { await work(); } catch (error) {
    assert.ok(error instanceof StoreConflictError, `expected a conflict, got ${String(error)}`);
    return error.detail;
  }
  assert.fail("expected the change to be refused");
};

describe("ending a repeat on a day", { skip: databaseUrl === undefined }, () => {
  it("ends it where asked, refuses a hold or a confirmed booking on a later day naming the first, and writes nothing when refused", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "rule_end", { max: 4 });
    try {
      const pool = db.pool;
      await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-a')");
      await pool.query("INSERT INTO provider_memberships (provider_id, member_identity_id, role) VALUES ('provider-a','owner-a','OWNER')");
      const store = new ExperienceStore(pool);
      await store.createProduct(actor, {
        id: "tea", slug: "tea", status: "PUBLISHED", publicTitle: "Synthetic tea", content: {}, currency: "JPY", unitAmount: 1000, cancellationTermsRef: "terms",
        sellerNihoAccountRef: "seller", stripeConnectAccountRef: "acct_synthetic", sellerDisplayName: "Synthetic Seller",
      });
      await store.saveScheduleRule(actor, "tea", daily, null, command(1));
      const version = () => store.listSchedule(actor, "tea").then((views) => views.find((view) => view.rule.rule.id === "daily")!.rule);
      const ended = (endsOn: string) => ({ ...daily, endsOn });
      const stored = await version();

      // A hold on day 15 and a confirmed booking on day 20.
      const hold = await store.createBookingHold(actor, { productId: "tea", occurrenceId: occurrenceIdFor("daily", day(15)), seats: 1, idempotencyKey: "hold-15" });
      const paid = await store.createBookingHold(actor, { productId: "tea", occurrenceId: occurrenceIdFor("daily", day(20)), seats: 1, idempotencyKey: "paid-20" });
      await store.confirmBookingPayment({ providerId: actor.providerId }, {
        publicBookingId: paid.publicBookingId, connectedAccountId: "acct_synthetic", stripePaymentRef: "pi_synthetic", stripeEventId: "evt_synthetic",
        stripeEventType: "checkout.session.completed", eventOccurredAtUtc: new Date().toISOString(), amount: 1000, currency: "JPY",
      });

      // Ending before the hold: refused, and the first day after the end that has one is named (the hold, not the booking further on).
      assert.deepEqual(await detailOf(() => store.shortenScheduleRule(actor, "tea", ended(day(10)), stored.version, command(2))), { reason: "HAS_RESERVATIONS", scope: "AFTER_END", firstLocalDate: day(15) });
      // Ending on the hold's own day keeps that occurrence, so only the confirmed booking after it refuses.
      assert.deepEqual(await detailOf(() => store.shortenScheduleRule(actor, "tea", ended(day(15)), stored.version, command(3))), { reason: "HAS_RESERVATIONS", scope: "AFTER_END", firstLocalDate: day(20) });
      // Nothing was written by either refusal.
      assert.equal((await version()).version, stored.version);
      assert.equal((await version()).rule.endsOn, undefined);

      // The day of the last booking is fine, and the repeat now ends there.
      const receipt = await store.shortenScheduleRule(actor, "tea", ended(day(20)), stored.version, command(4));
      assert.equal(receipt.repeated, false);
      const after = await version();
      assert.equal(after.rule.endsOn, day(20));
      assert.equal(after.version, stored.version + 1);
      // A resend of the saved command answers with the receipt, not a conflict on the version that has moved.
      assert.equal((await store.shortenScheduleRule(actor, "tea", ended(day(20)), stored.version, command(4))).repeated, true);

      // Only a shorter end date is allowed: the same, later or no end date is a validation error; another version is a conflict.
      await assert.rejects(() => store.shortenScheduleRule(actor, "tea", ended(day(20)), after.version, command(5)), StoreValidationError);
      await assert.rejects(() => store.shortenScheduleRule(actor, "tea", ended(day(30)), after.version, command(6)), StoreValidationError);
      // Before the start is refused by the rule itself.
      await assert.rejects(() => store.shortenScheduleRule(actor, "tea", ended(day(2)), after.version, command(7)), DomainValidationError);
      assert.deepEqual(await detailOf(() => store.shortenScheduleRule(actor, "tea", ended(day(19)), after.version + 3, command(8))), { reason: "VERSION" });
      await assert.rejects(() => store.shortenScheduleRule(actor, "tea", { ...ended(day(19)), capacity: 9 }, after.version, command(9)), StoreValidationError);

      // A cancelled booking and an expired hold no longer stand in the way: cancel the hold's booking, then end before it.
      await pool.query("UPDATE bookings SET status='CANCELLED' WHERE public_booking_id=$1", [hold.publicBookingId]).catch(() => undefined);
      await pool.query("UPDATE bookings SET hold_expires_at = clock_timestamp() - interval '1 minute' WHERE public_booking_id=$1 AND status='HOLD'", [hold.publicBookingId]);
      assert.deepEqual(await detailOf(() => store.shortenScheduleRule(actor, "tea", ended(day(10)), after.version, command(10))), { reason: "HAS_RESERVATIONS", scope: "AFTER_END", firstLocalDate: day(20) });
    } finally {
      await db.dispose();
    }
  });

  it("also refuses a day after the end that has a payment under review: it holds no seat, but the money is in and support has yet to settle it", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "rule_end_review", { max: 4 });
    try {
      const pool = db.pool;
      await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-a')");
      await pool.query("INSERT INTO provider_memberships (provider_id, member_identity_id, role) VALUES ('provider-a','owner-a','OWNER')");
      const store = new ExperienceStore(pool);
      await store.createProduct(actor, {
        id: "tea", slug: "tea", status: "PUBLISHED", publicTitle: "Synthetic tea", content: {}, currency: "JPY", unitAmount: 1000, cancellationTermsRef: "terms",
        sellerNihoAccountRef: "seller", stripeConnectAccountRef: "acct_synthetic", sellerDisplayName: "Synthetic Seller",
      });
      await store.saveScheduleRule(actor, "tea", daily, null, command(1));
      const stored = (await store.listSchedule(actor, "tea")).find((view) => view.rule.rule.id === "daily")!.rule;
      const review = await store.createBookingHold(actor, { productId: "tea", occurrenceId: occurrenceIdFor("daily", day(15)), seats: 1, idempotencyKey: "review-15" });
      // A late payment for a released hold leaves the booking under review.
      await pool.query("UPDATE bookings SET status='PAYMENT_REVIEW' WHERE public_booking_id=$1", [review.publicBookingId]);
      assert.equal((await pool.query("SELECT status FROM bookings WHERE public_booking_id=$1", [review.publicBookingId])).rows[0].status, "PAYMENT_REVIEW");
      assert.deepEqual(await detailOf(() => store.shortenScheduleRule(actor, "tea", { ...daily, endsOn: day(10) }, stored.version, command(2))), { reason: "HAS_RESERVATIONS", scope: "AFTER_END", firstLocalDate: day(15) });
      assert.equal((await store.listSchedule(actor, "tea"))[0]!.rule.rule.endsOn, undefined);
      // Ending on that day keeps its occurrence, so the review can still be settled against it.
      assert.equal((await store.shortenScheduleRule(actor, "tea", { ...daily, endsOn: day(15) }, stored.version, command(3))).repeated, false);
    } finally {
      await db.dispose();
    }
  });
});
