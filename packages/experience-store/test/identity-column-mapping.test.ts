import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const migration = readFileSync(new URL("../migrations/0104_id_column_names.sql", import.meta.url), "utf8");
const mappingDoc = readFileSync(new URL("../../../docs/identity-column-mapping.md", import.meta.url), "utf8");

function pairs(values: Iterable<readonly [string, string, string]>): string[] {
  return [...values].map(([table, oldColumn, newColumn]) => `${table}.${oldColumn}->${newColumn}`).sort();
}

test("#689 migration, documentation, and rolling-compatibility triggers cover the same identity columns", () => {
  const migrationPairs = [...migration.matchAll(/UPDATE ([a-z_]+) SET ([a-z_]+) = ([a-z_]+);/g)]
    .map(([, table, newColumn, oldColumn]) => [table!, oldColumn!, newColumn!] as const);
  const docPairs = [...mappingDoc.matchAll(/^\| ([a-z_]+) \| `([a-z_]+)` \| `([a-z_]+)` \|$/gm)]
    .map(([, table, oldColumn, newColumn]) => [table!, oldColumn!, newColumn!] as const);
  const triggerPairs = [...migration.matchAll(/CREATE TRIGGER a_identity_column_compat_([a-z_]+)[\s\S]*?EXECUTE FUNCTION sync_identity_column_compatibility\(([^)]*)\);/g)]
    .flatMap(([, table, args]) => {
      const columns = [...args!.matchAll(/'([a-z_]+)'/g)].map(([, column]) => column!);
      assert.equal(columns.length % 2, 0, "compatibility trigger arguments must be old/new pairs");
      return Array.from({ length: columns.length / 2 }, (_, index) => [table!, columns[index * 2]!, columns[index * 2 + 1]!] as const);
    });

  assert.equal(migrationPairs.length, 62, "migration mapping count changed; review the documentation and trigger coverage");
  assert.equal(new Set(pairs(migrationPairs)).size, migrationPairs.length, "migration mapping pairs must be unique");
  assert.deepEqual(pairs(docPairs), pairs(migrationPairs), "documentation must list every migrated old/new column pair");
  assert.deepEqual(pairs(triggerPairs), pairs(migrationPairs), "compatibility triggers must sync every migrated old/new column pair");
  assert.equal(migrationPairs.some(([table, oldColumn]) => table === "host_account_identities" && oldColumn === "niho_user_id"), false);
  assert.match(migration, /NULLIF\(current_row -> old_column, 'null'::jsonb\)/, "SQL NULL values must be normalized before alias comparison");
  assert.match(migration, /NULLIF\(previous_row -> old_column, 'null'::jsonb\)/, "SQL NULL values must be normalized before detecting changed aliases");
});
