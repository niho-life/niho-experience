import "server-only";
import { HOST_ACCOUNT_LIMITS, StoreAccessDeniedError, StoreConflictError, StoreNotFoundError, StoreValidationError } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { reauthenticationHref } from "@/lib/host/niho-identity-server";
import { HOST_EMAIL_SIGN_IN_PATH, hostExperienceSalesEditPath, withQuery } from "@/lib/host/routes";
import { noStoreJson, readHostSession } from "@/lib/host/server";
import { recentlyAuthenticated } from "@/lib/host/session";
import { readBoundedJson } from "@/lib/read-bounded-json";
import { agentSalesPlanDto } from "./agent-sales-http";
import { publicationHostBoundary, publicationHostMutationAllowed } from "./publication-host-boundary";
import { requestedProviderId } from "./provider-context";
import { completeSalesPlanSwitch } from "./sales-plan-switch";
import { experienceStore, guestHoldReleases, managedExperienceSalesRepository, providerNihoSupportSales } from "./store-server";

/*
 * NIHOサポート 15% を選ぶ (#507, docs/experience-sales-plans.md): the OWNER of any host chooses it for a product. 404 until
 * EXPERIENCE_NIHO_SUPPORT_SALES_ENABLED. Same-origin only, the OWNER only, from a sign-in within the last 30 minutes (an older one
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
  const requiredKeys = ["commandId", "expectedStateVersion", "agreementVersion", "accepted"];
  if (!requiredKeys.every((key) => Object.hasOwn(body, key))
    || Object.keys(body).some((key) => ![...requiredKeys, "acceptanceMode"].includes(key))
    || typeof body.commandId !== "string" || !UUID_V4.test(body.commandId)
    || (body.expectedStateVersion !== null && (!Number.isSafeInteger(body.expectedStateVersion) || Number(body.expectedStateVersion) < 1))
    || typeof body.agreementVersion !== "string" || body.agreementVersion.length < 1 || body.agreementVersion.length > 160
    || typeof body.accepted !== "boolean"
    || (body.acceptanceMode !== undefined && body.acceptanceMode !== "INSTANT" && body.acceptanceMode !== "APPROVAL")) return error("INVALID_INPUT", 400);
  if (body.accepted !== true) return error("CONSENT_REQUIRED", 422);

  let session: Awaited<ReturnType<typeof readHostSession>>;
  try { session = await readHostSession(); } catch { return error("UNAVAILABLE", 503); }
  if (!session || session.kind !== "experience") return error("SESSION_ENDED", 401);
  if (!recentlyAuthenticated(session, Date.now(), HOST_ACCOUNT_LIMITS.recentAuthenticationMinutes)) {
    const returnTo = hostExperienceSalesEditPath(requested.providerId, productId);
    const fallback = withQuery(HOST_EMAIL_SIGN_IN_PATH, { reauth: "1", next: returnTo });
    const href = await reauthenticationHref(session.hostAccountId, returnTo).catch(() => fallback);
    return noStoreJson({ error: { code: "REAUTH_REQUIRED", href } }, 401);
  }

  const boundary = await publicationHostBoundary("OWNER", { providerId: requested.providerId, sales: "none" });
  if (!boundary.ok) return boundary.response;
  const { actor } = boundary.value;
  const managed = managedExperienceSalesRepository();
  const nihoSupport = providerNihoSupportSales();
  const bookings = experienceStore();
  const releases = guestHoldReleases();
  if (!nihoSupport || !managed || !bookings || !releases) return error("UNAVAILABLE", 503);
  try {
    const state = await managed.get(actor.providerId, productId);
    const resuming = state?.transitionCommandId === body.commandId
      && state.pending?.plan === "NIHO_SUPPORT_15" && state.pending.agreementVersion === body.agreementVersion;
    if (resuming && body.acceptanceMode !== undefined && body.acceptanceMode !== state.pending!.acceptanceMode) {
      return error("VERSION_CONFLICT", 409);
    }
    const acceptanceMode = (body.acceptanceMode as "INSTANT" | "APPROVAL" | undefined)
      ?? (resuming ? state!.pending!.acceptanceMode : state?.current.acceptanceMode)
      ?? "INSTANT";
    if (!resuming && body.agreementVersion !== config.nihoSupportAgreementVersion) return error("CONSENT_OUTDATED", 409);
    const currentSupportTerms = state !== null && state.current.plan === "NIHO_SUPPORT_15"
      && state.current.agreementVersion === body.agreementVersion
      && state.current.sellerDisplayName === config.nihoSupportSellerLegalName
      && state.current.sellerDisclosureUrl === config.nihoSupportSellerPageUrl
      && state.current.sellerNihoAccountRef === config.nihoSupportSellerRef
      && state.current.stripeAccountRef === config.nihoSupportPlatformAccountId
      && state.current.acceptanceMode === acceptanceMode;
    if (resuming || (state !== null && !currentSupportTerms)) {
      if (body.expectedStateVersion === null) return error("VERSION_CONFLICT", 409);
      const seller = resuming ? {
        legalSellerName: state!.pending!.sellerDisplayName,
        commercialTransactionsUrl: state!.pending!.sellerDisclosureUrl,
        sellerNihoAccountRef: state!.pending!.sellerNihoAccountRef,
        platformAccountId: state!.pending!.stripeAccountRef,
      } : {
        legalSellerName: config.nihoSupportSellerLegalName,
        commercialTransactionsUrl: config.nihoSupportSellerPageUrl,
        sellerNihoAccountRef: config.nihoSupportSellerRef,
        platformAccountId: config.nihoSupportPlatformAccountId,
      };
      const transition = await managed.beginOwnerSwitch(actor, productId, {
        commandId: body.commandId, expectedVersion: body.expectedStateVersion as number, plan: "NIHO_SUPPORT_15",
        agreementVersion: body.agreementVersion, agreementConfirmedAtUtc: new Date().toISOString(),
        nihoSupportSeller: seller, acceptanceMode, requireBookingsStopped: true, allowSamePlanRevision: true,
      });
      const completed = await completeSalesPlanSwitch({ repository: managed, bookings, releases }, actor, productId, body.commandId, transition);
      return noStoreJson({ salesPlan: agentSalesPlanDto(completed.state), switched: completed.switched, replayed: false });
    }
    const chosen = await nihoSupport.choose(actor, productId, {
      commandId: body.commandId, expectedStateVersion: body.expectedStateVersion as number | null,
      agreementVersion: body.agreementVersion, accepted: true, acceptanceMode, allowLegacyDirectCutover: true,
      seller: {
        legalName: config.nihoSupportSellerLegalName, disclosureUrl: config.nihoSupportSellerPageUrl,
        sellerRef: config.nihoSupportSellerRef, platformAccountId: config.nihoSupportPlatformAccountId,
      },
    });
    return noStoreJson({ salesPlan: agentSalesPlanDto(chosen.state), productVersion: chosen.productVersion, replayed: chosen.replayed });
  } catch (caught) {
    if (caught instanceof StoreAccessDeniedError) return error("FORBIDDEN", 403);
    if (caught instanceof StoreNotFoundError) return error("NOT_FOUND", 404);
    if (caught instanceof StoreConflictError) return error(["BOOKINGS_MUST_BE_STOPPED", "LEGACY_BOOKING_HOLD", "APPROVAL_REQUESTS_PENDING"].includes(caught.message) ? caught.message : "VERSION_CONFLICT", 409);
    if (caught instanceof StoreValidationError) return error("INVALID_INPUT", 422);
    console.error("Experience NIHO support choice failed", { error: caught instanceof Error ? caught.name : typeof caught });
    return error("UNAVAILABLE", 503);
  }
}
