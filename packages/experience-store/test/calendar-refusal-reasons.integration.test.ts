import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addLocalDays, occurrenceIdFor, type ScheduleRule } from "@niho-experience/experience-domain";
import { StoreConflictError, type StoreConflictDetail } from "../src/errors.ts";
import { ExperienceStore } from "../src/repository.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";

/**
 * A refused calendar change says why (#866), so the host's screen can name what to fix. The message stays for logs; `detail` is
 * what the screen reads. It names an occurrence of the same product only: no booking, guest or other product.
 */
const databaseUrl = process.env.TEST_DATABASE_URL;
const actor = { providerId: "provider-a", actorId: "owner-a" } as const;
/** The overlap check looks 89 days ahead of today, so the dates here follow today (Japan). */
const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
const day = (offset: number) => addLocalDays(today, offset);
const command = (suffix: number) => `00000000-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
const rule = (id: string, over: Partial<ScheduleRule> = {}): ScheduleRule => ({
  id, timeZone: "Asia/Tokyo", startsOn: day(10), endsOn: day(12), localStartTime: "10:00", durationMinutes: 60, capacity: 2,
  bookingCutoffMinutes: 60, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, recurrence: { kind: "DAILY" }, ...over,
});
const detailOf = async (work: () => Promise<unknown>): Promise<StoreConflictDetail | undefined> => {
  try { await work(); } catch (error) {
    assert.ok(error instanceof StoreConflictError, `expected a conflict, got ${String(error)}`);
    return error.detail;
  }
  assert.fail("expected the change to be refused");
};

describe("calendar refusal reasons", { skip: databaseUrl === undefined }, () => {
  it("names the occurrence in the way, a booking on the rule or the occurrence, and a version that moved on", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "refusal_reasons", { max: 4 });
    try {
      const pool = db.pool;
      await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-a')");
      await pool.query("INSERT INTO provider_memberships (provider_id, member_identity_id, role) VALUES ('provider-a','owner-a','OWNER')");
      const store = new ExperienceStore(pool);
      await store.createProduct(actor, {
        id: "tea", slug: "tea", status: "PUBLISHED", publicTitle: "Synthetic tea", content: {}, currency: "JPY", unitAmount: 1000, cancellationTermsRef: "terms",
        sellerNihoAccountRef: "seller", stripeConnectAccountRef: "acct_synthetic", sellerDisplayName: "Synthetic Seller",
      });
      const first = rule("morning");
      await store.saveScheduleRule(actor, "tea", first, null, command(1));

      // Another rule of the same product, half an hour into the first one: the first thing in the way is named.
      assert.deepEqual(await detailOf(() => store.saveScheduleRule(actor, "tea", rule("late-morning", { localStartTime: "10:30" }), null, command(2))), {
        reason: "OVERLAP", with: { localDate: day(10), localStartTime: "10:00", durationMinutes: 60, sameRule: false },
      });
      // A hold on the rule: the rule's time cannot change; the occurrence cannot be moved. Each says which.
      const occurrenceId = occurrenceIdFor("morning", day(11));
      await store.createBookingHold(actor, { productId: "tea", occurrenceId, seats: 1, idempotencyKey: "hold-a" });
      const saved = (await store.listSchedule(actor, "tea")).find((view) => view.rule.rule.id === "morning")!.rule;
      assert.deepEqual(await detailOf(() => store.saveScheduleRule(actor, "tea", { ...first, localStartTime: "11:00" }, saved.version, command(4))), { reason: "HAS_RESERVATIONS", scope: "RULE" });
      assert.deepEqual(await detailOf(() => store.saveOccurrenceOverride(actor, "tea", "morning", { kind: "RESCHEDULE", occurrenceId, localDate: day(11), localStartTime: "15:00" }, null, command(5))), { reason: "HAS_RESERVATIONS", scope: "OCCURRENCE" });

      // Someone saved first: the version the form was opened on is not the current one.
      const free = occurrenceIdFor("morning", day(12));
      const closed = await store.setOccurrenceSalesState(actor, "tea", "morning", { occurrenceId: free, desiredState: "CLOSED" }, null, command(6));
      // Reopening a closed occurrence onto another open one of the product is refused as an overlap too.
      await store.saveScheduleRule(actor, "tea", rule("closed-day", { startsOn: day(12), endsOn: day(12), localStartTime: "10:30" }), null, command(9));
      assert.deepEqual(await detailOf(() => store.setOccurrenceSalesState(actor, "tea", "morning", { occurrenceId: free, desiredState: "OPEN" }, closed.version, command(10))), {
        reason: "OVERLAP", with: { localDate: day(12), localStartTime: "10:30", durationMinutes: 60, sameRule: false },
      });
      assert.deepEqual(await detailOf(() => store.setOccurrenceSalesState(actor, "tea", "morning", { occurrenceId: free, desiredState: "OPEN" }, null, command(7))), { reason: "VERSION" });
      assert.deepEqual(await detailOf(() => store.saveScheduleRule(actor, "tea", { ...first, capacity: 3 }, saved.version + 5, command(8))), { reason: "VERSION" });

      // A caller's beforeWrite (the host route's check that a start has not begun) refuses a new command and writes nothing,
      // but is not asked about a resend of a command already saved: that still answers with its receipt.
      const refuse = () => { throw new Error("refused by the caller"); };
      const lone = rule("lone", { startsOn: day(40), endsOn: day(40) });
      await assert.rejects(() => store.saveScheduleRule(actor, "tea", lone, null, command(20), { beforeWrite: refuse }), /refused by the caller/);
      assert.equal((await pool.query("SELECT 1 FROM schedule_rules WHERE provider_id='provider-a' AND id='lone'")).rowCount, 0);
      const savedLone = await store.saveScheduleRule(actor, "tea", lone, null, command(21));
      assert.equal(savedLone.repeated, false);
      assert.equal((await store.saveScheduleRule(actor, "tea", lone, null, command(21), { beforeWrite: refuse })).repeated, true);
      const loneOccurrence = occurrenceIdFor("lone", day(40));
      const move = { kind: "RESCHEDULE", occurrenceId: loneOccurrence, localDate: day(41), localStartTime: "15:00" } as const;
      await assert.rejects(() => store.saveOccurrenceOverride(actor, "tea", "lone", move, null, command(22), { beforeWrite: refuse }), /refused by the caller/);
      assert.equal((await pool.query("SELECT 1 FROM schedule_occurrence_overrides WHERE provider_id='provider-a' AND rule_id='lone'")).rowCount, 0);
      assert.equal((await store.saveOccurrenceOverride(actor, "tea", "lone", move, null, command(23))).repeated, false);
      assert.equal((await store.saveOccurrenceOverride(actor, "tea", "lone", move, null, command(23), { beforeWrite: refuse })).repeated, true);
    } finally {
      await db.dispose();
    }
  });
});
