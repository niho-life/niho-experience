import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  config: { articleAuthorityApiEnabled: true, articleAuthorityAudience: "https://authority.example.test", articleAuthorityServiceAccountEmails: ["niho@example.test"] },
  verify: vi.fn(),
  providerNameForOwner: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("google-auth-library", () => ({ GoogleAuth: class {} }));
vi.mock("@/lib/config", () => ({ config: state.config }));
vi.mock("@/lib/google-service-identity", () => ({ verifyGoogleServiceIdentity: state.verify }));
vi.mock("@/lib/experience/store-server", () => ({ articleAuthorityRepository: () => ({ providerNameForOwner: state.providerNameForOwner }) }));

import { POST } from "./route";

const call = (body: unknown, options: { type?: string; query?: string } = {}) => POST(new Request(`https://experience.example.test/internal/article-authority/v1/provider-owner${options.query ?? ""}`, {
  method: "POST",
  headers: { "content-type": options.type ?? "application/json", authorization: "Bearer synthetic" },
  body: JSON.stringify(body),
}));

// NIHO's `checkOwner` (niho-app) sends `{ providerId, ownerNihoUserId }`; #771 had renamed the field here and made every call a 400 (#868).
describe("the provider-owner check NIHO calls for 記事連携", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.verify.mockResolvedValue({ ok: true });
    state.providerNameForOwner.mockResolvedValue("Synthetic Seller");
  });

  it("takes the contract's ownerNihoUserId", async () => {
    const response = await call({ providerId: "provider-a", ownerNihoUserId: "niho-owner" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: 1, providerName: "Synthetic Seller" });
    expect(state.providerNameForOwner).toHaveBeenCalledWith("provider-a", "niho-owner");
  });

  it("takes the renamed ownerHostAccountId too", async () => {
    const response = await call({ providerId: "provider-a", ownerHostAccountId: `hst_${"a".repeat(32)}` });
    expect(response.status).toBe(200);
    expect(state.providerNameForOwner).toHaveBeenCalledWith("provider-a", `hst_${"a".repeat(32)}`);
  });

  it("answers 404 for a host that is not this provider's owner, as NIHO reads it (not_owner)", async () => {
    state.providerNameForOwner.mockResolvedValue(null);
    const response = await call({ providerId: "provider-a", ownerNihoUserId: "someone-else" });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });

  it("still refuses a body that is not exactly one owner field and the provider", async () => {
    for (const body of [
      { providerId: "provider-a" },
      { ownerNihoUserId: "niho-owner" },
      { providerId: "provider-a", ownerNihoUserId: "niho-owner", ownerHostAccountId: "niho-owner" },
      { providerId: "provider-a", ownerNihoUserId: "niho-owner", extra: 1 },
      { providerId: "provider-a", ownerNihoUserId: 7 },
      { providerId: "provider/a", ownerNihoUserId: "niho-owner" },
      { providerId: "provider-a", ownerNihoUserId: "" },
    ]) {
      const response = await call(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    expect((await call({ providerId: "provider-a", ownerNihoUserId: "niho-owner" }, { type: "text/plain" })).status).toBe(400);
    expect((await call({ providerId: "provider-a", ownerNihoUserId: "niho-owner" }, { query: "?x=1" })).status).toBe(400);
    expect(state.providerNameForOwner).not.toHaveBeenCalled();
  });

  it("is closed without NIHO's service identity", async () => {
    state.verify.mockResolvedValue({ ok: false, kind: "invalid" });
    expect((await call({ providerId: "provider-a", ownerNihoUserId: "niho-owner" })).status).toBe(401);
    state.config.articleAuthorityApiEnabled = false;
    expect((await call({ providerId: "provider-a", ownerNihoUserId: "niho-owner" })).status).toBe(404);
    state.config.articleAuthorityApiEnabled = true;
  });
});
