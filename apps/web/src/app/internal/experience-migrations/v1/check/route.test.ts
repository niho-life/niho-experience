import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  query: vi.fn(),
  pool: { query: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/google-service-identity", () => ({ verifyGoogleServiceIdentity: mocks.verify }));
vi.mock("@/lib/experience/store-server", () => ({ experiencePool: () => mocks.pool }));
vi.mock("@/lib/experience/store-error-logging", () => ({ logExperienceReadFailure: vi.fn() }));

import { GET } from "./route";
import { logExperienceReadFailure } from "@/lib/experience/store-error-logging";

const AUDIENCE = "https://travel-candidate.niho.life/internal/experience-migrations/v1/check";
const EMAIL = "deployer@niho-app-prd.iam.gserviceaccount.com";
const MANIFEST = ["0101_niho_support_sales.sql", "0102_thread_handler.sql", "0103_support_payout_statements.sql"];

function request(migrations: unknown = MANIFEST): Request {
  const encoded = Array.isArray(migrations) ? migrations.join("|") : String(migrations);
  return new Request(`${AUDIENCE}?migrations=${encodeURIComponent(encoded)}`, {
    headers: { authorization: "Bearer signed.google.token" },
  });
}

beforeEach(() => {
  vi.stubEnv("EXPERIENCE_MIGRATION_CHECK_AUDIENCE", AUDIENCE);
  vi.stubEnv("EXPERIENCE_MIGRATION_CHECK_SERVICE_ACCOUNT_EMAIL", EMAIL);
  mocks.verify.mockReset().mockResolvedValue({ ok: true });
  mocks.pool.query.mockReset().mockResolvedValue({ rows: MANIFEST.map((name) => ({ name })) });
});

describe("production migration ledger check", () => {
  it("requires the configured Google service identity before reading the database", async () => {
    mocks.verify.mockResolvedValueOnce({ ok: false, kind: "invalid" });
    const response = await GET(request());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false, error: "unauthorized" });
    expect(mocks.pool.query).not.toHaveBeenCalled();
  });

  it("accepts only an exact, ordered migration manifest and reads names only", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, migrationCount: MANIFEST.length });
    expect(mocks.pool.query).toHaveBeenCalledWith("SELECT name FROM public.experience_schema_migrations ORDER BY name");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("fails closed when any expected migration is missing or the database has an unexpected migration", async () => {
    mocks.pool.query.mockResolvedValueOnce({ rows: MANIFEST.slice(0, 2).map((name) => ({ name })) });
    const missing = await GET(request());
    expect(missing.status).toBe(409);
    expect(await missing.json()).toMatchObject({ ok: false, error: "migration_mismatch", missing: [MANIFEST[2]], unexpected: [] });

    mocks.pool.query.mockResolvedValueOnce({ rows: [...MANIFEST, "0104_unknown.sql"].map((name) => ({ name })) });
    const unexpected = await GET(request());
    expect(unexpected.status).toBe(409);
    expect(await unexpected.json()).toMatchObject({ missing: [], unexpected: ["0104_unknown.sql"] });
  });

  it("rejects malformed, duplicate, unsorted, oversized, and empty manifests", async () => {
    for (const migrations of [[], ["../0101_bad.sql"], [MANIFEST[0], MANIFEST[0]], [...MANIFEST].reverse(), ["x".repeat(500)]]) {
      const response = await GET(request(migrations));
      expect(response.status).toBe(400);
    }
    expect(await GET(request("" )).then((response) => response.status)).toBe(400);
    expect(mocks.pool.query).not.toHaveBeenCalled();
  });

  it("logs only safe error metadata when the ledger cannot be read", async () => {
    const failure = Object.assign(new Error("guest@example.com SELECT secret"), { code: "42P01" });
    mocks.pool.query.mockRejectedValueOnce(failure);
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(logExperienceReadFailure).toHaveBeenCalledWith("migration_ledger_check", failure);
  });
});
