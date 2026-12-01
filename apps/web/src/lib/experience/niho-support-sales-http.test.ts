import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoreAccessDeniedError, StoreConflictError } from "@niho-experience/experience-store";

/*
 * NIHOサポート 15% を選ぶ route (#507): the staging-only gate, same origin, OWNER, 30 minutes, the configured consent version, and that the seller
 * (NIHO's name, page, reference, the platform account) is configuration and never the request. It asks for no host seller profile, no Stripe seller
 * account and no seller disclosure. The store is stubbed.
 */
const mocks = vi.hoisted(() => ({
  config: {
    nihoSupportSalesEnabled: true, hostAccountsEnabled: true, experienceHostPublicationApiEnabled: true,
    nihoSupportAgreementVersion: "niho-support-v1", nihoSupportSellerLegalName: "Synthetic NIHO Seller KK",
    nihoSupportSellerPageUrl: "https://travel-stg.example.test/legal", nihoSupportSellerRef: "niho-support-seller-synthetic",
    nihoSupportPlatformAccountId: "acct_PlatformSample1",
  },
  session: null as null | { kind: "experience"; hostAccountId: string; authenticatedAtUtc: string },
  recent: true,
  mutationAllowed: true,
  boundary: vi.fn(),
  nihoSupport: { choose: vi.fn() },
  managed: { get: vi.fn(), beginOwnerSwitch: vi.fn(), recordCheckoutOutcome: vi.fn(), finalizeSwitch: vi.fn() },
  bookings: { getBooking: vi.fn() },
  releases: { expireGuestHoldForSalesPlanSwitch: vi.fn() },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ get config() { return mocks.config; } }));
vi.mock("@/lib/host/server", () => ({
  readHostSession: async () => mocks.session,
  noStoreJson: (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "private, no-store" } }),
}));
vi.mock("@/lib/host/session", () => ({ recentlyAuthenticated: () => mocks.recent }));
const reauthReturns: string[] = [];
vi.mock("@/lib/host/niho-identity-server", () => ({ reauthenticationHref: async (_account: string, returnTo: string) => { reauthReturns.push(returnTo); return "/host/auth/niho-reauth?next=back"; } }));
vi.mock("./publication-host-boundary", () => ({ publicationHostBoundary: mocks.boundary, publicationHostMutationAllowed: () => mocks.mutationAllowed }));
vi.mock("./provider-context", () => ({
  requestedProviderId: (request: Request) => ({ ok: true, providerId: new URL(request.url).searchParams.get("providerId") }),
}));
vi.mock("./store-server", () => ({
  providerNihoSupportSales: () => mocks.nihoSupport,
  managedExperienceSalesRepository: () => mocks.managed,
  experienceStore: () => mocks.bookings,
  guestHoldReleases: () => mocks.releases,
}));

import { POST } from "@/app/(host)/host/api/products/[productId]/niho-support-sales/route";

const HOST = `hst_${"a".repeat(32)}`;
const actor = { providerId: "provider-a", actorId: HOST };
const COMMAND = "11111111-1111-4111-8111-111111111111";
const body = (over: Record<string, unknown> = {}) => ({ commandId: COMMAND, expectedStateVersion: null, agreementVersion: "niho-support-v1", accepted: true, ...over });
const context = { params: Promise.resolve({ productId: "product-1" }) };
const call = (payload: unknown = body(), query = "?providerId=provider-a") => POST(new Request(`https://travel-stg.example.test/host/api/products/product-1/niho-support-sales${query}`, {
  method: "POST", headers: { "content-type": "application/json", origin: "https://travel-stg.example.test", "sec-fetch-site": "same-origin" },
  body: JSON.stringify(payload),
}), context);
const code = async (response: Response) => ((await response.json()) as { error?: { code?: string } }).error?.code;

const state = {
  current: {
    revision: 1, plan: "NIHO_SUPPORT_15", feeBasisPoints: 1500, agreementVersion: "niho-support-v1", chargeMode: "PLATFORM", sellerParty: "NIHO",
    sellerDisplayName: "Synthetic NIHO Seller KK", sellerDisclosureUrl: "https://travel-stg.example.test/legal",
    sellerNihoAccountRef: "niho-support-seller-synthetic", stripeAccountRef: "acct_PlatformSample1",
    acceptanceMode: "INSTANT",
  },
  phase: "ACTIVE", pending: null, transitionCommandId: null, version: 1,
};

beforeEach(() => {
  mocks.config = { ...mocks.config, nihoSupportSalesEnabled: true, hostAccountsEnabled: true, experienceHostPublicationApiEnabled: true };
  mocks.session = { kind: "experience", hostAccountId: HOST, authenticatedAtUtc: new Date().toISOString() };
  mocks.recent = true;
  mocks.mutationAllowed = true;
  mocks.boundary.mockReset().mockResolvedValue({ ok: true, value: { actor, role: "OWNER", provider: null, readiness: null } });
  mocks.nihoSupport.choose.mockReset().mockResolvedValue({ state, productVersion: 5, replayed: false });
  mocks.managed.get.mockReset().mockResolvedValue(null);
  mocks.managed.beginOwnerSwitch.mockReset();
  mocks.managed.recordCheckoutOutcome.mockReset();
  mocks.managed.finalizeSwitch.mockReset();
});

describe("POST /host/api/products/{productId}/niho-support-sales", () => {
  it("is 404 while the gate is off, and calls nothing", async () => {
    mocks.config.nihoSupportSalesEnabled = false;
    const response = await call();
    expect(response.status).toBe(404);
    expect(await code(response)).toBe("NOT_FOUND");
    expect(mocks.boundary).not.toHaveBeenCalled();
    expect(mocks.nihoSupport.choose).not.toHaveBeenCalled();
    mocks.config.nihoSupportSalesEnabled = true;
    mocks.config.hostAccountsEnabled = false;
    expect((await call()).status).toBe(404);
  });

  it("refuses a cross-site post, a wrong body, and an unchecked consent", async () => {
    mocks.mutationAllowed = false;
    expect((await call()).status).toBe(403);
    mocks.mutationAllowed = true;
    for (const bad of [{ ...body(), extra: 1 }, { ...body(), seller: { legalName: "Other" } }, body({ commandId: "x" }), body({ expectedStateVersion: 0 }), body({ accepted: "yes" }), body({ acceptanceMode: "REQUEST" }), "[]"]) {
      expect((await call(bad)).status, JSON.stringify(bad)).toBe(400);
    }
    const unchecked = await call(body({ accepted: false }));
    expect([unchecked.status, await code(unchecked)]).toEqual([422, "CONSENT_REQUIRED"]);
    expect(mocks.nihoSupport.choose).not.toHaveBeenCalled();
  });

  it("asks a sign-in older than 30 minutes to sign in again, and a missing one to sign in", async () => {
    mocks.recent = false;
    const stale = await call();
    expect(stale.status).toBe(401);
    expect(await stale.json()).toEqual({ error: { code: "REAUTH_REQUIRED", href: "/host/auth/niho-reauth?next=back" } });
    // 戻り先は体験の編集の「販売プラン」（同意はまだ記録されていないので、戻ってからもう一度押す。#891）。受取口座には戻さない。
    expect(reauthReturns.at(-1)).toBe("/host/experiences/product-1?providerId=provider-a&edit=sales");
    mocks.session = null;
    expect((await call()).status).toBe(401);
    expect(mocks.boundary).not.toHaveBeenCalled();
    expect(mocks.nihoSupport.choose).not.toHaveBeenCalled();
  });

  it("is the OWNER's: the boundary's refusal is the answer, and the boundary asks for no seller", async () => {
    mocks.boundary.mockResolvedValueOnce({ ok: false, response: Response.json({ error: { code: "FORBIDDEN" } }, { status: 403 }) });
    expect((await call()).status).toBe(403);
    expect(mocks.boundary).toHaveBeenCalledWith("OWNER", { providerId: "provider-a", sales: "none" });
    expect(mocks.nihoSupport.choose).not.toHaveBeenCalled();
  });

  it("answers 409 for an outdated consent and a store conflict, 403 for a store refusal", async () => {
    expect(await code(await call(body({ agreementVersion: "niho-support-v0" })))).toBe("CONSENT_OUTDATED");
    mocks.nihoSupport.choose.mockRejectedValueOnce(new StoreConflictError("Sales plan version mismatch."));
    const conflict = await call();
    expect([conflict.status, await code(conflict)]).toEqual([409, "VERSION_CONFLICT"]);
    mocks.nihoSupport.choose.mockRejectedValueOnce(new StoreAccessDeniedError());
    expect((await call()).status).toBe(403);
  });

  it("chooses with the seller and the platform account from configuration, never the request, and answers the same for a repeated command", async () => {
    const response = await call();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ salesPlan: { current: { plan: "NIHO_SUPPORT_15", chargeMode: "PLATFORM", sellerParty: "NIHO" }, version: 1 }, productVersion: 5, replayed: false });
    expect(mocks.nihoSupport.choose).toHaveBeenCalledWith(actor, "product-1", {
      commandId: COMMAND, expectedStateVersion: null, agreementVersion: "niho-support-v1", accepted: true, acceptanceMode: "INSTANT", allowLegacyDirectCutover: true,
      seller: { legalName: "Synthetic NIHO Seller KK", disclosureUrl: "https://travel-stg.example.test/legal", sellerRef: "niho-support-seller-synthetic", platformAccountId: "acct_PlatformSample1" },
    });
    mocks.nihoSupport.choose.mockResolvedValueOnce({ state, productVersion: 5, replayed: true });
    const again = await call();
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ replayed: true, productVersion: 5 });
  });

  it("switches an old plan through the fenced reconciliation with the configured NIHO seller and stopped-booking requirement", async () => {
    const old = { ...state, current: { ...state.current, plan: "MANAGED_20", feeBasisPoints: 2000, agreementVersion: "managed-v1", acceptanceMode: "APPROVAL" as const } };
    const pending = { ...state.current, revision: 2, acceptanceMode: "APPROVAL" as const };
    mocks.managed.get.mockResolvedValue(old);
    mocks.managed.beginOwnerSwitch.mockResolvedValue({ state: { ...old, phase: "RECONCILING", pending, transitionCommandId: COMMAND, version: 2 }, openCheckouts: [] });
    mocks.managed.finalizeSwitch.mockResolvedValue({ ...state, current: pending, version: 3 });
    const response = await call(body({ expectedStateVersion: 1 }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ switched: true, salesPlan: { current: { plan: "NIHO_SUPPORT_15" } } });
    expect(mocks.managed.beginOwnerSwitch).toHaveBeenCalledWith(actor, "product-1", expect.objectContaining({
      plan: "NIHO_SUPPORT_15", acceptanceMode: "APPROVAL", requireBookingsStopped: true,
      nihoSupportSeller: {
        legalSellerName: "Synthetic NIHO Seller KK", commercialTransactionsUrl: "https://travel-stg.example.test/legal",
        sellerNihoAccountRef: "niho-support-seller-synthetic", platformAccountId: "acct_PlatformSample1",
      },
    }));
    expect(mocks.nihoSupport.choose).not.toHaveBeenCalled();
  });

  it("changes only the mode through reconciliation and binds a pending replay to its saved mode", async () => {
    mocks.managed.get.mockResolvedValue(state);
    const pending = { ...state.current, revision: 2, acceptanceMode: "APPROVAL" as const };
    mocks.managed.beginOwnerSwitch.mockResolvedValue({ state: { ...state, phase: "RECONCILING", pending, transitionCommandId: COMMAND, version: 2 }, openCheckouts: [] });
    mocks.managed.finalizeSwitch.mockResolvedValue({ ...state, current: pending, version: 3 });
    expect((await call(body({ expectedStateVersion: 1, acceptanceMode: "APPROVAL" }))).status).toBe(200);
    expect(mocks.managed.beginOwnerSwitch).toHaveBeenCalledWith(actor, "product-1", expect.objectContaining({
      plan: "NIHO_SUPPORT_15", acceptanceMode: "APPROVAL", allowSamePlanRevision: true,
    }));
    expect(mocks.nihoSupport.choose).not.toHaveBeenCalled();

    mocks.managed.get.mockResolvedValue({ ...state, phase: "RECONCILING", pending, transitionCommandId: COMMAND, version: 2 });
    expect((await call(body({ expectedStateVersion: 2, acceptanceMode: "INSTANT" }))).status).toBe(409);
    expect((await call(body({ expectedStateVersion: 2 }))).status).toBe(200);
    expect(mocks.managed.beginOwnerSwitch).toHaveBeenLastCalledWith(actor, "product-1", expect.objectContaining({ acceptanceMode: "APPROVAL" }));
  });
});
