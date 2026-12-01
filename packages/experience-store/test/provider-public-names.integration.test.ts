import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { StoreAccessDeniedError, StoreConflictError, StoreValidationError } from "../src/errors.ts";
import { ExperiencePublicationRepository } from "../src/experience-publication.ts";
import { ProviderHostBioRepository } from "../src/provider-host-bios.ts";
import { ProviderPublicNameError } from "../src/provider-public-name.ts";
import { ProviderPublicNameRepository, PROVIDER_PUBLIC_NAME_CONSENT_VERSION } from "../src/provider-public-names.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";

const databaseUrl = process.env.TEST_DATABASE_URL;

describe("Experience host public name", { skip: databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false }, () => {
  it("lets only the current OWNER change the consented public name with CAS, without changing sale state", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "public_names", { max: 4 });
    try {
      const { pool } = db;
      const providerId = "provider-public-name-synthetic";
      const hostAccountId = `hst_${"12".repeat(16)}`;
      const editorId = `hst_${"34".repeat(16)}`;
      await pool.query("INSERT INTO experience_providers (id) VALUES ($1)", [providerId]);
      await pool.query(
        `INSERT INTO host_accounts (id,email,email_key,created_at,updated_at)
         VALUES ($1,'owner@example.test','owner@example.test',clock_timestamp(),clock_timestamp()),
                ($2,'editor@example.test','editor@example.test',clock_timestamp(),clock_timestamp())`,
        [hostAccountId, editorId],
      );
      await pool.query(
        `INSERT INTO provider_memberships (provider_id,member_identity_id,role) VALUES ($1,$2,'OWNER'),($1,$3,'COHOST')`,
        [providerId, hostAccountId, editorId],
      );
      await pool.query(
        `INSERT INTO experience_provider_public_profiles
           (provider_id,public_display_name,public_display_name_en,provider_kind,consent_version,consented_at,
            consented_by_admin_actor_id,consent_source,consented_by_host_account_id)
         VALUES ($1,'NIHO 合成名','Old Name','PERSON',$2,clock_timestamp(),'admin-public-name-synthetic','ADMIN',NULL)`,
        [providerId, PROVIDER_PUBLIC_NAME_CONSENT_VERSION],
      );
      await pool.query(
        `INSERT INTO experience_host_seller_profiles
           (provider_id,legacy_provider_id,provider_display_name,seller_niho_account_ref,stripe_connect_account_ref,seller_display_name)
         VALUES ($1,'legacy-public-name','Operational label',$2,'acct_PublicNameSynthetic','Legal seller')`,
        [providerId, hostAccountId],
      );

      const repository = new ProviderPublicNameRepository(pool);
      const owner = { providerId, hostAccountId } as const;
      const editor = { providerId, hostAccountId: editorId } as const;
      const before = await repository.get(owner);
      assert.deepEqual(before, { publicDisplayName: "NIHO 合成名", publicDisplayNameEn: "Old Name", providerKind: "PERSON", version: 1 });
      await assert.rejects(() => repository.get(editor), StoreAccessDeniedError);
      await assert.rejects(() => repository.save(editor, {
        publicDisplayName: "不許可", publicDisplayNameEn: null, expectedVersion: 1, consentVersion: PROVIDER_PUBLIC_NAME_CONSENT_VERSION,
      }), StoreAccessDeniedError);

      const saved = await repository.save(owner, {
        publicDisplayName: "NIHO 合成名", publicDisplayNameEn: "Kamakura Tea House", providerKind: "BUSINESS", expectedVersion: 1,
        consentVersion: PROVIDER_PUBLIC_NAME_CONSENT_VERSION,
      });
      assert.deepEqual(saved, { publicDisplayName: "NIHO 合成名", publicDisplayNameEn: "Kamakura Tea House", providerKind: "BUSINESS", version: 2 });
      const overview = await new ProviderHostBioRepository(pool).getConsoleOverview({ providerId, actorId: editorId });
      assert.equal(overview.displayName, saved.publicDisplayName);
      assert.equal(overview.displayNameEn, saved.publicDisplayNameEn);
      assert.equal(overview.kind, saved.providerKind);
      await assert.rejects(() => new ProviderHostBioRepository(pool).getConsoleOverview({ providerId, actorId: "other-host" }), StoreAccessDeniedError);
      await assert.rejects(() => repository.save(owner, {
        publicDisplayName: "古い版", publicDisplayNameEn: null, expectedVersion: 1, consentVersion: PROVIDER_PUBLIC_NAME_CONSENT_VERSION,
      }), StoreConflictError);
      await assert.rejects(() => repository.save(owner, {
        publicDisplayName: "NIHO 公式", publicDisplayNameEn: null, expectedVersion: 2, consentVersion: PROVIDER_PUBLIC_NAME_CONSENT_VERSION,
      }), StoreValidationError);

      const publications = new ExperiencePublicationRepository(pool);
      const staff = { providerId, actorId: editorId };
      assert.deepEqual(await publications.getProviderMedia(staff), { version: 1, assets: [] });
      assert.equal((await pool.query("SELECT 1 FROM experience_provider_media_state WHERE provider_id=$1", [providerId])).rowCount, 0);
      const id = randomUUID();
      const logo = {
        id, objectKey: `experience-provider-media/${id}.jpg`, sourceRefHash: "a".repeat(64), width: 640, height: 480,
        byteSize: 2048, altText: "Synthetic logo", altTextJa: "合成ロゴ", placement: "BUSINESS_LOGO" as const, publicCredit: null,
      };
      const ownerActor = { providerId, actorId: hostAccountId };
      const media = await publications.getProviderMedia(ownerActor);
      const withLogo = await publications.addProviderMedia(ownerActor, media.version, logo);
      assert.deepEqual(await publications.getProviderMedia(staff), withLogo);
      await assert.rejects(() => publications.revokeProviderMedia(staff, id, withLogo.version), StoreAccessDeniedError);

      const stored = await pool.query(
        `SELECT profile.public_display_name,profile.public_display_name_en,profile.provider_kind,profile.version,profile.consent_source,
                profile.consented_by_host_account_id,profile.consented_by_admin_actor_id,
                seller.seller_display_name,provider.operations_suspended_at
           FROM experience_provider_public_profiles profile
           JOIN experience_host_seller_profiles seller USING (provider_id)
           JOIN experience_providers provider ON provider.id=profile.provider_id
          WHERE profile.provider_id=$1`,
        [providerId],
      );
      assert.deepEqual(stored.rows[0], {
        public_display_name: "NIHO 合成名", public_display_name_en: "Kamakura Tea House", provider_kind: "BUSINESS", version: "2", consent_source: "OWNER",
        consented_by_host_account_id: hostAccountId, consented_by_admin_actor_id: null,
        seller_display_name: "Legal seller", operations_suspended_at: null,
      });
    } finally {
      await db.dispose();
    }
  });

  it("keeps the registered name of a host with no public profile yet, and refuses every other reserved name (#911)", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "public_names_rowless", { max: 4 });
    try {
      const { pool } = db;
      let serial = 0;
      const seed = async (providerId: string, registered: string | null) => {
        serial += 1;
        const owner = `hst_${String(serial).padStart(2, "0").repeat(16)}`;
        const staff = `hst_${String(serial + 50).padStart(2, "0").repeat(16)}`;
        await pool.query("INSERT INTO experience_providers (id) VALUES ($1)", [providerId]);
        await pool.query(
          `INSERT INTO host_accounts (id,email,email_key,created_at,updated_at)
           VALUES ($1,$3,$3,clock_timestamp(),clock_timestamp()),($2,$4,$4,clock_timestamp(),clock_timestamp())`,
          [owner, staff, `owner-${serial}@example.test`, `staff-${serial}@example.test`],
        );
        await pool.query(
          "INSERT INTO provider_memberships (provider_id,member_identity_id,role) VALUES ($1,$2,'OWNER'),($1,$3,'COHOST')",
          [providerId, owner, staff],
        );
        if (registered !== null) {
          await pool.query(
            `INSERT INTO experience_host_seller_profiles
               (provider_id,legacy_provider_id,provider_display_name,seller_niho_account_ref,stripe_connect_account_ref,seller_display_name)
             VALUES ($1,$2,$3,$4,$5,'Legal seller')`,
            [providerId, `legacy-rowless-${serial}`, registered, owner, `acct_RowlessSynthetic${String(serial).padStart(2, "0")}`],
          );
        }
        return { owner: { providerId, hostAccountId: owner } as const, staff: { providerId, hostAccountId: staff } as const };
      };
      const repository = new ProviderPublicNameRepository(pool);
      const consentVersion = PROVIDER_PUBLIC_NAME_CONSENT_VERSION;
      const refused = async (run: () => Promise<unknown>, code: string, field: string) => {
        await assert.rejects(run, (caught) => caught instanceof ProviderPublicNameError && caught.code === code && caught.field === field);
      };
      const rows = async (providerId: string) => (await pool.query("SELECT 1 FROM experience_provider_public_profiles WHERE provider_id=$1", [providerId])).rowCount;

      // The owner's case: registered as NIHO 鎌倉, nothing saved yet (version 0).
      const a = await seed("provider-rowless-a", "NIHO 鎌倉");
      assert.deepEqual(await repository.get(a.owner), { publicDisplayName: null, publicDisplayNameEn: null, providerKind: null, version: 0 });
      const base = { publicDisplayNameEn: null, providerKind: "PERSON" as const, expectedVersion: 0, consentVersion };
      // What the page cannot be told by the browser: other names with the reserved words, and the staff's attempt.
      await refused(() => repository.save(a.owner, { ...base, publicDisplayName: "NIHO 鎌倉 ツアー" }), "PUBLIC_NAME_RESERVED", "publicDisplayName");
      await refused(() => repository.save(a.owner, { ...base, publicDisplayName: "NIHO 公式" }), "PUBLIC_NAME_RESERVED", "publicDisplayName");
      await refused(() => repository.save(a.owner, { ...base, publicDisplayName: "ＮＩＨＯ 鎌倉" }), "PUBLIC_NAME_RESERVED", "publicDisplayName");
      await refused(() => repository.save(a.owner, { ...base, publicDisplayName: "niho 鎌倉" }), "PUBLIC_NAME_RESERVED", "publicDisplayName");
      await refused(() => repository.save(a.owner, { ...base, publicDisplayName: "NIHO 鎌倉 " }), "PUBLIC_NAME_INVALID", "publicDisplayName");
      await refused(() => repository.save(a.owner, { ...base, publicDisplayName: "NIHO 鎌倉", publicDisplayNameEn: "NIHO Kamakura Tours" }), "PUBLIC_NAME_RESERVED", "publicDisplayNameEn");
      await refused(() => repository.save(a.owner, { ...base, publicDisplayName: "鎌倉 事務局" }), "PUBLIC_NAME_RESERVED", "publicDisplayName");
      await assert.rejects(() => repository.save(a.staff, { ...base, publicDisplayName: "NIHO 鎌倉" }), StoreAccessDeniedError);
      assert.equal(await rows("provider-rowless-a"), 0);

      // The registered name, as the server holds it: ja only, then (another host) ja + the same English, and kind alone with the name unchanged.
      assert.deepEqual(await repository.save(a.owner, { ...base, publicDisplayName: "NIHO 鎌倉" }), {
        publicDisplayName: "NIHO 鎌倉", publicDisplayNameEn: null, providerKind: "PERSON", version: 1,
      });
      const b = await seed("provider-rowless-b", "NIHO 鎌倉");
      assert.deepEqual(await repository.save(b.owner, { ...base, providerKind: "BUSINESS", publicDisplayName: "NIHO 鎌倉", publicDisplayNameEn: "NIHO 鎌倉" }), {
        publicDisplayName: "NIHO 鎌倉", publicDisplayNameEn: "NIHO 鎌倉", providerKind: "BUSINESS", version: 1,
      });
      // The English name alone may differ when it has no reserved word.
      const c = await seed("provider-rowless-c", "NIHO 鎌倉");
      assert.deepEqual(await repository.save(c.owner, { ...base, publicDisplayName: "NIHO 鎌倉", publicDisplayNameEn: "Kamakura Guide" }), {
        publicDisplayName: "NIHO 鎌倉", publicDisplayNameEn: "Kamakura Guide", providerKind: "PERSON", version: 1,
      });

      // Once the row exists, only what the row holds is kept: the registered name no longer is.
      const d = await seed("provider-rowless-d", "NIHO 鎌倉");
      await repository.save(d.owner, { ...base, publicDisplayName: "鎌倉の家" });
      await refused(() => repository.save(d.owner, { ...base, expectedVersion: 1, publicDisplayName: "NIHO 鎌倉" }), "PUBLIC_NAME_RESERVED", "publicDisplayName");
      assert.equal((await repository.save(d.owner, { ...base, expectedVersion: 1, publicDisplayName: "鎌倉の家", providerKind: "BUSINESS" })).version, 2);

      // Another host's registered name is not this host's: it is refused, and so is a host's own id when it holds no name.
      const e = await seed("provider-rowless-e", "NIHO 江ノ島");
      await refused(() => repository.save(e.owner, { ...base, publicDisplayName: "NIHO 鎌倉" }), "PUBLIC_NAME_RESERVED", "publicDisplayName");
      const f = await seed("provider-niho-no-name", null);
      await refused(() => repository.save(f.owner, { ...base, publicDisplayName: "provider-niho-no-name" }), "PUBLIC_NAME_RESERVED", "publicDisplayName");
      await refused(() => repository.save(f.owner, { ...base, publicDisplayName: "NIHO 鎌倉" }), "PUBLIC_NAME_RESERVED", "publicDisplayName");
      assert.equal(await rows("provider-niho-no-name"), 0);

      // A registered name that is not a valid public name (a control character) is kept as it is not: it says what is wrong, not the reserved rule.
      const g = await seed("provider-rowless-g", "NIHO\u0001鎌倉");
      await refused(() => repository.save(g.owner, { ...base, publicDisplayName: "NIHO\u0001鎌倉" }), "PUBLIC_NAME_INVALID", "publicDisplayName");
      assert.equal(await rows("provider-rowless-g"), 0);
    } finally {
      await db.dispose();
    }
  });
});
