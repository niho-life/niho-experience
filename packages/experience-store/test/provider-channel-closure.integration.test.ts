import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ScheduleRule } from "@niho-experience/experience-domain";
import { ChannelRuntime } from "../src/channels.ts";
import { StoreConflictError } from "../src/errors.ts";
import { ExperienceStore } from "../src/repository.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";

const databaseUrl = process.env.TEST_DATABASE_URL;
const command = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

describe("closed host external channel hand-off (#957)", { skip: databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false }, () => {
  it("keeps legacy PUBLISHED availability closed and atomically fences every channel after explicit staff confirmation", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "provider_channel_closure");
    const pool = db.pool;
    const now = new Date("2099-01-01T00:00:00.000Z");
    const admin = { actorId: "synthetic-admin" };
    const runtime = new ChannelRuntime(pool, {
      now: () => now,
      supportedAdapters: { "Airbnb/browser-v1@1": { canObserve: true, canClose: true, canOpen: true } },
    });
    try {
      await pool.query("INSERT INTO experience_providers (id) VALUES ('closed-provider')");
      await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role) VALUES ('closed-provider','owner','OWNER')");
      await pool.query(
        `INSERT INTO experience_products
          (provider_id,id,slug,status,public_title,content,currency,unit_amount,cancellation_terms_ref,
           seller_niho_account_ref,stripe_connect_account_ref,seller_display_name)
         VALUES ('closed-provider','tea','closed-tea','PUBLISHED','Synthetic tea','{}','JPY',1000,'terms','seller','acct_synthetic','Synthetic')`,
      );
      const rule: ScheduleRule = {
        id: "tea-am", timeZone: "Asia/Tokyo", startsOn: "2099-01-01", localStartTime: "10:00", durationMinutes: 60,
        capacity: 4, bookingCutoffMinutes: 30, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, recurrence: { kind: "DAILY" },
      };
      await new ExperienceStore(pool).saveScheduleRule({ providerId: "closed-provider", actorId: "owner" }, "tea", rule, null, command("95701"));
      await runtime.createExternalAccount(admin, {
        id: "closed-account", providerId: "closed-provider", site: "Airbnb", externalAccountId: "external-account",
        displayName: "Synthetic account", operatingModel: 2, active: true,
      }, command("95702"));
      await runtime.createListing(admin, {
        id: "closed-listing", providerId: "closed-provider", accountId: "closed-account", productId: "tea",
        externalProductId: "external-tea", externalOptionId: "morning", adapter: "browser-v1", adapterVersion: "1",
        connectionMode: "BROWSER", capabilities: { canObserve: true, canClose: true, canOpen: true }, active: true,
      }, command("95703"));
      await runtime.reconcileListing(admin, "closed-listing", command("95704"));
      assert.equal(Number((await pool.query("SELECT count(*) FROM channel_desired_states WHERE listing_id='closed-listing' AND desired_state='OPEN'")).rows[0]?.count), 56);

      // This deliberately leaves the legacy product status PUBLISHED and has no publication-state row.
      await pool.query("UPDATE experience_providers SET closed_at=$2,closed_by_actor_id='owner' WHERE id=$1", ["closed-provider", now]);
      await runtime.reconcileListing(admin, "closed-listing", command("95705"));
      assert.equal(Number((await pool.query("SELECT count(*) FROM channel_desired_states WHERE listing_id='closed-listing' AND desired_state='OPEN'")).rows[0]?.count), 0);

      const credential = await runtime.mintWorkerCredential(admin, "closure-studio", "Closure Studio", "2099-02-01T00:00:00.000Z", null, command("95706"));
      await runtime.assignWorkerAccount(admin, "closure-studio", "closed-account", null, command("95707"));
      const worker = await runtime.authenticateWorker(credential.bearerToken);
      const leased = await runtime.claim(worker);
      assert.ok(leased);
      assert.equal(leased.action, "SET_CLOSED");
      await assert.rejects(
        runtime.confirmProviderClosure(admin, "closed-provider", true, true, command("95708")),
        StoreConflictError,
      );
      await runtime.submitResult(worker, leased.id, {
        resultId: command("95709"), leaseToken: leased.leaseToken, outcome: "SUPERSEDED", stopped: true, target: leased.target,
      });

      const confirmed = await runtime.confirmProviderClosure(admin, "closed-provider", true, true, command("95710"));
      assert.deepEqual({ accounts: confirmed.accounts, listings: confirmed.listings }, { accounts: 1, listings: 1 });
      const account = (await pool.query("SELECT active,quarantine_reason FROM channel_external_accounts WHERE id='closed-account'")).rows[0];
      assert.deepEqual(account, { active: false, quarantine_reason: "MANUAL_HANDLING" });
      assert.equal((await pool.query("SELECT active FROM channel_listings WHERE id='closed-listing'")).rows[0]?.active, false);
      assert.equal((await pool.query("SELECT confirmed_by_actor_id FROM channel_provider_closure_confirmations WHERE provider_id='closed-provider'")).rows[0]?.confirmed_by_actor_id, admin.actorId);
      const overview = await runtime.runtimeOverview(admin, "closed-provider");
      assert.equal(overview.providerClosedAtUtc, now.toISOString());
      assert.equal(overview.closureConfirmedAtUtc, confirmed.confirmedAtUtc);

      const listing = (await runtime.listListings(admin, "closed-provider"))[0]!;
      await assert.rejects(runtime.updateListing(admin, listing.id, {
        externalProductId: listing.externalProductId,
        ...(listing.externalOptionId === undefined ? {} : { externalOptionId: listing.externalOptionId }),
        adapter: listing.adapter, adapterVersion: listing.adapterVersion, connectionMode: listing.connectionMode,
        capabilities: listing.capabilities, active: true,
      }, listing.mappingVersion, command("95711")));
      await assert.rejects(runtime.confirmProviderClosure(admin, "closed-provider", true, true, command("95712")), StoreConflictError);
    } finally {
      await db.dispose();
    }
  });
});
