import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import pg from "pg";

const databaseUrl = process.env.TEST_DATABASE_URL;
const skip = databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false;
const MIGRATIONS = new URL("../migrations/", import.meta.url);
const TARGET = "0104_id_column_names.sql";

function withDatabase(connectionString: string, database: string): string {
  const url = new URL(connectionString);
  url.pathname = `/${database}`;
  return url.toString();
}

describe("migration 0104 identity column compatibility (#689)", { skip }, () => {
  it("copies identity values exactly and keeps both old and canonical callers synchronized", async () => {
    const names = (await readdir(MIGRATIONS)).filter((name) => /^\d{4}.*\.sql$/.test(name)).sort();
    assert.ok(names.includes(TARGET));
    const database = `exptest_${randomUUID().replaceAll("-", "")}_identity_0104`.slice(0, 63);
    const admin = new pg.Client({ connectionString: databaseUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${database}"`);
    const pool = new pg.Pool({ connectionString: withDatabase(databaseUrl!, database), max: 2 });
    pool.on("error", () => undefined);
    try {
      for (const name of names.filter((item) => item < TARGET)) await pool.query(await readFile(new URL(name, MIGRATIONS), "utf8"));

      const originalHostIdentity = `hst_${"a".repeat(32)}`;
      const originalEventActor = `hst_${"b".repeat(32)}`;
      await pool.query("INSERT INTO experience_providers (id) VALUES ('identity-upgrade-provider')");
      await pool.query(
        "INSERT INTO provider_memberships (provider_id,niho_user_id,role) VALUES ('identity-upgrade-provider',$1,'OWNER')",
        [originalHostIdentity],
      );
      await pool.query(
        "INSERT INTO experience_provider_operations_events (provider_id,kind,reason,actor_niho_user_id) VALUES ('identity-upgrade-provider','SUSPENDED','SYNTHETIC',$1)",
        [originalEventActor],
      );

      const receiptKey = randomUUID();
      await pool.query(
        `INSERT INTO guide_admin_command_receipts
           (idempotency_key, request_hash, actor_niho_user_id, target_kind, target_id, action, result)
         VALUES ($1, $2, $3, 'CATEGORY', 'identity-upgrade-category', 'category.put', '{}'::jsonb)`,
        [receiptKey, "a".repeat(64), originalEventActor],
      );
      await assert.rejects(
        pool.query("UPDATE guide_admin_command_receipts SET actor_niho_user_id='different-actor' WHERE idempotency_key=$1", [receiptKey]),
        { code: "23514" },
      );

      await pool.query(await readFile(new URL(TARGET, MIGRATIONS), "utf8"));

      const receipt = await pool.query(
        "SELECT actor_niho_user_id,actor_id FROM guide_admin_command_receipts WHERE idempotency_key=$1", [receiptKey],
      );
      assert.deepEqual(receipt.rows, [{ actor_niho_user_id: originalEventActor, actor_id: originalEventActor }]);
      await assert.rejects(
        pool.query("UPDATE guide_admin_command_receipts SET actor_id='different-actor' WHERE idempotency_key=$1", [receiptKey]),
        { code: "23514" },
      );
      await assert.rejects(
        pool.query("DELETE FROM guide_admin_command_receipts WHERE idempotency_key=$1", [receiptKey]),
        { code: "23514" },
      );

      assert.deepEqual(
        (await pool.query("SELECT niho_user_id,member_identity_id FROM provider_memberships")).rows,
        [{ niho_user_id: originalHostIdentity, member_identity_id: originalHostIdentity }],
        "existing hst_ membership identity is preserved byte-for-byte",
      );
      assert.deepEqual(
        (await pool.query("SELECT actor_niho_user_id,actor_id FROM experience_provider_operations_events")).rows,
        [{ actor_niho_user_id: originalEventActor, actor_id: originalEventActor }],
        "append-only actor history still identifies the same Experience account",
      );

      await pool.query("UPDATE provider_memberships SET niho_user_id='old-writer-id' WHERE provider_id='identity-upgrade-provider'");
      assert.equal((await pool.query("SELECT member_identity_id FROM provider_memberships")).rows[0]?.member_identity_id, "old-writer-id");
      await pool.query("UPDATE provider_memberships SET member_identity_id='hst_new_canonical_identity' WHERE provider_id='identity-upgrade-provider'");
      assert.equal((await pool.query("SELECT niho_user_id FROM provider_memberships")).rows[0]?.niho_user_id, "hst_new_canonical_identity");

      await pool.query("INSERT INTO provider_memberships (provider_id,niho_user_id,role) VALUES ('identity-upgrade-provider','old-only-writer','EDITOR')");
      await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role) VALUES ('identity-upgrade-provider','canonical-only-writer','VIEWER')");
      assert.deepEqual(
        (await pool.query("SELECT niho_user_id,member_identity_id FROM provider_memberships WHERE niho_user_id IN ('old-only-writer','canonical-only-writer') ORDER BY niho_user_id")).rows,
        [
          { niho_user_id: "canonical-only-writer", member_identity_id: "canonical-only-writer" },
          { niho_user_id: "old-only-writer", member_identity_id: "old-only-writer" },
        ],
      );
      await assert.rejects(
        pool.query("UPDATE provider_memberships SET niho_user_id='conflicting-old',member_identity_id='conflicting-new' WHERE provider_id='identity-upgrade-provider' AND niho_user_id='old-only-writer'"),
        { code: "23514" },
        "ambiguous dual writes fail instead of silently changing identity",
      );

      await pool.query(
        "INSERT INTO experience_provider_operations_events (provider_id,kind,reason,actor_id) VALUES ('identity-upgrade-provider','CLEARED','SYNTHETIC','canonical-event-actor')",
      );
      assert.equal(
        (await pool.query("SELECT actor_niho_user_id FROM experience_provider_operations_events WHERE kind='CLEARED'")).rows[0]?.actor_niho_user_id,
        "canonical-event-actor",
        "new audit rows written by canonical callers retain the old revision's readable value",
      );
    } finally {
      await pool.end().catch(() => undefined);
      await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`).catch(() => undefined);
      await admin.end().catch(() => undefined);
    }
  });
});
