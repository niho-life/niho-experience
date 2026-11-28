import { StoreAccessDeniedError, StoreConflictError, StoreNotFoundError, StoreValidationError, type SalesPlanState } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { noStoreJson } from "@/lib/host/server";
import { readBoundedJson } from "@/lib/read-bounded-json";
import {
  experiencePublicationRepository,
  experienceStore,
  guestHoldReleases,
  managedExperienceSalesRepository,
  providerSellerDisclosureRepository,
} from "@/lib/experience/store-server";
import { publicationHostBoundary, publicationHostMutationAllowed } from "@/lib/experience/publication-host-boundary";
import { requestedProviderId } from "@/lib/experience/provider-context";
import { completeSalesPlanSwitch } from "@/lib/experience/sales-plan-switch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ productId: string }> };
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VERSION = /^[\x21-\x7e]{1,160}$/;
const BODY_LIMIT = 8 * 1024;
const INVALID_INPUT = { code: "INVALID_INPUT", status: 400 } as const;

function salesPlanDto(state: SalesPlanState | null) {
  if (!state) return null;
  const revision = (value: SalesPlanState["current"]) => ({ revision: value.revision, plan: value.plan,
    feeBasisPoints: value.feeBasisPoints, agreementVersion: value.agreementVersion });
  return {
    current: revision(state.current), phase: state.phase, pending: state.pending ? revision(state.pending) : null,
    transitionCommandId: state.transitionCommandId, version: state.version,
  };
}

function failure(error: unknown): Response {
  if (error instanceof StoreAccessDeniedError) return noStoreJson({ error: { code: "FORBIDDEN" } }, 403);
  if (error instanceof StoreNotFoundError) return noStoreJson({ error: { code: "NOT_FOUND" } }, 404);
  if (error instanceof StoreConflictError) return noStoreJson({ error: { code: "VERSION_CONFLICT" } }, 409);
  if (error instanceof StoreValidationError) return noStoreJson({ error: { code: "INVALID_INPUT" } }, 422);
  console.error("Experience sales-plan switch failed", { error: error instanceof Error ? error.name : typeof error });
  return noStoreJson({ error: { code: "UNAVAILABLE" } }, 503);
}

export async function GET(request: Request, context: Context): Promise<Response> {
  const requested = requestedProviderId(request, INVALID_INPUT); if (!requested.ok) return requested.response;
  // Reading the plan is the provider's own: membership only.
  const boundary = await publicationHostBoundary("OWNER", { providerId: requested.providerId, sales: "none" }); if (!boundary.ok) return boundary.response;
  const repository = managedExperienceSalesRepository(); if (!repository) return noStoreJson({ error: { code: "UNAVAILABLE" } }, 503);
  try {
    const { productId } = await context.params;
    return noStoreJson({ salesPlan: salesPlanDto(await repository.get(boundary.value.actor.providerId, productId)) });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request, context: Context): Promise<Response> {
  if (!publicationHostMutationAllowed(request)) return noStoreJson({ error: { code: "FORBIDDEN" } }, 403);
  // #741's staging two-plan mode uses the reauthenticated independent/NIHO-support routes only. The legacy 15% selector and its old resume
  // endpoint stay intact when the flag is off, but cannot create or revive an old-plan cutover while it is on.
  if (config.nihoSupportSalesEnabled) return noStoreJson({ error: { code: "PLAN_NOT_AVAILABLE" } }, 409);
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") return noStoreJson({ error: { code: "INVALID_INPUT" } }, 400);
  const requested = requestedProviderId(request, INVALID_INPUT); if (!requested.ok) return requested.response;
  // Switching the plan is a sale: seller and a fresh 受取口座 readiness.
  const boundary = await publicationHostBoundary("OWNER", { providerId: requested.providerId }); if (!boundary.ok) return boundary.response;
  if (!boundary.value.readiness.accountUsable || !boundary.value.readiness.connectReady
    || !boundary.value.readiness.paymentReuseConsentAccepted
    || boundary.value.readiness.stripeConnectAccountRef !== boundary.value.provider.stripeConnectAccountRef) {
    return noStoreJson({ error: { code: "CONNECT_NOT_READY" } }, 409);
  }
  let body: Record<string, unknown>;
  try {
    const value = await readBoundedJson(request, BODY_LIMIT);
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("shape");
    body = value as Record<string, unknown>;
  } catch { return noStoreJson({ error: { code: "INVALID_INPUT" } }, 400); }
  if (Object.keys(body).some((key) => !["commandId", "expectedVersion", "plan", "agreementVersion"].includes(key))
    || typeof body.commandId !== "string" || !UUID_V4.test(body.commandId)
    || !Number.isSafeInteger(body.expectedVersion) || (body.plan !== "SUPPORTED_15" && body.plan !== "INDEPENDENT_10")
    || typeof body.agreementVersion !== "string" || !VERSION.test(body.agreementVersion)) {
    return noStoreJson({ error: { code: "INVALID_INPUT" } }, 400);
  }
  const repository = managedExperienceSalesRepository();
  const publications = experiencePublicationRepository();
  const disclosures = providerSellerDisclosureRepository();
  const bookings = experienceStore();
  const releases = guestHoldReleases();
  if (!repository || !publications || !disclosures || !bookings || !releases) return noStoreJson({ error: { code: "UNAVAILABLE" } }, 503);
  try {
    const { productId } = await context.params;
    const state = await repository.get(boundary.value.actor.providerId, productId);
    const resuming = state?.transitionCommandId === body.commandId
      && state.pending?.plan === body.plan && state.pending.agreementVersion === body.agreementVersion;
    if (!resuming) {
      // A host whose seller is its own Stripe account (3c) sells with 独立 10% only, chosen on the independent-sales route: no Direct 15%, and no
      // switch of an agent-sales product on this route's consent version. A switch that has begun can still be resumed.
      if (await repository.hasOwnStripeSeller(boundary.value.actor.providerId)) return noStoreJson({ error: { code: "PLAN_NOT_AVAILABLE" } }, 409);
      if (process.env.EXPERIENCE_MANAGED_SALES_ENABLED !== "true") return noStoreJson({ error: { code: "NOT_FOUND" } }, 404);
      if (body.agreementVersion !== process.env.EXPERIENCE_OWNER_SALES_PLAN_AGREEMENT_VERSION) {
        return noStoreJson({ error: { code: "CONSENT_OUTDATED" } }, 409);
      }
    }
    const product = await publications.getProduct(boundary.value.actor, productId);
    const disclosure = (await disclosures.getForOwner(boundary.value.actor)).disclosure;
    if (!disclosure || disclosure.method !== "NATIVE" || disclosure.sellerDisplayName !== boundary.value.provider.sellerDisplayName) throw new StoreConflictError("Seller disclosure is not current.");
    const sellerDisclosureUrl = `${config.siteUrl}/experiences/${encodeURIComponent(product.slug)}/seller`;
    const transition = await repository.beginOwnerSwitch(boundary.value.actor, productId, {
      commandId: body.commandId, expectedVersion: body.expectedVersion as number, plan: body.plan,
      agreementVersion: body.agreementVersion, agreementConfirmedAtUtc: new Date().toISOString(),
      sellerDisclosureUrl, stripeReady: true,
    });
    const completed = await completeSalesPlanSwitch({ repository, bookings, releases }, boundary.value.actor, productId, body.commandId, transition);
    return noStoreJson({ salesPlan: salesPlanDto(completed.state), switched: completed.switched });
  } catch (error) { return failure(error); }
}
