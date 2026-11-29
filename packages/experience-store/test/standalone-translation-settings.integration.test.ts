import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Pool } from "pg";
import { StoreAccessDeniedError, StoreValidationError } from "../src/errors.ts";
import { ProviderStandaloneTranslationSettings } from "../src/standalone-translation-settings.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";

/** Reservation-free interpreting settings (#758): default off, provider-scoped, and OWNER-only. */
const databaseUrl = process.env.TEST_DATABASE_URL;
const ownerA = { providerId: "provider-a", actorId: "owner-a", calendarRoleCeiling: "OWNER" } as const;
const editorA = { providerId: "provider-a", actorId: "editor-a", calendarRoleCeiling: "EDITOR" } as const;
const ownerB = { providerId: "provider-b", actorId: "owner-b", calendarRoleCeiling: "OWNER" } as const;

async function withSettings(run: (pool: Pool, settings: ProviderStandaloneTranslationSettings) => Promise<void>): Promise<void> {
  const db = await createIsolatedDatabase(databaseUrl, "standalone_translation_settings", { max: 3 });
  try {
    await db.pool.query("INSERT INTO experience_providers (id) VALUES ('provider-a'), ('provider-b')");
    await db.pool.query(
      `INSERT INTO provider_memberships (provider_id,member_identity_id,role,active)
       VALUES ('provider-a','owner-a','OWNER',true), ('provider-a','editor-a','EDITOR',true), ('provider-b','owner-b','OWNER',true)`,
    );
    await run(db.pool, new ProviderStandaloneTranslationSettings(db.pool));
  } finally {
    await db.dispose();
  }
}

describe("PostgreSQL provider standalone translation settings (#758)", { skip: databaseUrl === undefined }, () => {
  it("keeps existing providers off until their OWNER opts in, independently per provider", async () => {
    await withSettings(async (_pool, settings) => {
      assert.deepEqual(await settings.get(ownerA), { enabled: false });
      assert.deepEqual(await settings.get(ownerB), { enabled: false });

      assert.deepEqual(await settings.update(ownerA, true), { enabled: true });
      assert.deepEqual(await settings.get(ownerA), { enabled: true });
      assert.deepEqual(await settings.get(ownerB), { enabled: false });
      assert.deepEqual(await settings.update(ownerB, true), { enabled: true });
      assert.deepEqual(await settings.get(ownerA), { enabled: true });
      assert.deepEqual(await settings.update(ownerA, false), { enabled: false });
      assert.deepEqual(await settings.get(ownerA), { enabled: false });
      assert.deepEqual(await settings.get(ownerB), { enabled: true });
    });
  });

  it("does not expose or change the provider-wide switch to a non-OWNER", async () => {
    await withSettings(async (_pool, settings) => {
      await assert.rejects(settings.get(editorA), StoreAccessDeniedError);
      await assert.rejects(settings.update(editorA, true), StoreAccessDeniedError);
      await assert.rejects(settings.update(ownerA, "true" as unknown as boolean), StoreValidationError);
      assert.deepEqual(await settings.get(ownerA), { enabled: false });
    });
  });
});
