import "server-only";
import { HOST_ACCOUNT_LIMITS, StoreAccessDeniedError, StoreConflictError, StoreNotFoundError, StoreValidationError } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { reauthenticationHref } from "@/lib/host/niho-identity-server";
import { HOST_EMAIL_SIGN_IN_PATH, hostPayoutSettingsPath, withQuery } from "@/lib/host/routes";
import { noStoreJson, readHostSession } from "@/lib/host/server";
import { recentlyAuthenticated } from "@/lib/host/session";
import { readBoundedJson } from "@/lib/read-bounded-json";
import { agentSalesPlanDto } from "./agent-sales-http";
import { publicationHostBoundary, publicationHostMutationAllowed } from "./publication-host-boundary";
import { requestedProviderId } from "./provider-context";
import { providerNihoSupportSales } from "./store-server";

/*
 * NIHOサポート 15% を選ぶ (#507, docs/experience-sales-plans.md): the OWNER of any host chooses it for a product. 404 until
 * EXPERIENCE_NIHO_SUPPORT_SALES_ENABLED (staging only). Same-origin only, the OWNER only, from a sign-in within the last 30 minutes (an older one
 * answers 401 REAUTH_REQUIRED with the page to sign in again), and only with the consent version that is configured. The host needs no Stripe account
 * and no seller profile. Everything that names the seller (NIHO's legal name, its page, its reference, the platform account) is configuration and
 * never the request.
 */

const BODY_LIMIT = 4 * 1024;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PRODUCT_ID = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,255}$/;
const INVALID_INPUT = { code: "INVALID_INPUT", status: 400 } as const;
const error = (code: string, status: number) => noStoreJson({ error: { code } }, status);

type Context = { params: Promise<{ productId: string }> };

export const nihoSupportSalesEnabled = () => config.nihoSupportSalesEnabled && config.hostAccountsEnabled && config.experienceHostPublicationApiEnabled;

export async function nihoSupportSalesRequest(request: Request, context: Context): Promise<Response> {
  if (!nihoSupportSalesEnabled()) return error("NOT_FOUND", 404);
  if (!publicationHostMutationAllowed(request) || request.method === "GET") return error("FORBIDDEN", 403);
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") return error("INVALID_INPUT", 400);
  const requested = requestedProviderId(request, INVALID_INPUT); if (!requested.ok) return requested.response;
  const { productId } = await context.params;
  if (!PRODUCT_ID.test(productId)) return error("NOT_FOUND", 404);

  let body: Record<string, unknown>;
  try {
    const value = await readBoundedJson(request, BODY_LIMIT, { fatalUtf8: true });
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("shape");
    body = value as Record<string, unknown>;
  } catch { return error("INVALID_INPUT", 400); }
  const keys = ["commandId", "expectedStateVersion", "agreementVersion", "accepted"];
  if (Object.keys(body).length !== keys.length || !keys.every((key) => Object.hasOwn(body, key))
    || typeof body.commandId !== "string" || !UUID_V4.test(body.commandId)
    || (body.expectedStateVersion !== null && (!Number.isSafeInteger(body.expectedStateVersion) || Number(body.expectedStateVersion) < 1))
    || typeof body.agreementVersion !== "string" || body.agreementVersion.length < 1 || body.agreementVersion.length > 160
    || typeof body.accepted !== "boolean") return error("INVALID_INPUT", 400);
  if (body.accepted !== true) return error("CONSENT_REQUIRED", 422);

  let session: Awaited<ReturnType<typeof readHostSession>>;
  try { session = await readHostSession(); } catch { return error("UNAVAILABLE", 503); }
  if (!session || session.kind !== "experience") return error("SESSION_ENDED", 401);
  if (!recentlyAuthenticated(session, Date.now(), HOST_ACCOUNT_LIMITS.recentAuthenticationMinutes)) {
    const returnTo = hostPayoutSettingsPath(requested.providerId);
    const fallback = withQuery(HOST_EMAIL_SIGN_IN_PATH, { reauth: "1", next: returnTo });
    const href = await reauthenticationHref(session.hostAccountId, returnTo).catch(() => fallback);
    return noStoreJson({ error: { code: "REAUTH_REQUIRED", href } }, 401);
  }

  const boundary = await publicationHostBoundary("OWNER", { providerId: requested.providerId, sales: "none" });
  if (!boundary.ok) return boundary.response;
  const { actor } = boundary.value;
  if (body.agreementVersion !== config.nihoSupportAgreementVersion) return error("CONSENT_OUTDATED", 409);

  const nihoSupport = providerNihoSupportSales();
  if (!nihoSupport) return error("UNAVAILABLE", 503);
  try {
    const chosen = await nihoSupport.choose(actor, productId, {
      commandId: body.commandId, expectedStateVersion: body.expectedStateVersion as number | null,
      agreementVersion: body.agreementVersion, accepted: true,
      seller: {
        legalName: config.nihoSupportSellerLegalName, disclosureUrl: config.nihoSupportSellerPageUrl,
        sellerRef: config.nihoSupportSellerRef, platformAccountId: config.nihoSupportPlatformAccountId,
      },
    });
    return noStoreJson({ salesPlan: agentSalesPlanDto(chosen.state), productVersion: chosen.productVersion, replayed: chosen.replayed });
  } catch (caught) {
    if (caught instanceof StoreAccessDeniedError) return error("FORBIDDEN", 403);
    if (caught instanceof StoreNotFoundError) return error("NOT_FOUND", 404);
    if (caught instanceof StoreConflictError) return error("VERSION_CONFLICT", 409);
    if (caught instanceof StoreValidationError) return error("INVALID_INPUT", 422);
    console.error("Experience NIHO support choice failed", { error: caught instanceof Error ? caught.name : typeof caught });
    return error("UNAVAILABLE", 503);
  }
}
