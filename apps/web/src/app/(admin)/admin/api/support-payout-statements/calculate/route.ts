import { StoreConflictError, StoreNotFoundError, StoreValidationError } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { adminJson, adminMutationAllowed, isAdminHttp, loadAdminHttpSession } from "@/lib/admin/server";
import { supportPayoutStatements } from "@/lib/experience/store-server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isAdminHttp() || !config.nihoSupportSalesEnabled) return adminJson({ error: "not_found" }, 404);
  if (!adminMutationAllowed(request)) return adminJson({ error: "forbidden" }, 403);
  const loaded = await loadAdminHttpSession();
  if (loaded.status !== "ok") return adminJson({ error: "signed_out" }, 401);
  const body = await request.json().catch(() => null) as { providerId?: unknown; payoutMonth?: unknown } | null;
  if (!body || typeof body.providerId !== "string" || typeof body.payoutMonth !== "string" || Object.keys(body).some((key) => key !== "providerId" && key !== "payoutMonth")) return adminJson({ error: "invalid_input" }, 400);
  const repository = supportPayoutStatements();
  if (!repository) return adminJson({ error: "unavailable" }, 503);
  try {
    const statement = await repository.calculate(body.providerId, body.payoutMonth, new Date());
    return adminJson({ statement: { providerId: statement.providerId, payoutMonth: statement.payoutMonth, status: statement.status, version: statement.version } });
  } catch (error) {
    if (error instanceof StoreValidationError) return adminJson({ error: "invalid_input" }, 400);
    if (error instanceof StoreNotFoundError) return adminJson({ error: "not_found" }, 404);
    if (error instanceof StoreConflictError) return adminJson({ error: "conflict" }, 409);
    return adminJson({ error: "unavailable" }, 503);
  }
}
