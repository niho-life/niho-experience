import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { describe, it } from "node:test";

const repo = new URL("../../../", import.meta.url);
const { atomicMigrationSql, migrationBody, pendingMigrations } = await import(new URL("scripts/gcp/migration-sql.mjs", repo).href) as {
  atomicMigrationSql(input: { name: string; source: string; ledger: string; sha256: string; escapeLiteral(value: string): string }): string;
  migrationBody(name: string, source: string): string;
  pendingMigrations(input: { files: readonly string[]; applied: readonly string[]; allowOutOfOrder?: readonly string[] }): { pending: string[]; outOfOrder: string[] };
};
const databaseUrl = process.env.TEST_DATABASE_URL;
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
const HASH = "a".repeat(64);

describe("atomic migration SQL", () => {
  it("replaces the file's own BEGIN/COMMIT with one transaction that also records the ledger row", () => {
    const sql = atomicMigrationSql({ name: "0001_x.sql", source: "-- note\nBEGIN;\nCREATE TABLE t (id int);\nCOMMIT;\n", ledger: "ledger", sha256: HASH, escapeLiteral: quote });
    assert.equal(sql, `BEGIN;\nCREATE TABLE t (id int);\nINSERT INTO ledger (name,sha256) VALUES ('0001_x.sql','${HASH}');\nCOMMIT;`);
    // A file that never opened a transaction is wrapped as it is.
    assert.equal(migrationBody("0003_x.sql", "ALTER TABLE t ADD COLUMN c int;\n"), "ALTER TABLE t ADD COLUMN c int;\n");
  });

  it("refuses a file whose transaction control it cannot place", () => {
    for (const source of [
      "BEGIN;\nCREATE TABLE t (id int);\n",
      "CREATE TABLE t (id int);\nCOMMIT;\n",
      "BEGIN;\nCREATE TABLE a (id int);\nCOMMIT;\nBEGIN;\nCREATE TABLE b (id int);\nCOMMIT;\n",
      "BEGIN;\nCREATE TABLE a (id int);\nROLLBACK;\nCOMMIT;\n",
      "CREATE TABLE a (id int);\nBEGIN;\n",
    ]) assert.throws(() => migrationBody("0001_x.sql", source), /transaction|BEGIN/, source);
  });

  it("accepts every migration file in the repository, and plpgsql END; is not transaction control", async () => {
    const dir = new URL("packages/experience-store/migrations/", repo);
    const names = (await readdir(dir)).filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name));
    assert.ok(names.length > 20);
    for (const name of names) {
      const body = migrationBody(name, await readFile(new URL(name, dir), "utf8"));
      assert.doesNotMatch(body, /^\s*(?:BEGIN|COMMIT|ROLLBACK)\s*;\s*$/im, name);
    }
  });
});

describe("pending migrations", () => {
  const files = ["0021_a.sql", "0022_late.sql", "0023_b.sql", "0024_c.sql", "0021_early.sql"];

  it("applies every file not in the ledger, in name order", () => {
    assert.deepEqual(pendingMigrations({ files, applied: [] }), { pending: [...files].sort(), outOfOrder: [] });
    assert.deepEqual(pendingMigrations({ files, applied: ["0021_a.sql", "0021_early.sql", "0022_late.sql", "0023_b.sql"] }), { pending: ["0024_c.sql"], outOfOrder: [] });
  });

  it("stops at a pending file that sorts before an applied one, unless the operator names exactly those files", () => {
    const applied = ["0021_a.sql", "0023_b.sql"];
    assert.throws(() => pendingMigrations({ files, applied }), /sorts before an applied one/);
    // Naming one of two is not enough.
    assert.throws(() => pendingMigrations({ files, applied, allowOutOfOrder: ["0022_late.sql"] }), /sorts before an applied one/);
    assert.deepEqual(
      pendingMigrations({ files, applied, allowOutOfOrder: ["0021_early.sql", "0022_late.sql"] }),
      { pending: ["0021_early.sql", "0022_late.sql", "0024_c.sql"], outOfOrder: ["0021_early.sql", "0022_late.sql"] },
    );
  });

  it("refuses a named file that is already applied, unknown, or not out of order", () => {
    const applied = ["0021_a.sql", "0023_b.sql"];
    const both = ["0021_early.sql", "0022_late.sql"];
    assert.throws(() => pendingMigrations({ files, applied, allowOutOfOrder: [...both, "0021_a.sql"] }), /not a pending migration/);
    assert.throws(() => pendingMigrations({ files, applied, allowOutOfOrder: [...both, "0099_missing.sql"] }), /not a pending migration/);
    assert.throws(() => pendingMigrations({ files, applied, allowOutOfOrder: [...both, "0024_c.sql"] }), /not out of order/);
  });
});

describe("PostgreSQL atomic migration apply", { skip: databaseUrl === undefined }, () => {
  it("leaves neither the schema change nor the ledger row when the run fails, and both when it succeeds", async () => {
    const { Client } = await import("pg");
    const schema = `migration_sql_${Date.now()}`;
    const client = new Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET search_path=${schema}`);
      await client.query("CREATE TABLE ledger (name text PRIMARY KEY, sha256 text NOT NULL)");
      const exists = async () => (await client.query("SELECT to_regclass('t') IS NOT NULL AS present")).rows[0].present as boolean;
      const rows = async () => Number((await client.query("SELECT count(*)::int AS n FROM ledger")).rows[0].n);
      const run = (name: string, source: string) => atomicMigrationSql({ name, source, ledger: "ledger", sha256: HASH, escapeLiteral: (value) => client.escapeLiteral(value) });

      // The migration's last statement fails: its earlier statements and the ledger row are rolled back together.
      await assert.rejects(() => client.query(run("0001_a.sql", "BEGIN;\nCREATE TABLE t (id int);\nINSERT INTO nowhere VALUES (1);\nCOMMIT;\n")));
      await client.query("ROLLBACK");
      assert.equal(await exists(), false);
      assert.equal(await rows(), 0);

      // The ledger row cannot be written (name already recorded): the schema change is rolled back with it.
      await client.query(`INSERT INTO ledger VALUES ('0002_b.sql','${HASH}')`);
      await assert.rejects(() => client.query(run("0002_b.sql", "BEGIN;\nCREATE TABLE t (id int);\nCOMMIT;\n")));
      await client.query("ROLLBACK");
      assert.equal(await exists(), false);
      assert.equal(await rows(), 1);

      await client.query(run("0003_c.sql", "BEGIN;\nCREATE TABLE t (id int);\nCOMMIT;\n"));
      assert.equal(await exists(), true);
      assert.equal(await rows(), 2);
    } finally {
      await client.query("ROLLBACK").catch(() => {});
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
      await client.end();
    }
  });
});

describe("identity aliases on a populated database", { skip: databaseUrl === undefined }, () => {
  it("copies protected history with the 0104 migration applied after 0106 and restores the guards", async () => {
    const { Client } = await import("pg");
    const schema = `identity_migration_${randomUUID().replaceAll("-", "")}`;
    const client = new Client({ connectionString: databaseUrl });
    const target = "0104_id_column_names.sql";
    const dir = new URL("packages/experience-store/migrations/", repo);
    const files = (await readdir(dir)).filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();
    const applied = files.filter((name) => name !== target);
    const legacySale = `INSERT INTO experience_product_publications
      (provider_id,product_id,draft_version,slug,public_title,content,currency,unit_amount,cancellation_terms_ref,
       seller_niho_account_ref,stripe_connect_account_ref,seller_display_name,consent_version,published_by_niho_user_id)
      VALUES ('synthetic','synthetic-product',$1,'synthetic-walk','Synthetic walk','{}','JPY',5000,'cancel-v1',
              'seller-synthetic','acct_Synthetic','Synthetic legal seller','v1','synthetic-owner')`;
    await client.connect();
    try {
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET search_path=${schema}`);
      for (const file of applied) {
        if (file === "0092_experience_booking_publication.sql") {
          await client.query(`
            INSERT INTO experience_providers (id) VALUES ('synthetic');
            INSERT INTO provider_memberships (provider_id,niho_user_id,role) VALUES ('synthetic','synthetic-owner','OWNER');
            INSERT INTO experience_products
              (provider_id,id,slug,status,public_title,currency,unit_amount,cancellation_terms_ref,
               seller_niho_account_ref,stripe_connect_account_ref,seller_display_name)
            VALUES ('synthetic','synthetic-product','synthetic-walk','DRAFT','Synthetic walk','JPY',5000,'cancel-v1',
                    'seller-synthetic','acct_Synthetic','Synthetic legal seller');
          `);
          await client.query(legacySale, [1]);
        }
        await client.query(await readFile(new URL(file, dir), "utf8"));
      }
      await client.query(`
        INSERT INTO guide_admin_command_receipts (idempotency_key,request_hash,actor_niho_user_id,target_kind,target_id,action,result)
          VALUES ('00000000-0000-4000-8000-000000000901',repeat('a',64),'synthetic-admin','CATEGORY','synthetic','category.put','{}');
        INSERT INTO admin_product_draft_audit_events (actor_niho_user_id,provider_id,product_id,action)
          VALUES ('synthetic-admin','synthetic','synthetic-product','DRAFT_CREATED');
        CREATE TABLE ledger (name text PRIMARY KEY, sha256 text NOT NULL);
      `);
      const { pending } = pendingMigrations({ files, applied, allowOutOfOrder: [target] });
      assert.deepEqual(pending, [target]);
      const source = await readFile(new URL(target, dir), "utf8");
      await client.query(atomicMigrationSql({ name: target, source, ledger: "ledger", sha256: HASH, escapeLiteral: quote }));

      for (const table of ["guide_admin_command_receipts", "admin_product_draft_audit_events"]) {
        assert.deepEqual((await client.query(`SELECT actor_id, actor_niho_user_id FROM ${table}`)).rows, [
          { actor_id: "synthetic-admin", actor_niho_user_id: "synthetic-admin" },
        ]);
        await assert.rejects(() => client.query(`UPDATE ${table} SET actor_id='other'`), (error) => (error as { code?: string }).code === "23514" || (error as Error).message.includes("immutable"));
      }
      assert.deepEqual((await client.query(`
        SELECT published_by_actor_id, published_by_niho_user_id, published_by_admin_actor_id, sale_terms_version::int
        FROM experience_product_publications
      `)).rows, [{ published_by_actor_id: "synthetic-owner", published_by_niho_user_id: "synthetic-owner", published_by_admin_actor_id: null, sale_terms_version: 0 }]);
      assert.equal((await client.query("SELECT name FROM ledger")).rows[0]?.name, target);
      await assert.rejects(() => client.query("UPDATE experience_product_publications SET public_title='Other'"), /immutable/);
      await assert.rejects(() => client.query(legacySale, [2]), (error) => (error as { constraint?: string }).constraint === "experience_product_publications_sale_has_terms");
    } finally {
      await client.query("ROLLBACK").catch(() => {});
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
      await client.end();
    }
  });
});
