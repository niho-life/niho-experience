import { StoreConflictError, StoreNotFoundError, StoreValidationError } from "@niho-experience/experience-store";
import { adminJson, adminMutationAllowed, isAdminHttp, loadAdminHttpSession } from "@/lib/admin/server";
import { config } from "@/lib/config";
import { supportPayoutStatements } from "@/lib/experience/store-server";

export const dynamic = "force-dynamic";

const FIELDS = ["commandId", "payoutRef", "expectedVersion", "arrivedAtUtc", "evidenceReference"];

export async function POST(request: Request): Promise<Response> {
  if (!isAdminHttp() || !config.nihoSupportSalesEnabled) return adminJson({ error: "not_found" }, 404);
  if (!adminMutationAllowed(request)) return adminJson({ error: "forbidden" }, 403);
  const loaded = await loadAdminHttpSession();
  if (loaded.status !== "ok") return adminJson({ error: "signed_out" }, 401);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.commandId !== "string" || typeof body.payoutRef !== "string" || typeof body.expectedVersion !== "number"
    || typeof body.arrivedAtUtc !== "string" || typeof body.evidenceReference !== "string" || Object.keys(body).some((key) => !FIELDS.includes(key))) {
    return adminJson({ error: "invalid_input" }, 400);
  }
  const arrivedAt = Date.parse(body.arrivedAtUtc);
  if (!Number.isFinite(arrivedAt) || arrivedAt > Date.now()) return adminJson({ error: "invalid_input" }, 400);
  const repository = supportPayoutStatements();
  if (!repository) return adminJson({ error: "unavailable" }, 503);
  try {
    const payout = await repository.confirmPayoutArrival({ nihoUserId: loaded.actor.id }, body.commandId, {
      payoutRef: body.payoutRef, expectedVersion: body.expectedVersion, arrivedAtUtc: new Date(arrivedAt).toISOString(),
      evidenceReference: body.evidenceReference,
    });
    return adminJson({ status: payout.payoutStatus, arrivedAtUtc: payout.payoutArrivedAtUtc, version: payout.version });
  } catch (error) {
    if (error instanceof StoreValidationError) return adminJson({ error: "invalid_input" }, 400);
    if (error instanceof StoreNotFoundError) return adminJson({ error: "not_found" }, 404);
    if (error instanceof StoreConflictError) return adminJson({ error: "conflict" }, 409);
    return adminJson({ error: "unavailable" }, 503);
  }
}
