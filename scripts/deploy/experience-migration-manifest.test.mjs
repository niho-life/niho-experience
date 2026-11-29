import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { migrationManifestFromNames } from "./experience-migration-manifest.mjs";

describe("production migration manifest", () => {
  it("uses exactly the numbered migration files in lexical application order", () => {
    assert.deepEqual(migrationManifestFromNames([
      "packages/experience-store/migrations/0102_thread_handler.sql",
      "README.md",
      "packages/experience-store/migrations/0101_niho_support_sales.sql",
      "packages/experience-store/migrations/0104_support_a.sql",
      "packages/experience-store/migrations/0104_support_b.sql",
    ]), {
      migrations: ["0101_niho_support_sales.sql", "0102_thread_handler.sql", "0104_support_a.sql", "0104_support_b.sql"],
    });
  });

  it("refuses an empty or duplicate migration set", () => {
    assert.throws(() => migrationManifestFromNames(["README.md"]), /No Experience migrations/);
    assert.throws(() => migrationManifestFromNames([
      "0101_first.sql", "0101_first.sql",
    ]), /must be unique/);
  });
});
