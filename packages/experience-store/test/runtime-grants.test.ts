import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

interface RuntimeGrant { readonly write: readonly string[]; readonly updateColumns?: readonly string[] }

function updateAllowed(grant: RuntimeGrant, clause: string): boolean {
  if (grant.write.includes("UPDATE")) return true;
  const columns = [...clause.matchAll(/(?:^|,)\s*([a-z_]+)\s*=/g)].map((match) => match[1]!);
  return columns.length > 0 && columns.every((column) => grant.updateColumns?.includes(column));
}

const repo = new URL("../../../", import.meta.url);
const { MIGRATION_LEDGER_READ_COLUMNS, OPERATOR_ONLY_SOURCES, RUNTIME_TABLE_GRANTS } = await import(new URL("scripts/gcp/experience-db-grants.mjs", repo).href) as {
  MIGRATION_LEDGER_READ_COLUMNS: readonly string[];
  OPERATOR_ONLY_SOURCES: readonly string[];
  RUNTIME_TABLE_GRANTS: Readonly<Record<string, RuntimeGrant>>;
};
const operatorOnly = new Set(OPERATOR_ONLY_SOURCES.map((source) => fileURLToPath(new URL(source, repo))));

async function sourceFiles(dir: URL, extensions: readonly string[] = [".ts"]): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => entry.isFile() && extensions.some((extension) => entry.name.endsWith(extension)) && !entry.name.endsWith(".test.ts"))
    .map((entry) => resolve(entry.parentPath, entry.name));
}

/**
 * SQL lives in template, double-, or single-quoted literals in the store and the web server code. The
 * operator-only sources run with the migration identity, not the runtime, and are left out.
 */
async function sqlLiterals(): Promise<string[]> {
  const files = [
    ...await sourceFiles(new URL("packages/experience-store/src/", repo)),
    ...await sourceFiles(new URL("apps/web/src/", repo)),
  ].filter((file) => !operatorOnly.has(file));
  const literals: string[] = [];
  for (const file of files) {
    const text = await readFile(file, "utf8");
    for (const match of text.matchAll(/`([^`]*)`|"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/g)) {
      const value = match[1] ?? match[2] ?? match[3] ?? "";
      if (/\b(INSERT INTO|UPDATE|DELETE FROM|FOR (?:UPDATE|SHARE|NO KEY UPDATE|KEY SHARE))\b/.test(value)) literals.push(value);
    }
  }
  return literals;
}

describe("Experience runtime grants", () => {
  it("gives the runtime only column-level SELECT on migration names", async () => {
    assert.deepEqual(MIGRATION_LEDGER_READ_COLUMNS, ["name"]);
    const migrations = await readFile(new URL("scripts/gcp/apply-experience-db-migrations.mjs", repo), "utf8");
    assert.match(migrations, /GRANT SELECT \(\$\{MIGRATION_LEDGER_READ_COLUMNS\.map\(ident\)\.join\(", "\)\}\) ON \$\{ledger\} TO \$\{runtime\}/);
    assert.match(migrations, /has_column_privilege\(\$1, attrelid, attname, 'SELECT'\)/);
  });

  it("keeps the operator-only sources out of the runtime's reach", async () => {
    assert.ok(OPERATOR_ONLY_SOURCES.length > 0);
    const index = await readFile(new URL("packages/experience-store/src/index.ts", repo), "utf8");
    const web = await sourceFiles(new URL("apps/web/src/", repo), [".ts", ".tsx", ".js", ".mjs"]);
    for (const source of OPERATOR_ONLY_SOURCES) {
      // The file exists (a renamed one would silently fall back into the runtime scan otherwise).
      await readFile(new URL(source, repo), "utf8");
      const module = basename(source, ".ts");
      assert.equal(index.includes(module), false, `index.ts exports ${module}`);
      for (const file of web) {
        assert.equal((await readFile(file, "utf8")).includes(module), false, `${file} reaches ${module}`);
      }
    }
  });

  it("keeps activation commands append-only and limits binding mutation columns", () => {
    assert.deepEqual(RUNTIME_TABLE_GRANTS.google_channel_activation_commands, { write: ["INSERT"] });
    assert.deepEqual(RUNTIME_TABLE_GRANTS.google_channel_output_bindings?.updateColumns,
      ["active", "binding_version", "initialize_missing_open_anchor", "updated_at"]);
    assert.deepEqual(RUNTIME_TABLE_GRANTS.guest_mail_delivery_feedback?.updateColumns, ["created_at"]);
    // Self-registration records (#707) are written with the provider and never changed.
    assert.deepEqual(RUNTIME_TABLE_GRANTS.experience_provider_self_registrations, { write: ["INSERT"] });
    // The office's tools (#711): the operations log is append-only, the host's suspension columns are the only provider columns that move.
    assert.deepEqual(RUNTIME_TABLE_GRANTS.experience_provider_operations_events, { write: ["INSERT"] });
    // Closing a host (#942): the closed mark is the only other provider column that moves, once; its record and the seller copy are append-only.
    assert.deepEqual(RUNTIME_TABLE_GRANTS.experience_providers?.updateColumns,
      ["created_at", "operations_suspended_at", "operations_suspension_code", "operations_suspended_by_actor_id", "closed_at", "closed_by_actor_id"]);
    assert.deepEqual(RUNTIME_TABLE_GRANTS.experience_provider_closures, { write: ["INSERT"] });
    assert.deepEqual(RUNTIME_TABLE_GRANTS.provider_seller_disclosure_snapshots, { write: ["INSERT"] });
    assert.deepEqual(RUNTIME_TABLE_GRANTS.host_account_operation_events, { write: ["INSERT"] });
    assert.deepEqual(RUNTIME_TABLE_GRANTS.experience_office_notices, { write: ["INSERT", "UPDATE"] });
    // The host's payout account (#710): the runtime inserts a row and writes its Stripe account ID once; it neither deletes nor retires.
    assert.deepEqual(RUNTIME_TABLE_GRANTS.experience_connect_accounts, { write: ["INSERT"], updateColumns: ["stripe_account_ref"] });
    // The runtime inserts a seller profile only for the host's own Stripe account (#726, 0099: a trigger refuses any other insert); nothing else moves.
    assert.deepEqual(RUNTIME_TABLE_GRANTS.experience_host_seller_profiles, { write: ["INSERT"], updateColumns: ["updated_at"] });
    // 代理受領の同意 (#725): inserted; a withdrawal marks the active row revoked, and nothing else moves.
    assert.deepEqual(RUNTIME_TABLE_GRANTS.provider_agent_sales_consents, { write: ["INSERT"], updateColumns: ["revoked_at", "revoked_by_host_account_id"] });
    // 代理受領の送金 (#725, 3b-2): the ledger and its taking-backs move; the offsets and the events are append-only.
    assert.deepEqual(RUNTIME_TABLE_GRANTS.experience_agent_payouts, { write: ["INSERT", "UPDATE"] });
    assert.deepEqual(RUNTIME_TABLE_GRANTS.experience_agent_payout_adjustments, { write: ["INSERT", "UPDATE"] });
    assert.deepEqual(RUNTIME_TABLE_GRANTS.experience_agent_payout_offsets, { write: ["INSERT"] });
    assert.deepEqual(RUNTIME_TABLE_GRANTS.experience_agent_payout_events, { write: ["INSERT"] });
    assert.deepEqual(RUNTIME_TABLE_GRANTS.experience_support_payout_events, { write: ["INSERT"] });
    const binding = RUNTIME_TABLE_GRANTS.google_channel_output_bindings!;
    assert.equal(updateAllowed(binding, "active=true,binding_version=binding_version+1,updated_at=clock_timestamp()"), true);
    assert.equal(updateAllowed(binding, "active=true,opaque_calendar_id=$1"), false);
    assert.equal(updateAllowed(binding, "connection_generation=$1"), false);
    assert.equal(updateAllowed(RUNTIME_TABLE_GRANTS.google_channel_activation_commands!, "applied_at=clock_timestamp()"), false);
  });

  it("declares exactly the tables the migrations create", async () => {
    const dir = new URL("packages/experience-store/migrations/", repo);
    const tables = new Set<string>();
    for (const name of (await readdir(dir)).filter((file) => /^\d{4}_.*\.sql$/.test(file))) {
      const sql = await readFile(new URL(name, dir), "utf8");
      for (const match of sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?([a-z_]+)/g)) tables.add(match[1]!);
      for (const match of sql.matchAll(/DROP TABLE IF EXISTS ([a-z_]+)/g)) tables.delete(match[1]!);
    }
    assert.deepEqual(Object.keys(RUNTIME_TABLE_GRANTS).sort(), [...tables].sort());
  });

  it("covers every write, upsert, and row lock the code issues", async () => {
    const tables = new Set(Object.keys(RUNTIME_TABLE_GRANTS));
    const missing = new Set<string>();
    const need = (table: string, privilege: "INSERT" | "UPDATE" | "DELETE" | "LOCK") => {
      if (!tables.has(table)) return;
      const grant = RUNTIME_TABLE_GRANTS[table]!;
      const ok = privilege === "LOCK"
        ? grant.write.includes("UPDATE") || (grant.updateColumns?.length ?? 0) > 0
        : grant.write.includes(privilege);
      if (!ok) missing.add(`${privilege} ${table}`);
    };
    for (const sql of await sqlLiterals()) {
      for (const match of sql.matchAll(/INSERT INTO\s+([a-z_]+)/g)) {
        need(match[1]!, "INSERT");
        const upsert = /ON CONFLICT[\s\S]*DO UPDATE\s+SET\s+([\s\S]*?)(?:\bRETURNING\b|$)/.exec(sql);
        if (upsert && tables.has(match[1]!) && !updateAllowed(RUNTIME_TABLE_GRANTS[match[1]!]!, upsert[1]!)) {
          missing.add(`UPDATE ${match[1]}`);
        }
      }
      for (const match of sql.matchAll(/\bUPDATE\s+([a-z_]+)(?:\s+(?:AS\s+)?[a-z_]+)?\s+SET\s+([\s\S]*?)(?:\bWHERE\b|\bRETURNING\b|$)/g)) {
        if (tables.has(match[1]!) && !updateAllowed(RUNTIME_TABLE_GRANTS[match[1]!]!, match[2]!)) missing.add(`UPDATE ${match[1]}`);
      }
      for (const match of sql.matchAll(/DELETE FROM\s+([a-z_]+)/g)) need(match[1]!, "DELETE");
      for (const lock of sql.matchAll(/FOR (?:UPDATE|SHARE|NO KEY UPDATE|KEY SHARE)(?:\s+OF\s+([a-z_][a-z0-9_]*(?:\s*,\s*[a-z_][a-z0-9_]*)*))?/g)) {
        const aliases = new Map<string, string>();
        for (const from of sql.matchAll(/(?:FROM|JOIN)\s+([a-z_]+)(?:\s+(?:AS\s+)?([a-z][a-z0-9_]*))?/g)) {
          if (!tables.has(from[1]!)) continue;
          aliases.set(from[1]!, from[1]!);
          if (from[2]) aliases.set(from[2], from[1]!);
        }
        const locked = lock[1] ? lock[1].split(",").map((alias) => aliases.get(alias.trim())) : [...new Set(aliases.values())];
        for (const table of locked) if (table) need(table, "LOCK");
      }
    }
    assert.deepEqual([...missing].sort(), []);
  });
});
