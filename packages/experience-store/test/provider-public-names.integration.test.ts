import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { StoreAccessDeniedError, StoreConflictError, StoreValidationError } from "../src/errors.ts";
import { ExperiencePublicationRepository } from "../src/experience-publication.ts";
import { ProviderHostBioRepository } from "../src/provider-host-bios.ts";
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
});
