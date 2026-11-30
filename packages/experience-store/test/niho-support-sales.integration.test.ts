import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import type { Pool } from "pg";
import { addLocalDays, type ScheduleRule } from "@niho-experience/experience-domain";
import { ProviderAgentSales } from "../src/agent-sales.ts";
import { BookingCancellations } from "../src/booking-cancellations.ts";
import { StoreAccessDeniedError, StoreConflictError, StoreNotFoundError } from "../src/errors.ts";
import { ExperiencePublicationBlockedError, ExperiencePublicationRepository, type NihoSupportPublishCheck } from "../src/experience-publication.ts";
import { GuestBookingRepository, type StartGuestBookingInput } from "../src/guest-bookings.ts";
import { GuestMailOutbox } from "../src/guest-mail-outbox.ts";
import { HostAccounts } from "../src/host-accounts.ts";
import { ManagedExperienceSalesRepository } from "../src/managed-sales.ts";
import { ManagedBookingApprovalRepository } from "../src/managed-booking-approvals.ts";
import { ProviderNihoSupportSales, type NihoSupportChoiceInput } from "../src/niho-support-sales.ts";
import { ProviderSellerDisclosureRepository } from "../src/provider-seller-disclosures.ts";
import { ExperienceStore } from "../src/repository.ts";
import { salesKindOf } from "../src/sales-kind.ts";
import type { HostActor } from "../src/types.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";
import { seedNotificationAddresses } from "./helpers/notification-address.ts";

/*
 * #507: the new NIHOサポート 15%. NIHO is the seller, the guest pays the platform account, and the host needs no Stripe seller account or seller
 * profile. Real schema, synthetic data. Needs TEST_DATABASE_URL (skipped without it).
 */
const databaseUrl = process.env.TEST_DATABASE_URL;
const skip = databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false;
const PROVIDER = "provider-niho-support";
const PLATFORM = "acct_PlatformSynthetic1";
const CONSENT = "publication-niho-support-synthetic-v1";
const AGREEMENT = "niho-support-synthetic-v1";
const SELLER = { legalName: "Synthetic NIHO Seller KK", disclosureUrl: "https://travel-stg.example.test/legal", sellerRef: "niho-support-seller-synthetic", platformAccountId: PLATFORM };
const CHECKS = { manuscriptReady: true, photosReady: true } as const;
const ADMIN = { actorId: "admin-niho-support-synthetic" } as const;
const emptyQuestions = createHash("sha256").update("[]").digest("hex");
const manuscript = {
  lead: "A synthetic lead.", description: "A synthetic description.", facts: { language: "English" },
  highlights: ["A synthetic highlight."], included: ["Synthetic materials"], notIncluded: [],
  knowBeforeYouGo: ["Synthetic guidance."], notSuitableFor: [], timeline: [],
  meetingOverview: "Near a synthetic station.", meetingPointDisclosure: "AFTER_BOOKING", meetingPoint: null,
} as const;

const day = (offset: number) => addLocalDays(new Date(Date.now() + 9 * 60 * 60 * 1_000).toISOString().slice(0, 10), offset);

async function withDb(run: (pool: Pool) => Promise<void>): Promise<void> {
  const db = await createIsolatedDatabase(databaseUrl, "niho_support_sales", { max: 6 });
  try { await run(db.pool); } finally { await db.dispose(); }
}

/** A provider with an ACTIVE host account as its OWNER and a public profile, and no seller profile and no Stripe account. */
async function owner(pool: Pool, providerId = PROVIDER, email = "niho-support-owner@example.test"): Promise<HostActor> {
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

const choice = (over: Partial<NihoSupportChoiceInput> = {}): NihoSupportChoiceInput => ({
  commandId: randomUUID(), expectedStateVersion: null, agreementVersion: AGREEMENT, accepted: true, seller: SELLER, ...over,
});

/** A draft with a schedule, a photo and sale terms, ready to choose a plan and open. */
async function product(pool: Pool, actor: HostActor, slug = "niho-support-walk") {
  const publications = new ExperiencePublicationRepository(pool);
  const draft = await publications.createDraft(actor, { slug, publicTitle: "Synthetic NIHO support walk", content: manuscript, currency: "JPY", unitAmount: 10_000 });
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
  return { draft, rule };
}

const fresh = () => ({ stripeConnectAccountRef: PLATFORM, checkedAtUtc: new Date().toISOString() });
const check = (over: Partial<NihoSupportPublishCheck> = {}): NihoSupportPublishCheck => ({
  agreementVersion: AGREEMENT, sellerDisplayName: SELLER.legalName, sellerNihoAccountRef: SELLER.sellerRef, accountCheck: fresh(), ...over,
});
/** `null` sends no check at all (a default would fill `undefined`). */
async function open(pool: Pool, actor: HostActor, productId: string, nihoSupportCheck: NihoSupportPublishCheck | null = check()) {
  const publications = new ExperiencePublicationRepository(pool);
  const current = await publications.getProduct(actor, productId);
  const state = await publications.getState(actor, productId);
  return publications.openBooking(actor, productId, {
    expectedDraftVersion: current.version, expectedStateVersion: state?.version ?? null, consentVersion: CONSENT, checks: CHECKS,
    ...(nihoSupportCheck ? { nihoSupportCheck } : {}),
  });
}

const request = (slug: string, offerId: string, email: string, over: Partial<StartGuestBookingInput> = {}): StartGuestBookingInput => ({
  slug, offerId, occurrenceDate: day(3), adultCount: 1, childCount: 0, expectedTotalYen: 10_000, bookingQuestionsFingerprint: emptyQuestions,
  answers: [], termsConsentVersion: CONSENT, currentConsentVersion: CONSENT, conditionsConsentVersion: null, salesPlanRevision: 1,
  guestName: "Synthetic Guest", guestEmail: email, guestLanguage: "JA", clientRequestKey: randomUUID(), ...over,
});

const reasons = async (promise: Promise<unknown>) => {
  try { await promise; } catch (error) { return error instanceof ExperiencePublicationBlockedError ? [...error.blockers] : [String(error)]; }
  return [];
};

describe("migration 0101/0109: the NIHO support revision", { skip }, () => {
  it("allows only NIHO's own seller on a platform charge at 15%, and leaves every old plan's shape as it was", async () => {
    await withDb(async (pool) => {
      const actor = await owner(pool);
      const { draft } = await product(pool, actor);
      const insert = (values: Record<string, unknown>) => {
        const row = { provider_id: PROVIDER, product_id: draft.id, revision: 1, plan: "NIHO_SUPPORT_15", charge_mode: "PLATFORM", provider_public_profile_version: 1,
          seller_display_name: "S", seller_disclosure_url: "https://example.test/s", seller_niho_account_ref: "niho-seller", stripe_account_ref: PLATFORM,
          fee_basis_points: 1500, agreement_version: "v1", agreement_confirmed_by: "someone", agreement_confirmation_method: "OWNER_WEB", agreement_confirmed_at: new Date().toISOString(), ...values };
        const keys = Object.keys(row);
        return pool.query(`INSERT INTO experience_product_sales_plan_versions (${keys.join(",")}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(",")})`, Object.values(row));
      };
      await assert.rejects(insert({ charge_mode: "CONNECT_DIRECT" }), { code: "23514" }, "not a Direct charge");
      await assert.rejects(insert({ fee_basis_points: 1000 }), { code: "23514" });
      await assert.rejects(insert({ fee_basis_points: 2000 }), { code: "23514" });
      await assert.rejects(insert({ seller_niho_account_ref: `agt_${"a".repeat(32)}` }), { code: "23514" }, "never a host's agent reference");
      await assert.rejects(insert({ pilot_approved: true }), { code: "23514" });
      await assert.rejects(insert({ activated_by_admin_actor_id: "admin" }), { code: "23514" });
      await assert.rejects(insert({ agreement_confirmation_method: "WRITTEN" }), { code: "23514" });
      await assert.rejects(insert({ payout_delay_days: 3 }), { code: "23514" }, "no 代理受領 values");
      await assert.rejects(insert({ receiving_agent_name: "x" }), { code: "23514" });
      await assert.rejects(insert({ payment_due_days: 10 }), { code: "23514" });
      await insert({ acceptance_mode: "APPROVAL" });
      assert.deepEqual((await pool.query("SELECT seller_party,acceptance_mode FROM experience_product_sales_plan_versions WHERE revision=1")).rows[0],
        { seller_party: "NIHO", acceptance_mode: "APPROVAL" });
      await assert.rejects(pool.query("UPDATE experience_product_sales_plan_versions SET fee_basis_points=1500 WHERE revision=1"), /immutable/);

      // The old plans keep their shapes and their computed seller.
      await insert({ revision: 2, plan: "SUPPORTED_15", charge_mode: "CONNECT_DIRECT", stripe_account_ref: "acct_SyntheticDirect1" });
      await insert({ revision: 3, plan: "INDEPENDENT_10", charge_mode: "CONNECT_DIRECT", fee_basis_points: 1000, stripe_account_ref: "acct_SyntheticDirect1" });
      await insert({ revision: 4, plan: "MANAGED_20", fee_basis_points: 2000, payment_due_days: 10, pilot_approved: true, activated_by_admin_actor_id: "admin" });
      await insert({ revision: 5, plan: "SUPPORTED_15", seller_niho_account_ref: `agt_${"b".repeat(32)}`, payout_delay_days: 3, receiving_agent_name: "Synthetic Receiver KK" });
      assert.deepEqual((await pool.query("SELECT revision,plan,seller_party FROM experience_product_sales_plan_versions ORDER BY revision")).rows,
        [{ revision: "1", plan: "NIHO_SUPPORT_15", seller_party: "NIHO" }, { revision: "2", plan: "SUPPORTED_15", seller_party: "PROVIDER" },
          { revision: "3", plan: "INDEPENDENT_10", seller_party: "PROVIDER" }, { revision: "4", plan: "MANAGED_20", seller_party: "NIHO" },
          { revision: "5", plan: "SUPPORTED_15", seller_party: "PROVIDER" }]);
    });
  });
});

describe("choosing NIHO support", { skip }, () => {
  it("needs no seller profile, Stripe account or seller disclosure; writes the revision, state and the product's seller together, once per command", async () => {
    await withDb(async (pool) => {
      const actor = await owner(pool);
      const sales = new ProviderNihoSupportSales(pool);
      const { draft } = await product(pool, actor);
      const before = await new ExperiencePublicationRepository(pool).getProduct(actor, draft.id);
      assert.equal(before.seller, null);

      const input = choice();
      const chosen = await sales.choose(actor, draft.id, input);
      assert.equal(chosen.replayed, false);
      const { current } = chosen.state;
      assert.deepEqual([current.revision, current.plan, current.chargeMode, current.sellerParty, current.feeBasisPoints, current.payoutDelayDays, current.receivingAgentName, current.acceptanceMode],
        [1, "NIHO_SUPPORT_15", "PLATFORM", "NIHO", 1500, null, null, "INSTANT"]);
      assert.deepEqual([current.sellerDisplayName, current.stripeAccountRef, current.sellerNihoAccountRef, current.sellerDisclosureUrl, current.agreementVersion, current.agreementConfirmedBy, current.agreementConfirmationMethod],
        [SELLER.legalName, PLATFORM, SELLER.sellerRef, SELLER.disclosureUrl, AGREEMENT, actor.actorId, "OWNER_WEB"]);
      assert.equal(salesKindOf({ chargeMode: current.chargeMode, salesPlan: current.plan, sellerParty: current.sellerParty, feeBasisPoints: current.feeBasisPoints }), "NIHO_SUPPORT_15");
      const after = await new ExperiencePublicationRepository(pool).getProduct(actor, draft.id);
      assert.deepEqual(after.seller, { sellerNihoAccountRef: SELLER.sellerRef, stripeConnectAccountRef: PLATFORM, sellerDisplayName: SELLER.legalName });
      assert.equal(after.version, before.version + 1);
      for (const table of ["experience_host_seller_profiles", "provider_agent_sales_consents", "provider_payout_account_consents", "experience_connect_accounts"]) {
        assert.equal((await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]?.n, 0, `${table} is untouched`);
      }

      const again = await sales.choose(actor, draft.id, input);
      assert.equal(again.replayed, true);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM experience_product_sales_plan_versions")).rows[0]?.n, 1);
      await assert.rejects(sales.choose(actor, draft.id, { ...input, agreementVersion: "niho-support-synthetic-v2" }), StoreConflictError);
      await assert.rejects(sales.choose(actor, draft.id, { ...input, acceptanceMode: "APPROVAL" }), StoreConflictError);
      await assert.rejects(sales.choose(actor, draft.id, choice()), StoreConflictError, "a stale state version");
    });
  });

  it("refuses a non-OWNER, a NIHO user, a bad seller, a product that has a seller or is on another plan; chooses again only while bookings are stopped", async () => {
    await withDb(async (pool) => {
      const actor = await owner(pool);
      const sales = new ProviderNihoSupportSales(pool);
      const publications = new ExperiencePublicationRepository(pool);
      const { draft } = await product(pool, actor);
      const accounts = new HostAccounts(pool);
      const editor = await accounts.provisionHostAccount({ email: "niho-support-editor@example.test", nowUtc: new Date().toISOString() });
      await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ($1,$2,'EDITOR',true)", [PROVIDER, editor.hostAccountId]);
      await assert.rejects(sales.choose({ providerId: PROVIDER, actorId: editor.hostAccountId }, draft.id, choice()), StoreAccessDeniedError);
      await assert.rejects(sales.choose({ providerId: PROVIDER, actorId: "niho-user-1" }, draft.id, choice()), StoreAccessDeniedError);
      await assert.rejects(sales.choose(actor, draft.id, choice({ accepted: false as never })));
      await assert.rejects(sales.choose(actor, draft.id, choice({ seller: { ...SELLER, sellerRef: `agt_${"a".repeat(32)}` } })));
      await assert.rejects(sales.choose(actor, draft.id, choice({ seller: { ...SELLER, platformAccountId: "acct_x" } })));

      const first = await sales.choose(actor, draft.id, choice());
      await open(pool, actor, draft.id);
      await assert.rejects(sales.choose(actor, draft.id, choice({ expectedStateVersion: first.state.version })), /Stop taking bookings/);
      const state = await publications.getState(actor, draft.id);
      await publications.stopBooking(actor, draft.id, state!.version);
      const second = await sales.choose(actor, draft.id, choice({ expectedStateVersion: first.state.version, agreementVersion: "niho-support-synthetic-v2" }));
      assert.deepEqual([second.state.current.revision, second.state.current.agreementVersion, second.state.current.acceptanceMode], [2, "niho-support-synthetic-v2", "INSTANT"]);
      assert.equal((await pool.query("SELECT acceptance_mode FROM experience_product_sales_plan_versions WHERE product_id=$1 AND revision=1", [draft.id])).rows[0]?.acceptance_mode, "INSTANT", "the historical seller revision stays unchanged");

      // A product on another plan cannot move here, and a product that already has a seller (a legacy Direct product) is not given NIHO's.
      const other = await product(pool, actor, "niho-support-other");
      await pool.query(
        `INSERT INTO experience_product_sales_plan_versions (provider_id,product_id,revision,plan,charge_mode,provider_public_profile_version,seller_display_name,seller_disclosure_url,
           seller_niho_account_ref,stripe_account_ref,fee_basis_points,agreement_version,agreement_confirmed_by,agreement_confirmation_method,agreement_confirmed_at,payment_due_days,pilot_approved,activated_by_admin_actor_id,acceptance_mode)
         VALUES ($1,$2,1,'MANAGED_20','PLATFORM',1,'N','https://example.test/n','niho-seller',$3,2000,'v','a','WRITTEN',clock_timestamp(),10,true,'admin','APPROVAL')`, [PROVIDER, other.draft.id, PLATFORM]);
      await pool.query("INSERT INTO experience_product_sales_plan_states (provider_id,product_id,current_revision) VALUES ($1,$2,1)", [PROVIDER, other.draft.id]);
      await assert.rejects(sales.choose(actor, other.draft.id, choice({ expectedStateVersion: 1 })), /another plan/);
      const managed = new ManagedExperienceSalesRepository(pool);
      const switchCommand = randomUUID();
      const transition = await managed.beginOwnerSwitch(actor, other.draft.id, {
        commandId: switchCommand, expectedVersion: 1, plan: "NIHO_SUPPORT_15", agreementVersion: AGREEMENT,
        agreementConfirmedAtUtc: new Date().toISOString(), requireBookingsStopped: true,
        nihoSupportSeller: {
          legalSellerName: SELLER.legalName, commercialTransactionsUrl: SELLER.disclosureUrl,
          sellerNihoAccountRef: SELLER.sellerRef, platformAccountId: SELLER.platformAccountId,
        },
      });
      assert.deepEqual([transition.state.pending?.plan, transition.state.pending?.acceptanceMode, transition.openCheckouts.length], ["NIHO_SUPPORT_15", "APPROVAL", 0]);
      await assert.rejects(managed.beginOwnerSwitch(actor, other.draft.id, {
        commandId: switchCommand, expectedVersion: transition.state.version, plan: "NIHO_SUPPORT_15", agreementVersion: "other-terms",
        agreementConfirmedAtUtc: new Date().toISOString(), requireBookingsStopped: true,
        nihoSupportSeller: {
          legalSellerName: SELLER.legalName, commercialTransactionsUrl: SELLER.disclosureUrl,
          sellerNihoAccountRef: SELLER.sellerRef, platformAccountId: SELLER.platformAccountId,
        },
      }), /already used/);
      const switched = await managed.finalizeSwitch(actor, other.draft.id, switchCommand, transition.state.version);
      assert.deepEqual([switched.current.plan, switched.current.stripeAccountRef, switched.current.agreementVersion, switched.current.acceptanceMode], ["NIHO_SUPPORT_15", PLATFORM, AGREEMENT, "APPROVAL"]);
      assert.deepEqual((await publications.getProduct(actor, other.draft.id)).seller, {
        sellerNihoAccountRef: SELLER.sellerRef, stripeConnectAccountRef: PLATFORM, sellerDisplayName: SELLER.legalName,
      });
      const legacy = await product(pool, actor, "niho-support-legacy");
      await pool.query("UPDATE experience_products SET seller_niho_account_ref='seller-x',stripe_connect_account_ref='acct_SyntheticSeller001',seller_display_name='X' WHERE provider_id=$1 AND id=$2", [PROVIDER, legacy.draft.id]);
      await assert.rejects(sales.choose(actor, legacy.draft.id, choice()), /already has a seller/);
      const cutover = await sales.choose(actor, legacy.draft.id, { ...choice(), allowLegacyDirectCutover: true });
      assert.equal(cutover.state.current.plan, "NIHO_SUPPORT_15");
      assert.equal((await publications.getProduct(actor, legacy.draft.id)).slug, legacy.draft.slug);
      // And a NIHO support product cannot begin the Direct switch (its Checkouts are NIHO's platform payments).
      await assert.rejects(new ManagedExperienceSalesRepository(pool).beginOwnerSwitch(actor, draft.id, {
        commandId: randomUUID(), expectedVersion: (await new ManagedExperienceSalesRepository(pool).get(PROVIDER, draft.id))!.version, plan: "INDEPENDENT_10",
        agreementVersion: "v", agreementConfirmedAtUtc: new Date().toISOString(), sellerDisclosureUrl: "https://example.test/s", stripeReady: true,
      }), /cannot switch to a Direct charge/);
    });
  });
});

describe("opening bookings on NIHO support", { skip }, () => {
  it("opens with no seller profile, payout account, fee settings or readiness; each missing piece is named and nothing opens without the check", async () => {
    await withDb(async (pool) => {
      const actor = await owner(pool);
      const sales = new ProviderNihoSupportSales(pool);
      const publications = new ExperiencePublicationRepository(pool);
      const { draft } = await product(pool, actor);
      await sales.choose(actor, draft.id, choice());
      assert.deepEqual(await publications.getPublicationBlockers(actor, draft.id, CHECKS, CONSENT), [], "no FEE_SETTINGS_REQUIRED, SUPPORT_CONSENT_REQUIRED or readiness reason");

      assert.deepEqual(await reasons(open(pool, actor, draft.id, null)), ["CONNECT_NOT_READY"], "no check: fail closed (the gate is off, or settings are missing)");
      assert.deepEqual(await reasons(open(pool, actor, draft.id, check({ accountCheck: null }))), ["CONNECT_NOT_READY"]);
      assert.deepEqual(await reasons(open(pool, actor, draft.id, check({ accountCheck: { ...fresh(), checkedAtUtc: new Date(Date.now() - 6 * 60_000).toISOString() } }))), ["CONNECT_NOT_READY"], "older than five minutes");
      assert.deepEqual(await reasons(open(pool, actor, draft.id, check({ accountCheck: { stripeConnectAccountRef: "acct_Other0000001", checkedAtUtc: new Date().toISOString() } }))), ["CONNECT_NOT_READY"]);
      assert.deepEqual(await reasons(open(pool, actor, draft.id, check({ agreementVersion: "niho-support-synthetic-v9" }))), ["NIHO_SUPPORT_CONSENT_REQUIRED"], "the revision is not at the configured consent version");
      assert.deepEqual(await reasons(open(pool, actor, draft.id, check({ sellerDisplayName: "Another Seller KK" }))), ["SELLER_MISMATCH"], "the configured seller is not the one the revision names");
      assert.deepEqual(await reasons(open(pool, actor, draft.id, check({ sellerNihoAccountRef: "another-seller-ref" }))), ["SELLER_MISMATCH"]);

      // The product's seller columns must still be the revision's.
      await pool.query("UPDATE experience_products SET seller_display_name='Other' WHERE provider_id=$1 AND id=$2", [PROVIDER, draft.id]);
      assert.deepEqual(await reasons(open(pool, actor, draft.id)), ["SELLER_MISMATCH"]);
      await pool.query("UPDATE experience_products SET seller_display_name=$3 WHERE provider_id=$1 AND id=$2", [PROVIDER, draft.id, SELLER.legalName]);

      const state = await open(pool, actor, draft.id);
      assert.notEqual(state.bookingPublicationId, null);
      assert.equal((await pool.query("SELECT status FROM experience_products WHERE id=$1", [draft.id])).rows[0]?.status, "PUBLISHED");
      // The Admin proxy never publishes it for the host.
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM experience_host_seller_profiles")).rows[0]?.n, 0);
    });
  });

  it("does not publish a free NIHO support approval listing that cannot create a payment link", async () => {
    await withDb(async (pool) => {
      const actor = await owner(pool);
      const { draft } = await product(pool, actor, "free-niho-support-approval");
      await pool.query("UPDATE experience_products SET unit_amount=0,version=version+1 WHERE provider_id=$1 AND id=$2", [PROVIDER, draft.id]);
      await new ProviderNihoSupportSales(pool).choose(actor, draft.id, choice({ acceptanceMode: "APPROVAL" }));
      assert.deepEqual(await reasons(open(pool, actor, draft.id)), ["PRICE_REQUIRED"]);
    });
  });
});

describe("a booking on NIHO support", { skip }, () => {
  it("is sold by NIHO, is a platform charge with its own kind and gate, closes the plans it replaces while the gate is on, and the office can refund it", async () => {
    await withDb(async (pool) => {
      const actor = await owner(pool);
      const sales = new ProviderNihoSupportSales(pool);
      const guests = new GuestBookingRepository(pool);
      const store = new ExperienceStore(pool);
      const { draft, rule } = await product(pool, actor);
      await sales.choose(actor, draft.id, choice());
      await open(pool, actor, draft.id);

      const terms = await guests.publicBookingTerms(draft.slug);
      assert.equal(terms?.sellerDisplayName, SELLER.legalName);
      assert.equal(terms?.sellerDisclosureUrl, SELLER.disclosureUrl, "NIHO's own page, not the host's");
      assert.equal(terms?.paymentCollectedBy, undefined, "NIHO is the seller: no 'collected on behalf of'");
      assert.equal(terms?.salesPlanRevision, 1);
      assert.deepEqual(await guests.sellableSlugs([draft.slug]), [draft.slug]);

      // Its gate is its own: closed unless true, and the other flags do not open it.
      await assert.rejects(guests.startGuestBooking(request(draft.slug, rule.id, "no-flag@example.test")), /not found/i);
      await assert.rejects(guests.startGuestBooking({ ...request(draft.slug, rule.id, "off@example.test"), nihoSupportSalesEnabled: false, managedSalesEnabled: true, agentSalesEnabled: true }), /not found/i);

      const started = await guests.startGuestBooking({ ...request(draft.slug, rule.id, "support-guest@example.test"), nihoSupportSalesEnabled: true });
      const seller = started.booking.sellerSnapshot;
      assert.deepEqual([seller.chargeMode, seller.salesPlan, seller.sellerParty, seller.feeBasisPoints, seller.displayName, seller.stripeConnectAccountRef, seller.nihoAccountRef, seller.acceptanceMode, seller.agreementVersion],
        ["PLATFORM", "NIHO_SUPPORT_15", "NIHO", 1500, SELLER.legalName, PLATFORM, SELLER.sellerRef, "INSTANT", AGREEMENT]);
      assert.equal(seller.payoutDelayDays, undefined);
      assert.equal(seller.receivingAgentName, undefined);
      assert.equal(salesKindOf(seller), "NIHO_SUPPORT_15");
      assert.deepEqual([started.booking.pricingSnapshot.platformFee?.basisPoints, started.booking.pricingSnapshot.platformFee?.amount, started.booking.pricingSnapshot.platformFee?.salesPlan], [1500, 1500, "NIHO_SUPPORT_15"]);
      // The same request again returns the same booking; with the gate off it is closed.
      const key = randomUUID();
      const held = await guests.startGuestBooking({ ...request(draft.slug, rule.id, "again@example.test", { clientRequestKey: key }), nihoSupportSalesEnabled: true });
      assert.equal((await guests.startGuestBooking({ ...request(draft.slug, rule.id, "again@example.test", { clientRequestKey: key }), nihoSupportSalesEnabled: true })).publicBookingId, held.publicBookingId);
      await assert.rejects(guests.startGuestBooking({ ...request(draft.slug, rule.id, "again@example.test", { clientRequestKey: key }), nihoSupportSalesEnabled: false }), /not found/i);

      // Payment confirms through the platform account; NIHO's 20% mail topics are not queued.
      await guests.attachCheckoutSession(started.publicBookingId, "cs_test_niho_support_1");
      await store.confirmBookingPayment({ providerId: PROVIDER }, {
        publicBookingId: started.publicBookingId, connectedAccountId: PLATFORM, stripePaymentRef: "pi_NihoSupport001",
        stripeEventId: "evt_NihoSupport001", stripeEventType: "checkout.session.completed", eventOccurredAtUtc: new Date().toISOString(), amount: 10_000, currency: "JPY",
      });
      assert.deepEqual((await pool.query("SELECT topic FROM outbox_messages WHERE aggregate_id=$1 AND topic LIKE 'managed.%'", [started.publicBookingId])).rows, []);

      // The office sees it with its kind; a refund goes back to the platform payment, with no application fee to reverse.
      const cancellations = new BookingCancellations(pool);
      const preview = await cancellations.previewSupportOperation(ADMIN, { action: "CANCEL", publicBookingId: started.publicBookingId, refund: { kind: "PARTIAL", amount: 2_000 } });
      const cancelled = await cancellations.cancelAsSupport(ADMIN, started.publicBookingId, {
        commandId: randomUUID(), expectedSnapshot: preview.expectedSnapshot, reason: "GUEST_REQUEST", refund: { kind: "PARTIAL", amount: 2_000 },
      });
      const refund = cancelled.refunds[0]!;
      assert.deepEqual([refund.chargeMode, refund.connectedAccountId, refund.refundApplicationFee], ["PLATFORM", PLATFORM, false]);
      const listed = (await cancellations.supportEnabledBookings({ publicBookingId: started.publicBookingId })).bookings[0];
      assert.equal(listed?.salesKind, "NIHO_SUPPORT_15");
      assert.equal(listed?.supportEligible, true, "it is an office booking");
    });
  });

  it("keeps an approval request off Checkout until the scoped Admin approves it, then queues the payment mail and settles", async () => {
    await withDb(async (pool) => {
      const actor = await owner(pool);
      const sales = new ProviderNihoSupportSales(pool);
      const guests = new GuestBookingRepository(pool, { assignmentNotifications: true });
      const store = new ExperienceStore(pool);
      const { draft, rule } = await product(pool, actor, "niho-support-approval");
      await sales.choose(actor, draft.id, choice({ acceptanceMode: "APPROVAL" }));
      await open(pool, actor, draft.id);
      assert.equal((await guests.publicBookingTerms(draft.slug))?.offers[0]?.acceptanceMode, "APPROVAL");

      const requested = await guests.startGuestBooking({
        ...request(draft.slug, rule.id, "support-approval@example.test"), nihoSupportSalesEnabled: true,
      });
      assert.deepEqual([requested.status, requested.checkoutSessionRef, requested.booking.sellerSnapshot.acceptanceMode], ["HOLD", null, "APPROVAL"]);
      assert.equal((await pool.query("SELECT approval_status,checkout_session_ref FROM booking_guests WHERE booking_id=(SELECT id FROM bookings WHERE public_booking_id=$1)", [requested.publicBookingId])).rows[0]?.approval_status, "PENDING");

      const supportApprovals = new ManagedBookingApprovalRepository(pool, "NIHO_SUPPORT_15");
      const legacyApprovals = new ManagedBookingApprovalRepository(pool, "MANAGED_20");
      assert.equal((await supportApprovals.listPending(ADMIN)).requests[0]?.publicBookingId, requested.publicBookingId);
      assert.equal((await legacyApprovals.listPending(ADMIN)).requests.length, 0);
      await assert.rejects(legacyApprovals.approve(ADMIN, requested.publicBookingId), StoreNotFoundError);

      const publications = new ExperiencePublicationRepository(pool);
      const published = await publications.getState(actor, draft.id);
      await publications.stopBooking(actor, draft.id, published!.version);
      const planRepository = new ManagedExperienceSalesRepository(pool);
      const currentPlan = await planRepository.get(PROVIDER, draft.id);
      await assert.rejects(planRepository.beginOwnerSwitch(actor, draft.id, {
        commandId: randomUUID(), expectedVersion: currentPlan!.version, plan: "NIHO_SUPPORT_15",
        agreementVersion: AGREEMENT, agreementConfirmedAtUtc: new Date().toISOString(),
        nihoSupportSeller: { legalSellerName: SELLER.legalName, commercialTransactionsUrl: SELLER.disclosureUrl,
          sellerNihoAccountRef: SELLER.sellerRef, platformAccountId: PLATFORM },
        acceptanceMode: "INSTANT", requireBookingsStopped: true, allowSamePlanRevision: true,
      }), { message: "APPROVAL_REQUESTS_PENDING" });
      assert.equal((await planRepository.get(PROVIDER, draft.id))?.version, currentPlan?.version);
      await open(pool, actor, draft.id);

      const approved = await supportApprovals.approve(ADMIN, requested.publicBookingId);
      assert.equal(approved.checkoutSessionRef, null);
      assert.equal((await pool.query("SELECT checkout_session_ref FROM booking_guests WHERE booking_id=(SELECT id FROM bookings WHERE public_booking_id=$1)", [requested.publicBookingId])).rows[0]?.checkout_session_ref, null);
      await guests.attachCheckoutSession(requested.publicBookingId, "cs_test_niho_support_approval");
      const claimed = await new GuestMailOutbox(pool).claimManagedGuestMails({ limit: 10, leaseSeconds: 60 });
      assert.deepEqual(claimed.mails.map((mail) => mail.email?.kind).filter(Boolean).sort(), ["PAYMENT_READY", "REQUEST_RECEIVED"]);

      const settled = await store.confirmBookingPayment({ providerId: PROVIDER }, {
        publicBookingId: requested.publicBookingId, connectedAccountId: PLATFORM, stripePaymentRef: "pi_NihoSupportApproval001",
        stripeEventId: "evt_NihoSupportApproval001", stripeEventType: "checkout.session.completed",
        eventOccurredAtUtc: new Date().toISOString(), amount: 10_000, currency: "JPY",
      });
      assert.equal(settled.booking.status, "CONFIRMED");
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM outbox_messages WHERE aggregate_id=$1 AND topic='managed.office.confirmed'", [requested.publicBookingId])).rows[0]?.n, 1);
    });
  });

  it("while the gate is on, a 代理受領 product takes no new booking and its held request is closed (the 20% and Direct 15% rules are the unit tests')", async () => {
    await withDb(async (pool) => {
      const actor = await owner(pool);
      const guests = new GuestBookingRepository(pool);
      const disclosures = new ProviderSellerDisclosureRepository(pool);
      await disclosures.save(actor, {
        commandId: randomUUID(), expectedVersion: null,
        disclosure: { method: "NATIVE", sellerKind: "PERSON", sellerDisplayName: "合成 販売者", representativeName: null, publicAddress: "東京都 合成区 1-2-3", publicPhone: "+81 3 0000 0000", publicEmail: "seller@example.test", consentVersion: "seller-public-disclosure-v1", accepted: true },
      }, { agentSales: true });

      // 代理受領: chosen through its own store, opened with its own check; sold only with its own flag, and never while NIHO support is on.
      const agent = await product(pool, actor, "closed-agent");
      await new ProviderAgentSales(pool).choose(actor, agent.draft.id, {
        commandId: randomUUID(), expectedStateVersion: null, agreementVersion: "agent-sales-synthetic-v1", accepted: true, platformAccountId: PLATFORM,
        receivingAgentName: "Synthetic NIHO Receiver KK", payoutDelayDays: 3, sellerDisclosureUrl: "https://travel.example.test/experiences/closed-agent/seller",
      });
      const publications = new ExperiencePublicationRepository(pool);
      const current = await publications.getProduct(actor, agent.draft.id);
      await publications.openBooking(actor, agent.draft.id, {
        expectedDraftVersion: current.version, expectedStateVersion: null, consentVersion: CONSENT, checks: CHECKS,
        agentCheck: { agreementVersion: "agent-sales-synthetic-v1", accountCheck: fresh() },
      });
      const open1 = await guests.startGuestBooking({ ...request("closed-agent", agent.rule.id, "agent-open@example.test"), agentSalesEnabled: true });
      assert.equal(open1.booking.sellerSnapshot.salesPlan, "SUPPORTED_15");
      await assert.rejects(guests.startGuestBooking({ ...request("closed-agent", agent.rule.id, "agent-closed@example.test"), agentSalesEnabled: true, nihoSupportSalesEnabled: true }), /not found/i);
      // The held booking made before the gate came on is closed with it (no new Checkout), and comes back when the gate goes off.
      const key = randomUUID();
      await guests.startGuestBooking({ ...request("closed-agent", agent.rule.id, "agent-held@example.test", { clientRequestKey: key }), agentSalesEnabled: true });
      await assert.rejects(guests.startGuestBooking({ ...request("closed-agent", agent.rule.id, "agent-held@example.test", { clientRequestKey: key }), agentSalesEnabled: true, nihoSupportSalesEnabled: true }), /not found/i);
      assert.equal((await guests.startGuestBooking({ ...request("closed-agent", agent.rule.id, "agent-held@example.test", { clientRequestKey: key }), agentSalesEnabled: true })).publicBookingId.length > 0, true);
    });
  });
});
