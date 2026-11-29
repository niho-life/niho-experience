const MIGRATION_NAME = /^\d{4}_[a-z0-9_]+\.sql$/;
export const MAX_EXPERIENCE_MIGRATIONS = 300;

export function parseExpectedMigrations(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_EXPERIENCE_MIGRATIONS) return null;
  if (value.some((name) => typeof name !== "string" || !MIGRATION_NAME.test(name))) return null;
  const names = value as string[];
  const sorted = [...names].sort();
  if (new Set(names).size !== names.length || names.some((name, index) => name !== sorted[index])) return null;
  return names;
}

export interface MigrationLedgerComparison {
  readonly matches: boolean;
  readonly missing: readonly string[];
  readonly unexpected: readonly string[];
}

export function compareMigrationLedger(expected: readonly string[], applied: readonly string[]): MigrationLedgerComparison {
  const expectedSet = new Set(expected);
  const appliedSet = new Set(applied);
  const missing = expected.filter((name) => !appliedSet.has(name));
  const unexpected = applied.filter((name) => !expectedSet.has(name));
  return { matches: missing.length === 0 && unexpected.length === 0 && applied.length === appliedSet.size, missing, unexpected };
}
