import { StoreAccessDeniedError, StoreNotFoundError, StoreValidationError } from "@niho-experience/experience-store";
import { publicationHostBoundary, publicationHostMutationAllowed } from "@/lib/experience/publication-host-boundary";
import { requestedProviderId } from "@/lib/experience/provider-context";
import { productGuestChangeSettings } from "@/lib/experience/store-server";
import { noStoreJson } from "@/lib/host/server";
import { readBoundedJson } from "@/lib/read-bounded-json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ productId: string }> };
const failure = (code: string, status: number) => noStoreJson({ error: { code } }, status);

async function settingsRequest(request: Request, context: Context, update: boolean): Promise<Response> {
  if (update && !publicationHostMutationAllowed(request)) return failure("FORBIDDEN", 403);
  const requested = requestedProviderId(request, { code: "INVALID_INPUT", status: 400 });
  if (!requested.ok) return requested.response;
  const boundary = await publicationHostBoundary("OWNER", { providerId: requested.providerId, sales: "none" });
  if (!boundary.ok) return boundary.response;
  const settings = productGuestChangeSettings();
  if (!settings) return failure("UNAVAILABLE", 503);

  const { productId } = await context.params;
  const { actor } = boundary.value;
  try {
    if (!update) return noStoreJson({ allowed: await settings.getGuestChangeAllowed(actor, productId) });
    if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
      return failure("INVALID_INPUT", 400);
    }
    const body = await readBoundedJson(request, 1024).catch(() => null);
    if (typeof body !== "object" || body === null || Object.keys(body).length !== 1
        || !("allowed" in body) || typeof body.allowed !== "boolean") return failure("INVALID_INPUT", 400);
    await settings.setGuestChangeAllowed(actor, productId, body.allowed);
    return noStoreJson({ allowed: body.allowed });
  } catch (error) {
    if (error instanceof StoreAccessDeniedError) return failure("FORBIDDEN", 403);
    if (error instanceof StoreNotFoundError) return failure("NOT_FOUND", 404);
    if (error instanceof StoreValidationError) return failure("INVALID_INPUT", 400);
    console.error("Experience product guest change settings failed", { error: error instanceof Error ? error.name : typeof error });
    return failure("UNAVAILABLE", 503);
  }
}

export const GET = (request: Request, context: Context) => settingsRequest(request, context, false);
export const PUT = (request: Request, context: Context) => settingsRequest(request, context, true);
