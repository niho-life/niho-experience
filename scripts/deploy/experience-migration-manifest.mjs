import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MIGRATIONS_PATH = "packages/experience-store/migrations";
const MIGRATION_NAME = /^\d{4}_[a-z0-9_]+\.sql$/;
const ROOT = resolve(fileURLToPath(new URL("../../", import.meta.url)));

export function migrationManifestFromNames(paths) {
  const names = paths.map((path) => basename(path)).filter((name) => MIGRATION_NAME.test(name)).sort();
  assert(names.length > 0, "No Experience migrations found");
  assert.equal(new Set(names).size, names.length, "Experience migration names must be unique");
  return { migrations: names };
}

export function migrationManifest({ ref, root = ROOT } = {}) {
  const paths = ref
    ? execFileSync("git", ["ls-tree", "-r", "--name-only", ref, "--", MIGRATIONS_PATH], { cwd: root, encoding: "utf8" }).trim().split(/\r?\n/).filter(Boolean)
    : readdirSync(resolve(root, MIGRATIONS_PATH));
  return migrationManifestFromNames(paths);
}

function main() {
  const args = process.argv.slice(2);
  assert(args.length === 0 || (args.length === 2 && args[0] === "--ref"), "Usage: experience-migration-manifest.mjs [--ref <git-ref>]");
  const manifest = migrationManifest({ ref: args[1] });
  process.stdout.write(`${JSON.stringify(manifest)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
