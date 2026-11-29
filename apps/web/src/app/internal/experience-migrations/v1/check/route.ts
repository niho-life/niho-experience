import { verifyGoogleServiceIdentity } from "@/lib/google-service-identity";
import { compareMigrationLedger, parseExpectedMigrations } from "@/lib/experience/migration-ledger-check";
import { experiencePool } from "@/lib/experience/store-server";
import { logExperienceReadFailure } from "@/lib/experience/store-error-logging";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY_BYTES = 20_000;
const NO_STORE = { "cache-control": "private, no-store" };
const SERVICE_ACCOUNT_EMAIL = /^[a-z0-9][a-z0-9-]*@[a-z0-9][a-z0-9-]*\.iam\.gserviceaccount\.com$/;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

function expectedMigrations(request: Request): string[] | null {
  const encoded = new URL(request.url).searchParams.get("migrations");
  if (!encoded || encoded.length > MAX_BODY_BYTES) return null;
  return parseExpectedMigrations(encoded.split("|"));
}

/** The production deployer calls this with the manifest from the candidate SHA before accepting or promoting it. */
export async function GET(request: Request): Promise<Response> {
  const audience = process.env.EXPERIENCE_MIGRATION_CHECK_AUDIENCE?.trim() ?? "";
  const serviceAccountEmail = process.env.EXPERIENCE_MIGRATION_CHECK_SERVICE_ACCOUNT_EMAIL?.trim() ?? "";
  if (!audience || !SERVICE_ACCOUNT_EMAIL.test(serviceAccountEmail)) return json({ ok: false, error: "check_not_configured" }, 503);

  const identity = await verifyGoogleServiceIdentity(request, { audience, serviceAccountEmail });
  if (!identity.ok) {
    return json({ ok: false, error: identity.kind === "outage" ? "identity_verification_unavailable" : "unauthorized" }, identity.kind === "outage" ? 503 : 401);
  }

  const expected = expectedMigrations(request);
  if (!expected) return json({ ok: false, error: "invalid_migration_manifest" }, 400);
  const pool = experiencePool();
  if (!pool) return json({ ok: false, error: "database_unavailable" }, 503);

  try {
    const result = await pool.query<{ name: string }>("SELECT name FROM public.experience_schema_migrations ORDER BY name");
    const applied = result.rows.map((row) => row.name);
    const comparison = compareMigrationLedger(expected, applied);
    if (!comparison.matches) {
      return json({ ok: false, error: "migration_mismatch", ...comparison }, 409);
    }
    return json({ ok: true, migrationCount: expected.length });
  } catch (error) {
    logExperienceReadFailure("migration_ledger_check", error);
    return json({ ok: false, error: "migration_ledger_unavailable" }, 503);
  }
}
