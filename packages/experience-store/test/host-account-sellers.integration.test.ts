import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import type { Pool } from "pg";
import { StoreAccessDeniedError, StoreConflictError, StoreValidationError } from "../src/errors.ts";
import { ExperiencePublicationRepository } from "../src/experience-publication.ts";
import { HOST_PROVIDER_OWNER_LIMIT, HostAccounts } from "../src/host-accounts.ts";
import { isHostSellerRef } from "../src/host-sellers.ts";
import { HOST_BIO_CONSENT_VERSION } from "../src/host-bio-rules.ts";
import { ProviderPayoutAccountConsents } from "../src/payout-account-consents.ts";
import { ProviderHostBioRepository } from "../src/provider-host-bios.ts";
import { ProviderSellerDisclosureRepository } from "../src/provider-seller-disclosures.ts";
import { SiteSaleRegistration, type HostAccountSellerInput } from "../src/site-sale-registration.ts";
import type { HostActor } from "../src/types.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";

/*
 * 受取口座 (ADR 0003 slice 3, migration 0065): sellers registered for Experience host accounts, the resolver the host
 * boundary uses, the OWNER's payout-account consent, and the seller disclosure / host bio OWNER rules for such sellers.
 * Real schema, synthetic data only.
 */
const databaseUrl = process.env.TEST_DATABASE_URL;
const skip = databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false;
const T0 = Date.parse("2026-11-07T00:00:00.000Z");
const at = (minutes = 0): string => new Date(T0 + minutes * 60_000).toISOString();
const SELLER_REF = /^sel_[0-9a-f]{32}$/;
const ACCOUNT = "acct_SyntheticHostSeller01";
const OTHER_ACCOUNT = "acct_SyntheticHostSeller02";
const VERSION = "payout-account-consent-v1";

const seller = (providerId: string, overrides: Partial<HostAccountSellerInput> = {}): HostAccountSellerInput => ({
  providerId,
  providerDisplayName: "Synthetic Supper Club",
  sellerDisplayName: "Synthetic Legal Seller KK",
  stripeConnectAccountRef: ACCOUNT,
  ...overrides,
});

async function withDb(run: (pool: Pool) => Promise<void>): Promise<void> {
  const db = await createIsolatedDatabase(databaseUrl, "host_account_sellers", { max: 6 });
  try {
    await run(db.pool);
  } finally {
    await db.dispose();
  }
}

/** A host account by address, made the provider's first OWNER (the provider must exist). */
async function hostOwner(pool: Pool, providerId: string, email: string): Promise<HostActor> {
  const accounts = new HostAccounts(pool);
  const { hostAccountId } = await accounts.provisionHostAccount({ email, nowUtc: at() });
  const granted = await accounts.grantProviderOwner({ providerId, hostAccountId, nowUtc: at() });
  assert.equal(granted.kind, "granted");
  return { providerId, actorId: hostAccountId };
}

/** A host account with another role (or an extra OWNER), inserted as Admin would by hand. */
async function hostMember(pool: Pool, providerId: string, email: string, role: "OWNER" | "EDITOR"): Promise<HostActor> {
  const { hostAccountId } = await new HostAccounts(pool).provisionHostAccount({ email, nowUtc: at() });
  await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role) VALUES ($1,$2,$3)", [providerId, hostAccountId, role]);
  return { providerId, actorId: hostAccountId };
}

/** A seller mapped to NIHO (the NIHO login's provisioning) with its NIHO OWNER. */
async function nihoSeller(pool: Pool, providerId: string, nihoUserId: string, account: string): Promise<void> {
  await new SiteSaleRegistration(pool).provisionHostSeller({
    providerId, legacyProviderId: `legacy-${providerId}`, providerDisplayName: "NIHO mapped provider",
    sellerNihoAccountRef: nihoUserId, stripeConnectAccountRef: account, sellerDisplayName: "NIHO Legal Seller", supportEnabled: false,
  });
  await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role) VALUES ($1,$2,'OWNER')", [providerId, nihoUserId]);
}

async function sellerRef(pool: Pool, providerId: string): Promise<string> {
  return String((await pool.query("SELECT seller_niho_account_ref FROM experience_host_seller_profiles WHERE provider_id=$1", [providerId])).rows[0]!.seller_niho_account_ref);
}

/** One listed product of the provider, as the publication flow leaves it. */
async function listedProduct(pool: Pool, actor: HostActor, slug: string, account = ACCOUNT, sellerName = "Synthetic Legal Seller KK"): Promise<void> {
  const ref = await sellerRef(pool, actor.providerId);
  await pool.query(
    `INSERT INTO experience_products
       (provider_id,id,slug,status,public_title,content,currency,unit_amount,cancellation_terms_ref,
        seller_niho_account_ref,stripe_connect_account_ref,seller_display_name)
     VALUES ($1,$2,$2,'PUBLISHED','Synthetic supper','{}','JPY',5000,'synthetic-terms',$3,$4,$5)`,
    [actor.providerId, slug, ref, account, sellerName],
  );
  const publication = await pool.query<{ id: string }>(
    `INSERT INTO experience_product_publications
       (provider_id,product_id,draft_version,slug,public_title,content,currency,unit_amount,cancellation_terms_ref,
        seller_niho_account_ref,stripe_connect_account_ref,seller_display_name,consent_version,published_by_actor_id,sale_terms_version,sale_terms_snapshot)
     VALUES ($1,$2,1,$2,'Synthetic supper','{}','JPY',5000,'synthetic-terms',$3,$4,$5,'publication-v1',$6,1,'{"fixture":true}'::jsonb) RETURNING id::text`,
    [actor.providerId, slug, ref, account, sellerName, actor.actorId],
  );
  await pool.query(
    `INSERT INTO experience_product_publication_states (provider_id,product_id,current_publication_id,booking_publication_id,first_published_at)
     VALUES ($1,$2,$3,$3,clock_timestamp())`,
    [actor.providerId, slug, publication.rows[0]!.id],
  );
}

async function activeConsents(pool: Pool, providerId: string): Promise<number> {
  return Number((await pool.query("SELECT count(*)::int AS n FROM provider_payout_account_consents WHERE provider_id=$1 AND revoked_at IS NULL", [providerId])).rows[0]!.n);
}

describe("sellers registered for Experience host accounts", { skip }, () => {
  it("registers the provider and its seller with a minted seller reference and no NIHO ID; the same input is UNCHANGED", async () => {
    await withDb(async (pool) => {
      const registration = new SiteSaleRegistration(pool);
      assert.equal(await registration.canProvisionHostAccountSeller(), true);
      assert.deepEqual(await registration.currentHostAccountSellerState({ providerId: "provider-supper", stripeConnectAccountRef: ACCOUNT }), {
        providerExists: false, sellerProfile: null, accountUsedElsewhere: false,
      });
      assert.deepEqual(await registration.provisionHostAccountSeller(seller("provider-supper")), { provider: "CREATED", sellerProfile: "CREATED" });
      const row = (await pool.query("SELECT * FROM experience_host_seller_profiles WHERE provider_id='provider-supper'")).rows[0]!;
      assert.equal(row.legacy_provider_id, null);
      assert.match(String(row.seller_niho_account_ref), SELLER_REF);
      assert.equal(row.stripe_connect_account_ref, ACCOUNT);
      assert.deepEqual(await registration.provisionHostAccountSeller(seller("provider-supper")), { provider: "UNCHANGED", sellerProfile: "UNCHANGED" });
      assert.equal(await sellerRef(pool, "provider-supper"), row.seller_niho_account_ref);
      assert.deepEqual(await registration.currentHostAccountSellerState({ providerId: "provider-supper", stripeConnectAccountRef: ACCOUNT }), {
        providerExists: true,
        sellerProfile: { kind: "host-account", providerDisplayName: "Synthetic Supper Club", sellerDisplayName: "Synthetic Legal Seller KK", stripeConnectAccountRef: ACCOUNT },
        accountUsedElsewhere: false,
      });
      // An existing provider without a seller keeps its row; only the seller is created.
      await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-existing')");
      assert.deepEqual(await registration.provisionHostAccountSeller(seller("provider-existing", { stripeConnectAccountRef: OTHER_ACCOUNT })), { provider: "UNCHANGED", sellerProfile: "CREATED" });
      assert.notEqual(await sellerRef(pool, "provider-existing"), row.seller_niho_account_ref);
    });
  });

  it("refuses a differing seller, a seller mapped to NIHO, an account in use, and Experience IDs as NIHO seller references", async () => {
    await withDb(async (pool) => {
      const registration = new SiteSaleRegistration(pool);
      await registration.provisionHostAccountSeller(seller("provider-supper"));
      await assert.rejects(() => registration.provisionHostAccountSeller(seller("provider-supper", { sellerDisplayName: "Another Seller" })), StoreConflictError);
      await assert.rejects(() => registration.provisionHostAccountSeller(seller("provider-supper", { stripeConnectAccountRef: OTHER_ACCOUNT })), StoreConflictError);
      // Another provider cannot register the same account.
      assert.equal((await registration.currentHostAccountSellerState({ providerId: "provider-copy", stripeConnectAccountRef: ACCOUNT })).accountUsedElsewhere, true);
      await assert.rejects(() => registration.provisionHostAccountSeller(seller("provider-copy")), StoreConflictError);
      // A NIHO-mapped seller is not replaced.
      await nihoSeller(pool, "provider-niho", "niho-user-synthetic-1", OTHER_ACCOUNT);
      assert.deepEqual((await registration.currentHostAccountSellerState({ providerId: "provider-niho", stripeConnectAccountRef: OTHER_ACCOUNT })).sellerProfile, { kind: "niho", stripeConnectAccountRef: OTHER_ACCOUNT });
      await assert.rejects(() => registration.provisionHostAccountSeller(seller("provider-niho", { stripeConnectAccountRef: OTHER_ACCOUNT })), StoreConflictError);
      for (const bad of [{ sellerDisplayName: " padded" }, { providerDisplayName: "" }, { sellerDisplayName: "two\nlines" }, { stripeConnectAccountRef: "acct_1" }]) {
        await assert.rejects(() => registration.provisionHostAccountSeller(seller("provider-bad", bad)), StoreValidationError, JSON.stringify(bad));
      }
      // The NIHO provisioning never takes an Experience host account or seller reference as the NIHO user.
      for (const ref of [`hst_${"a".repeat(32)}`, `sel_${"b".repeat(32)}`]) {
        await assert.rejects(() => registration.provisionHostSeller({
          providerId: "provider-shape", legacyProviderId: "legacy-shape", providerDisplayName: "Shape", sellerNihoAccountRef: ref,
          stripeConnectAccountRef: "acct_SyntheticShape0001", sellerDisplayName: "Shape Seller", supportEnabled: false,
        }), StoreValidationError, ref);
      }
      // The schema: no NIHO key only with a seller reference.
      await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-raw')");
      await assert.rejects(() => pool.query(
        `INSERT INTO experience_host_seller_profiles (provider_id,legacy_provider_id,provider_display_name,seller_niho_account_ref,stripe_connect_account_ref,seller_display_name)
         VALUES ('provider-raw',NULL,'Raw','niho-user-raw','acct_SyntheticRaw00001','Raw Seller')`,
      ), (error: { code?: string }) => error.code === "23514");
    });
  });
});

describe("moving a seller mapped to NIHO onto host accounts", { skip }, () => {
  async function draft(pool: Pool, providerId: string, id: string, ref: string): Promise<void> {
    await pool.query(
      `INSERT INTO experience_products
         (provider_id,id,slug,status,public_title,content,currency,unit_amount,cancellation_terms_ref,
          seller_niho_account_ref,stripe_connect_account_ref,seller_display_name)
       VALUES ($1,$2,$2,'DRAFT','Synthetic draft','{}','JPY',5000,'synthetic-terms',$3,$4,'NIHO Legal Seller')`,
      [providerId, id, ref, ACCOUNT],
    );
  }
  const provision = async (pool: Pool, email: string) => (await new HostAccounts(pool).provisionHostAccount({ email, nowUtc: at() })).hostAccountId;

  it("keeps the provider, account and names, mints a seller reference, moves the drafts and grants the OWNER in one step", async () => {
    await withDb(async (pool) => {
      const registration = new SiteSaleRegistration(pool);
      await nihoSeller(pool, "provider-moving", "niho-user-moving", ACCOUNT);
      await draft(pool, "provider-moving", "synthetic-moving-a", "niho-user-moving");
      await draft(pool, "provider-moving", "synthetic-moving-b", "niho-user-moving");
      const versionsBefore = new Map((await pool.query("SELECT id,version FROM experience_products WHERE provider_id='provider-moving'")).rows.map((row) => [row.id, Number(row.version)]));
      const owner = await provision(pool, "moving-owner@example.test");
      const move = (overrides: Partial<{ stripeConnectAccountRef: string; ownerHostAccountId: string; providerId: string }> = {}) => registration.convertNihoSellerToHostAccounts({
        providerId: "provider-moving", stripeConnectAccountRef: ACCOUNT, ownerHostAccountId: owner, nowUtc: at(1), ...overrides,
      });

      // Another account than the registered one, or a provider without a seller, is refused and changes nothing.
      await assert.rejects(() => move({ stripeConnectAccountRef: OTHER_ACCOUNT }), StoreConflictError);
      await assert.rejects(() => move({ providerId: "provider-none" }), StoreConflictError);
      await assert.rejects(() => move({ stripeConnectAccountRef: "acct_1" }), StoreValidationError);
      await assert.rejects(() => move({ ownerHostAccountId: "niho-user-moving" }), StoreValidationError);
      assert.equal(await sellerRef(pool, "provider-moving"), "niho-user-moving");

      assert.deepEqual(await move(), { outcome: "CONVERTED", productsUpdated: 2, owner: "granted" });
      const profile = (await pool.query("SELECT legacy_provider_id,seller_niho_account_ref,stripe_connect_account_ref,provider_display_name,seller_display_name FROM experience_host_seller_profiles WHERE provider_id='provider-moving'")).rows[0]!;
      assert.equal(profile.legacy_provider_id, null);
      assert.ok(isHostSellerRef(profile.seller_niho_account_ref));
      assert.deepEqual([profile.stripe_connect_account_ref, profile.provider_display_name, profile.seller_display_name], [ACCOUNT, "NIHO mapped provider", "NIHO Legal Seller"]);
      // The drafts follow the new reference with their version raised.
      for (const product of (await pool.query("SELECT id,version,seller_niho_account_ref FROM experience_products WHERE provider_id='provider-moving'")).rows) {
        assert.equal(product.seller_niho_account_ref, profile.seller_niho_account_ref);
        assert.equal(Number(product.version), versionsBefore.get(product.id)! + 1);
      }
      // The host account is the OWNER, beside the NIHO OWNER, and resolves the moved seller.
      const owners = (await pool.query("SELECT member_identity_id FROM provider_memberships WHERE provider_id='provider-moving' AND role='OWNER' AND active ORDER BY member_identity_id")).rows.map((row) => row.member_identity_id);
      assert.deepEqual(owners, [owner, "niho-user-moving"].sort());
      assert.equal((await new ExperiencePublicationRepository(pool).currentHostAccountSellerProfile(owner)).kind, "ready");

      // Again: UNCHANGED, the same reference, the OWNER already there.
      assert.deepEqual(await move(), { outcome: "UNCHANGED", productsUpdated: 0, owner: "already-owner" });
      assert.equal(await sellerRef(pool, "provider-moving"), profile.seller_niho_account_ref);
    });
  });

  it("moves nothing when the OWNER cannot be granted, or a listing stands on a version published under the NIHO seller", async () => {
    await withDb(async (pool) => {
      const registration = new SiteSaleRegistration(pool);
      await nihoSeller(pool, "provider-blocked", "niho-user-blocked", ACCOUNT);
      await draft(pool, "provider-blocked", "synthetic-blocked-draft", "niho-user-blocked");
      const move = (ownerHostAccountId: string) => registration.convertNihoSellerToHostAccounts({
        providerId: "provider-blocked", stripeConnectAccountRef: ACCOUNT, ownerHostAccountId, nowUtc: at(1),
      });
      const unchanged = async () => {
        assert.equal(await sellerRef(pool, "provider-blocked"), "niho-user-blocked");
        assert.equal((await pool.query("SELECT legacy_provider_id FROM experience_host_seller_profiles WHERE provider_id='provider-blocked'")).rows[0]!.legacy_provider_id, "legacy-provider-blocked");
        assert.equal((await pool.query("SELECT seller_niho_account_ref FROM experience_products WHERE id='synthetic-blocked-draft'")).rows[0]!.seller_niho_account_ref, "niho-user-blocked");
      };
      // A suspended account, an EDITOR of the provider, an account already at the OWNER limit: refused, the seller stays as it was.
      const suspended = await provision(pool, "suspended-owner@example.test");
      await new HostAccounts(pool).suspendHostAccount({ actorId: "test-actor", hostAccountId: suspended, nowUtc: at(1) });
      await assert.rejects(() => move(suspended), StoreConflictError);
      await unchanged();
      const editor = await hostMember(pool, "provider-blocked", "editor-blocked@example.test", "EDITOR");
      await assert.rejects(() => move(editor.actorId), StoreConflictError);
      await unchanged();
      await nihoSeller(pool, "provider-other", "niho-user-other", OTHER_ACCOUNT);
      const elsewhere = await hostMember(pool, "provider-other", "owner-elsewhere@example.test", "OWNER");
      const extraProviders = Array.from({ length: HOST_PROVIDER_OWNER_LIMIT - 1 }, (_, index) => `provider-other-${index + 2}`);
      await pool.query("INSERT INTO experience_providers (id) SELECT unnest($1::text[])", [extraProviders]);
      await pool.query(
        "INSERT INTO provider_memberships (provider_id, member_identity_id, role, active) SELECT unnest($1::text[]), $2, 'OWNER', true",
        [extraProviders, elsewhere.actorId],
      );
      await assert.rejects(() => move(elsewhere.actorId), StoreConflictError);
      await unchanged();

      // A listing (live or stopped) on a NIHO-era version: refused, even for an OWNER who could be granted.
      await listedProduct(pool, { providerId: "provider-blocked", actorId: "niho-user-blocked" }, "synthetic-blocked-listed");
      const owner = await provision(pool, "blocked-owner@example.test");
      await assert.rejects(() => move(owner), StoreConflictError);
      await unchanged();
      assert.equal(Number((await pool.query("SELECT count(*)::int AS n FROM provider_memberships WHERE provider_id='provider-blocked' AND member_identity_id=$1", [owner])).rows[0]!.n), 0);
    });
  });
});

describe("the seller a host account acts for", { skip }, () => {
  it("resolves exactly one OWNER provider's host-account seller, and the NIHO path never sees it", async () => {
    await withDb(async (pool) => {
      const publications = new ExperiencePublicationRepository(pool);
      const accounts = new HostAccounts(pool);
      const registration = new SiteSaleRegistration(pool);
      const { hostAccountId: nobody } = await accounts.provisionHostAccount({ email: "nobody@example.test", nowUtc: at() });
      assert.deepEqual(await publications.currentHostAccountSellerProfile(nobody), { kind: "none" });
      await assert.rejects(() => publications.currentHostAccountSellerProfile("niho-user-synthetic"), StoreValidationError);

      // An OWNER whose provider has no seller yet, or a seller mapped to NIHO: setup-required.
      await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-bare')");
      const bare = await hostOwner(pool, "provider-bare", "bare@example.test");
      assert.deepEqual(await publications.currentHostAccountSellerProfile(bare.actorId), { kind: "setup-required", providerId: "provider-bare" });
      await nihoSeller(pool, "provider-niho", "niho-user-synthetic-1", OTHER_ACCOUNT);
      const onNiho = await hostOwner(pool, "provider-niho", "on-niho@example.test");
      assert.deepEqual(await publications.currentHostAccountSellerProfile(onNiho.actorId), { kind: "setup-required", providerId: "provider-niho" });

      await registration.provisionHostAccountSeller(seller("provider-supper"));
      const owner = await hostOwner(pool, "provider-supper", "owner@example.test");
      const ref = await sellerRef(pool, "provider-supper");
      const ready = {
        kind: "ready",
        hostAccountActive: true,
        profile: {
          providerId: "provider-supper", legacyProviderId: null, providerDisplayName: "Synthetic Supper Club",
          sellerNihoAccountRef: ref, stripeConnectAccountRef: ACCOUNT, sellerDisplayName: "Synthetic Legal Seller KK",
        },
      };
      assert.deepEqual(await publications.currentHostAccountSellerProfile(owner.actorId), ready);
      await accounts.suspendHostAccount({ actorId: "test-actor", hostAccountId: owner.actorId, nowUtc: at(1) });
      assert.deepEqual(await publications.currentHostAccountSellerProfile(owner.actorId), { ...ready, hostAccountActive: false });
      await accounts.reactivateHostAccount({ actorId: "test-actor", hostAccountId: owner.actorId, nowUtc: at(2) });

      // The NIHO login's lookups skip a host-account seller.
      assert.deepEqual(await publications.currentOwnerSellerProfile(owner.actorId), { kind: "setup-required" });
      assert.deepEqual(await publications.listHostProviders(owner.actorId), []);
      assert.deepEqual(await publications.ensureMappedOwnerMembership(ref), { kind: "no-mapping" });

      // OWNER of two providers (only by hand): ambiguous.
      await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role) VALUES ('provider-bare',$1,'OWNER')", [owner.actorId]);
      assert.deepEqual(await publications.currentHostAccountSellerProfile(owner.actorId), { kind: "ambiguous" });
      // Naming the provider resolves exactly that OWNER provider, and a provider the account is not in is none.
      assert.deepEqual(await publications.currentHostAccountSellerProfile(owner.actorId, "provider-supper"), ready);
      assert.deepEqual(await publications.currentHostAccountSellerProfile(owner.actorId, "provider-niho"), { kind: "none" });
    });
  });

  it("lists a host account's active memberships, all of them or the one named", async () => {
    await withDb(async (pool) => {
      const publications = new ExperiencePublicationRepository(pool);
      const accounts = new HostAccounts(pool);
      const { hostAccountId: nobody } = await accounts.provisionHostAccount({ email: "nobody-m@example.test", nowUtc: at() });
      assert.deepEqual(await publications.listHostAccountMemberships(nobody), []);
      await assert.rejects(() => publications.listHostAccountMemberships("niho-user-synthetic"), StoreValidationError);
      await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-m1'),('provider-m2'),('provider-m3')");
      const person = await hostOwner(pool, "provider-m1", "member@example.test");
      await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role) VALUES ('provider-m2',$1,'EDITOR')", [person.actorId]);
      await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ('provider-m3',$1,'OWNER',false)", [person.actorId]);
      assert.deepEqual(await publications.listHostAccountMemberships(person.actorId), [
        { providerId: "provider-m1", role: "OWNER", accountActive: true },
        { providerId: "provider-m2", role: "EDITOR", accountActive: true },
      ]);
      assert.deepEqual(await publications.listHostAccountMemberships(person.actorId, "provider-m2"), [{ providerId: "provider-m2", role: "EDITOR", accountActive: true }]);
      assert.deepEqual(await publications.listHostAccountMemberships(person.actorId, "provider-m3"), []);
      assert.deepEqual(await publications.listHostAccountMemberships(person.actorId, "provider-nope"), []);
    });
  });
});

describe("the OWNER's payout-account consent", { skip }, () => {
  async function supper(pool: Pool): Promise<{ owner: HostActor; consents: ProviderPayoutAccountConsents }> {
    await new SiteSaleRegistration(pool).provisionHostAccountSeller(seller("provider-supper"));
    return { owner: await hostOwner(pool, "provider-supper", "owner@example.test"), consents: new ProviderPayoutAccountConsents(pool) };
  }

  it("records, repeats and reads a consent for the registered account only, and a new version replaces it", async () => {
    await withDb(async (pool) => {
      const { owner, consents } = await supper(pool);
      assert.equal(await consents.current(owner), null);
      await assert.rejects(() => consents.record(owner, { stripeConnectAccountRef: OTHER_ACCOUNT, consentVersion: VERSION, nowUtc: at(1) }), StoreConflictError);
      for (const bad of [" v1", "", "v".repeat(161), "two\nlines"]) {
        await assert.rejects(() => consents.record(owner, { stripeConnectAccountRef: ACCOUNT, consentVersion: bad, nowUtc: at(1) }), StoreValidationError);
      }
      await assert.rejects(() => consents.record(owner, { stripeConnectAccountRef: ACCOUNT, consentVersion: VERSION, nowUtc: "2026-11-07" }), StoreValidationError);
      const expected = { stripeConnectAccountRef: ACCOUNT, consentVersion: VERSION, consentedAtUtc: at(1), consentedByHostAccountId: owner.actorId };
      assert.deepEqual(await consents.record(owner, { stripeConnectAccountRef: ACCOUNT, consentVersion: VERSION, nowUtc: at(1) }), { outcome: "RECORDED", consent: expected });
      assert.deepEqual(await consents.current(owner), expected);
      assert.deepEqual(await consents.record(owner, { stripeConnectAccountRef: ACCOUNT, consentVersion: VERSION, nowUtc: at(2) }), { outcome: "UNCHANGED", consent: expected });
      const next = await consents.record(owner, { stripeConnectAccountRef: ACCOUNT, consentVersion: "payout-account-consent-v2", nowUtc: at(3) });
      assert.equal(next.outcome, "RECORDED");
      assert.equal(next.consent.consentVersion, "payout-account-consent-v2");
      assert.equal(await activeConsents(pool, "provider-supper"), 1);
      const history = await pool.query("SELECT consent_version,revoked_at,revoked_by_actor_id FROM provider_payout_account_consents WHERE provider_id='provider-supper' ORDER BY consented_at");
      assert.deepEqual(history.rows.map((row) => [row.consent_version, (row.revoked_at as Date | null)?.toISOString() ?? null, row.revoked_by_actor_id]), [
        [VERSION, at(3), owner.actorId],
        ["payout-account-consent-v2", null, null],
      ]);
      // Admin/ops changing the account leaves no consent that counts.
      await pool.query("UPDATE experience_host_seller_profiles SET stripe_connect_account_ref=$1 WHERE provider_id='provider-supper'", [OTHER_ACCOUNT]);
      assert.equal(await consents.current(owner), null);
      await assert.rejects(() => consents.record(owner, { stripeConnectAccountRef: ACCOUNT, consentVersion: VERSION, nowUtc: at(4) }), StoreConflictError);
    });
  });

  it("refuses anyone but an active host-account OWNER of a provider with a host-account seller", async () => {
    await withDb(async (pool) => {
      const { owner, consents } = await supper(pool);
      const input = { stripeConnectAccountRef: ACCOUNT, consentVersion: VERSION, nowUtc: at(1) };
      const editor = await hostMember(pool, "provider-supper", "editor@example.test", "EDITOR");
      await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role) VALUES ('provider-supper','niho-user-synthetic-9','OWNER')");
      await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-other')");
      const otherOwner = await hostOwner(pool, "provider-other", "other@example.test");
      for (const actor of [editor, { providerId: "provider-supper", actorId: "niho-user-synthetic-9" }, { providerId: "provider-supper", actorId: otherOwner.actorId }]) {
        await assert.rejects(() => consents.record(actor, input), StoreAccessDeniedError, actor.actorId);
        await assert.rejects(() => consents.current(actor), StoreAccessDeniedError, actor.actorId);
        await assert.rejects(() => consents.revoke(actor, { nowUtc: at(1) }), StoreAccessDeniedError, actor.actorId);
      }
      // A suspended OWNER is refused until reactivated.
      const accounts = new HostAccounts(pool);
      await accounts.suspendHostAccount({ actorId: "test-actor", hostAccountId: owner.actorId, nowUtc: at(1) });
      await assert.rejects(() => consents.record(owner, input), StoreAccessDeniedError);
      await accounts.reactivateHostAccount({ actorId: "test-actor", hostAccountId: owner.actorId, nowUtc: at(2) });
      assert.equal((await consents.record(owner, { ...input, nowUtc: at(3) })).outcome, "RECORDED");
      // A host-account OWNER of a seller mapped to NIHO has nothing to consent to here.
      await nihoSeller(pool, "provider-niho", "niho-user-synthetic-1", OTHER_ACCOUNT);
      const onNiho = await hostOwner(pool, "provider-niho", "on-niho@example.test");
      assert.equal(await consents.current(onNiho), null);
      await assert.rejects(() => consents.record(onNiho, { ...input, stripeConnectAccountRef: OTHER_ACCOUNT }), StoreConflictError);
      assert.equal(await activeConsents(pool, "provider-niho"), 0);
    });
  });

  it("withdrawal stops the listings and clears the snapshot's consent; a consent counts only while its OWNER is OWNER", async () => {
    await withDb(async (pool) => {
      const { owner, consents } = await supper(pool);
      const publications = new ExperiencePublicationRepository(pool);
      await consents.record(owner, { stripeConnectAccountRef: ACCOUNT, consentVersion: VERSION, nowUtc: at(1) });
      await listedProduct(pool, owner, "synthetic-supper-a");
      await listedProduct(pool, owner, "synthetic-supper-b");
      await pool.query("UPDATE experience_product_publication_states SET self_stopped_at=clock_timestamp() WHERE product_id='synthetic-supper-b'");
      const observed = new Date(Date.now() - 1_000);
      await publications.refreshReadiness(owner, {
        accountUsable: true, connectReady: true, paymentReuseConsentAccepted: true, paymentReuseConsentVersion: VERSION,
        paymentReuseConsentedAtUtc: at(1), sellerDisplayReady: true, sellerNihoAccountRef: await sellerRef(pool, "provider-supper"),
        stripeConnectAccountRef: ACCOUNT, sellerDisplayName: "Synthetic Legal Seller KK", requiredConsentVersion: "publication-v1",
        observedAtUtc: observed.toISOString(), validUntilUtc: new Date(observed.getTime() + 5 * 60_000).toISOString(),
      });

      // The OWNER is told before: the listings the withdrawal will stop, by name (the one stopped already is not among them) (#868).
      const preview = await consents.previewWithdrawal(owner);
      assert.equal(preview.total, 1);
      assert.deepEqual(preview.listings.map((listing) => listing.productId), ["synthetic-supper-a"]);
      assert.equal(typeof preview.listings[0]!.title, "string");
      assert.notEqual(preview.listings[0]!.title, "");
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM experience_product_publication_states WHERE self_stopped_at IS NULL AND provider_id='provider-supper'")).rows[0]!.n, 1);
      assert.deepEqual(await consents.revoke(owner, { nowUtc: at(2) }), { outcome: "REVOKED", stoppedPublications: preview.total });
      const states = await pool.query("SELECT product_id,self_stopped_at IS NOT NULL AS stopped FROM experience_product_publication_states WHERE provider_id='provider-supper' ORDER BY product_id");
      assert.deepEqual(states.rows, [{ product_id: "synthetic-supper-a", stopped: true }, { product_id: "synthetic-supper-b", stopped: true }]);
      const snapshot = (await pool.query("SELECT payment_reuse_consent_accepted,payment_reuse_consent_version FROM provider_publication_readiness WHERE provider_id='provider-supper'")).rows[0]!;
      assert.deepEqual(snapshot, { payment_reuse_consent_accepted: false, payment_reuse_consent_version: null });
      assert.equal(await consents.current(owner), null);
      // Nothing to withdraw, nothing to stop.
      assert.deepEqual(await consents.previewWithdrawal(owner), { total: 0, listings: [] });
      assert.deepEqual(await consents.revoke(owner, { nowUtc: at(3) }), { outcome: "NONE", stoppedPublications: 0 });

      // OWNER change: the consent of an OWNER who left no longer counts; the new OWNER consents again.
      await consents.record(owner, { stripeConnectAccountRef: ACCOUNT, consentVersion: VERSION, nowUtc: at(4) });
      const successor = await hostMember(pool, "provider-supper", "successor@example.test", "OWNER");
      assert.equal((await consents.current(successor))?.consentedByHostAccountId, owner.actorId);
      await pool.query("UPDATE provider_memberships SET active=false WHERE provider_id='provider-supper' AND member_identity_id=$1", [owner.actorId]);
      assert.equal(await consents.current(successor), null);
      const replaced = await consents.record(successor, { stripeConnectAccountRef: ACCOUNT, consentVersion: VERSION, nowUtc: at(5) });
      assert.equal(replaced.outcome, "RECORDED");
      assert.equal(replaced.consent.consentedByHostAccountId, successor.actorId);
      assert.equal(await activeConsents(pool, "provider-supper"), 1);
      const left = await pool.query("SELECT revoked_by_actor_id FROM provider_payout_account_consents WHERE consented_by_actor_id=$1 AND revoked_at IS NOT NULL ORDER BY consented_at DESC LIMIT 1", [owner.actorId]);
      assert.equal(left.rows[0]!.revoked_by_actor_id, successor.actorId);
    });
  });

  it("counts every listing a withdrawal stops, however many are named, and what it stops is exactly that many (#868)", async () => {
    await withDb(async (pool) => {
      const { owner, consents } = await supper(pool);
      await consents.record(owner, { stripeConnectAccountRef: ACCOUNT, consentVersion: VERSION, nowUtc: at(1) });
      // 101 listings sell in this account (more than any page of names), one more is stopped already and does not count.
      for (let index = 0; index < 101; index += 1) await listedProduct(pool, owner, `synthetic-supper-${String(index).padStart(3, "0")}`);
      await listedProduct(pool, owner, "synthetic-supper-stopped");
      await pool.query("UPDATE experience_product_publication_states SET self_stopped_at=clock_timestamp() WHERE product_id='synthetic-supper-stopped'");

      const preview = await consents.previewWithdrawal(owner);
      assert.equal(preview.total, 101);
      assert.equal(preview.listings.length, 8);
      assert.deepEqual(preview.listings.map((listing) => listing.productId), Array.from({ length: 8 }, (_, index) => `synthetic-supper-${String(index).padStart(3, "0")}`));
      // Asking for more names does not change the total; asking for none still counts.
      assert.equal((await consents.previewWithdrawal(owner, { names: 200 })).listings.length, 101);
      assert.deepEqual(await consents.previewWithdrawal(owner, { names: 0 }), { total: 101, listings: [] });
      await assert.rejects(() => consents.previewWithdrawal(owner, { names: -1 }), StoreValidationError);

      // What the withdrawal then stops is exactly the total that was said.
      assert.deepEqual(await consents.revoke(owner, { nowUtc: at(2) }), { outcome: "REVOKED", stoppedPublications: preview.total });
    });
  });

  it("never writes back a consent read before its withdrawal: a stale snapshot is stored without it, and publishing stays closed", async () => {
    await withDb(async (pool) => {
      const { owner, consents } = await supper(pool);
      const publications = new ExperiencePublicationRepository(pool);
      await consents.record(owner, { stripeConnectAccountRef: ACCOUNT, consentVersion: VERSION, nowUtc: at(1) });
      // The boundary read this consent, then waited for Stripe; meanwhile another request withdrew it.
      const read = await consents.current(owner);
      assert.ok(read);
      assert.equal((await consents.revoke(owner, { nowUtc: at(2) })).outcome, "REVOKED");
      const observed = new Date(Date.now() - 1_000);
      const snapshot = {
        accountUsable: true, connectReady: true, paymentReuseConsentAccepted: true, paymentReuseConsentVersion: read.consentVersion,
        paymentReuseConsentedAtUtc: read.consentedAtUtc, sellerDisplayReady: true, sellerNihoAccountRef: await sellerRef(pool, "provider-supper"),
        stripeConnectAccountRef: ACCOUNT, sellerDisplayName: "Synthetic Legal Seller KK", requiredConsentVersion: "publication-v1",
        observedAtUtc: observed.toISOString(), validUntilUtc: new Date(observed.getTime() + 5 * 60_000).toISOString(),
      };
      const stale = await publications.refreshReadiness(owner, snapshot);
      assert.deepEqual([stale.paymentReuseConsentAccepted, stale.paymentReuseConsentVersion, stale.paymentReuseConsentedAtUtc], [false, null, null]);

      // A new consent counts again, but only the one the snapshot names: the old consent's time no longer matches.
      const renewed = await consents.record(owner, { stripeConnectAccountRef: ACCOUNT, consentVersion: VERSION, nowUtc: at(3) });
      assert.equal((await publications.refreshReadiness(owner, snapshot)).paymentReuseConsentAccepted, false);
      const fresh = await publications.refreshReadiness(owner, { ...snapshot, paymentReuseConsentedAtUtc: renewed.consent.consentedAtUtc });
      assert.equal(fresh.paymentReuseConsentAccepted, true);
      // Another account or version than the active consent's is not it either.
      assert.equal((await publications.refreshReadiness(owner, { ...snapshot, paymentReuseConsentVersion: "another-version", paymentReuseConsentedAtUtc: renewed.consent.consentedAtUtc })).paymentReuseConsentAccepted, false);
    });
  });

  it("keeps one active consent under concurrent records", async () => {
    await withDb(async (pool) => {
      const { owner, consents } = await supper(pool);
      const same = await Promise.all(Array.from({ length: 4 }, () => consents.record(owner, { stripeConnectAccountRef: ACCOUNT, consentVersion: VERSION, nowUtc: at(1) })));
      assert.deepEqual(same.map((result) => result.outcome).sort(), ["RECORDED", "UNCHANGED", "UNCHANGED", "UNCHANGED"]);
      const versions = await Promise.all(["v-a", "v-b", "v-c"].map((version, index) => consents.record(owner, { stripeConnectAccountRef: ACCOUNT, consentVersion: version, nowUtc: at(2 + index) })));
      assert.ok(versions.every((result) => result.outcome === "RECORDED"));
      assert.equal(await activeConsents(pool, "provider-supper"), 1);
      assert.equal(Number((await pool.query("SELECT count(*)::int AS n FROM provider_payout_account_consents")).rows[0]!.n), 4);
      // The partial unique index holds even without the store's lock.
      await assert.rejects(() => pool.query(
        `INSERT INTO provider_payout_account_consents (id,provider_id,stripe_connect_account_ref,consent_version,consented_by_actor_id,consented_at)
         VALUES ($1,'provider-supper',$2,'v-raw',$3,clock_timestamp())`,
        [randomUUID(), ACCOUNT, owner.actorId],
      ), (error: { code?: string }) => error.code === "23505");
    });
  });
});

describe("seller disclosure and host bio for a host-account seller", { skip }, () => {
  it("accept the provider's host-account OWNER and still refuse everyone else", async () => {
    await withDb(async (pool) => {
      await new SiteSaleRegistration(pool).provisionHostAccountSeller(seller("provider-supper"));
      const owner = await hostOwner(pool, "provider-supper", "owner@example.test");
      const editor = await hostMember(pool, "provider-supper", "editor@example.test", "EDITOR");
      await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role) VALUES ('provider-supper','niho-user-synthetic-9','OWNER')");
      await nihoSeller(pool, "provider-niho", "niho-user-synthetic-1", OTHER_ACCOUNT);
      const onNiho = await hostOwner(pool, "provider-niho", "on-niho@example.test");

      const disclosures = new ProviderSellerDisclosureRepository(pool);
      const bios = new ProviderHostBioRepository(pool);
      assert.deepEqual(await disclosures.getForOwner(owner), { sellerDisplayName: "Synthetic Legal Seller KK", disclosure: null });
      for (const actor of [editor, { providerId: "provider-supper", actorId: "niho-user-synthetic-9" }, onNiho]) {
        await assert.rejects(() => disclosures.getForOwner(actor), StoreAccessDeniedError, actor.actorId);
      }
      // The NIHO user stays the OWNER of its own NIHO-mapped seller.
      assert.equal((await disclosures.getForOwner({ providerId: "provider-niho", actorId: "niho-user-synthetic-1" })).sellerDisplayName, "NIHO Legal Seller");

      // 外部URL方式は廃止: 旧行が残っていても公開側は読まず、NATIVEで保存し直すと external_url が消える。
      await pool.query(
        `INSERT INTO provider_seller_disclosures (provider_id,method,seller_kind,seller_display_name,external_url,consent_version,consented_at,consented_by_actor_id)
         VALUES ('provider-supper','EXTERNAL','BUSINESS','Synthetic Legal Seller KK','https://example.test/legal','seller-public-disclosure-v1',clock_timestamp(),$1)`,
        [owner.actorId],
      );
      const legacy = await disclosures.getForOwner(owner);
      assert.equal(legacy.disclosure?.method, "EXTERNAL");
      await listedProduct(pool, owner, "synthetic-supper-public");
      assert.equal(await disclosures.getPublicBySlug("synthetic-supper-public"), null);
      await assert.rejects(() => disclosures.save(owner, {
        commandId: randomUUID(), expectedVersion: 1, disclosure: {
          method: "EXTERNAL", sellerKind: "BUSINESS", sellerDisplayName: "Synthetic Legal Seller KK",
          externalUrl: "https://example.test/legal", consentVersion: "seller-public-disclosure-v1", accepted: true,
        } as never,
      }), StoreValidationError);
      const saved = await disclosures.save(owner, {
        commandId: randomUUID(), expectedVersion: 1, disclosure: {
          method: "NATIVE", sellerKind: "BUSINESS", sellerDisplayName: "Synthetic Legal Seller KK", representativeName: "Synthetic Responsible Person",
          publicAddress: "1-2 Synthetic, Kamakura", publicPhone: "046-000-0000", publicEmail: "public@example.test",
          consentVersion: "seller-public-disclosure-v1", accepted: true,
        },
      });
      assert.equal(saved.version, 2);
      assert.equal(saved.method, "NATIVE");
      assert.equal(saved.externalUrl, null);
      await assert.rejects(() => bios.save(editor, { bioJa: "合成の紹介文です。", bioEn: null, expectedVersion: null, consentVersion: HOST_BIO_CONSENT_VERSION }), StoreAccessDeniedError);
      assert.equal((await bios.save(owner, { bioJa: "合成の紹介文です。", bioEn: null, expectedVersion: null, consentVersion: HOST_BIO_CONSENT_VERSION })).version, 1);

      assert.deepEqual(await disclosures.getPublicBySlug("synthetic-supper-public"), {
        method: "NATIVE", sellerKind: "BUSINESS", sellerDisplayName: "Synthetic Legal Seller KK", representativeName: "Synthetic Responsible Person",
        publicAddress: "1-2 Synthetic, Kamakura", publicPhone: "046-000-0000", publicEmail: "public@example.test",
      });
      assert.deepEqual(await bios.getPublicBySlug("synthetic-supper-public"), { ja: "合成の紹介文です。", en: null });
      // Without an ACTIVE host-account OWNER the public seller and bio disappear (the NIHO OWNER row does not count).
      const accounts = new HostAccounts(pool);
      await accounts.suspendHostAccount({ actorId: "test-actor", hostAccountId: owner.actorId, nowUtc: at(1) });
      assert.equal(await disclosures.getPublicBySlug("synthetic-supper-public"), null);
      assert.equal(await bios.getPublicBySlug("synthetic-supper-public"), null);
      await accounts.reactivateHostAccount({ actorId: "test-actor", hostAccountId: owner.actorId, nowUtc: at(2) });
      assert.notEqual(await disclosures.getPublicBySlug("synthetic-supper-public"), null);
    });
  });
});
