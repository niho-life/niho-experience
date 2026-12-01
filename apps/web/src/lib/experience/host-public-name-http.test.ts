import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderPublicNameError, StoreAccessDeniedError, StoreConflictError, StoreValidationError } from "@niho-experience/experience-store";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  boundary: vi.fn(),
  mutationAllowed: vi.fn(),
  repository: { get: vi.fn(), save: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/host/server", () => ({
  noStoreJson: (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "private, no-store" } }),
  readHostSession: mocks.session,
}));
vi.mock("@/lib/host/session", () => ({ accessTokenUsable: () => true }));
vi.mock("./publication-host-boundary", () => ({ publicationHostBoundary: mocks.boundary, publicationHostMutationAllowed: mocks.mutationAllowed }));
vi.mock("./store-server", () => ({ providerPublicNameRepository: () => mocks.repository }));

import { getHostPublicName, putHostPublicName } from "./host-public-name-http";

const hostAccountId = `hst_${"ab".repeat(16)}`;
const actor = { providerId: "provider-public-name", actorId: hostAccountId };
const session = { kind: "experience", hostAccountId };
const consentVersion = "provider-public-profile-v1";
const current = { publicDisplayName: "鎌倉の茶房", publicDisplayNameEn: "Kamakura Tea House", providerKind: "PERSON", version: 2 };

function request(method: string, body?: unknown, url = "https://experience.example.test/host/api/public-name?providerId=provider-public-name") {
  return new Request(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json", origin: "https://experience.example.test", "sec-fetch-site": "same-origin" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("host public name HTTP boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue(session);
    mocks.boundary.mockResolvedValue({ ok: true, value: { actor, role: "OWNER" } });
    mocks.mutationAllowed.mockReturnValue(true);
    mocks.repository.get.mockResolvedValue(current);
    mocks.repository.save.mockResolvedValue({ ...current, version: 3 });
  });

  it("reads the owner public profile with private no-store headers and no internal identity", async () => {
    const response = await getHostPublicName(request("GET"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();
    expect(body).toEqual({ publicName: current, consentVersion });
    expect(JSON.stringify(body)).not.toContain(hostAccountId);
    expect(mocks.repository.get).toHaveBeenCalledWith({ providerId: actor.providerId, hostAccountId });
    expect(mocks.boundary).toHaveBeenCalledWith("OWNER", { providerId: actor.providerId, sales: "none" });
  });

  it("accepts only a same-origin owner confirmation and one exact CAS command", async () => {
    const response = await putHostPublicName(request("PUT", {
      publicDisplayName: "新しい掲載名", publicDisplayNameEn: null, expectedVersion: 2, consentVersion, consentConfirmed: true,
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ publicName: { ...current, version: 3 }, consentVersion });
    expect(mocks.repository.save).toHaveBeenCalledWith({ providerId: actor.providerId, hostAccountId }, {
      publicDisplayName: "新しい掲載名", publicDisplayNameEn: null, expectedVersion: 2, consentVersion,
    });
    for (const body of [
      { publicDisplayName: "x", publicDisplayNameEn: null, expectedVersion: 2, consentVersion, consentConfirmed: false },
      { publicDisplayName: "x", publicDisplayNameEn: null, expectedVersion: 0, consentVersion, consentConfirmed: true },
      { publicDisplayName: "x", publicDisplayNameEn: null, expectedVersion: 2, consentVersion: "old", consentConfirmed: true },
      { publicDisplayName: "x", publicDisplayNameEn: null, expectedVersion: 2, consentVersion, consentConfirmed: true, hostAccountId },
    ]) expect((await putHostPublicName(request("PUT", body))).status).toBe(400);
    expect(mocks.repository.save).toHaveBeenCalledTimes(1);
  });

  it("lets an owner set their first name and kind when no profile has been registered", async () => {
    mocks.repository.get.mockResolvedValueOnce({ publicDisplayName: null, publicDisplayNameEn: null, providerKind: null, version: 0 });
    expect(await (await getHostPublicName(request("GET"))).json()).toEqual({
      publicName: { publicDisplayName: null, publicDisplayNameEn: null, providerKind: null, version: 0 }, consentVersion,
    });
    const command = { publicDisplayName: "合成の工房", publicDisplayNameEn: null, providerKind: "BUSINESS", expectedVersion: 0, consentVersion };
    const response = await putHostPublicName(request("PUT", { ...command, consentConfirmed: true }));
    expect(response.status).toBe(200);
    expect(mocks.repository.save).toHaveBeenCalledWith({ providerId: actor.providerId, hostAccountId }, command);
    expect((await putHostPublicName(request("PUT", { ...command, providerKind: "COMPANY", consentConfirmed: true }))).status).toBe(400);
    expect((await putHostPublicName(request("PUT", { ...command, providerKind: null, consentConfirmed: true }))).status).toBe(400);
    expect(mocks.repository.save).toHaveBeenCalledTimes(1);
  });

  it("does not allow the old NIHO session to write the Experience public profile", async () => {
    mocks.session.mockResolvedValueOnce({ kind: "niho", nihoUserId: "niho-user" });
    const response = await putHostPublicName(request("PUT", { publicDisplayName: "New", publicDisplayNameEn: null, expectedVersion: 2, consentVersion, consentConfirmed: true }));
    expect(response.status).toBe(403);
    expect(mocks.boundary).not.toHaveBeenCalled();
    expect(mocks.repository.save).not.toHaveBeenCalled();
  });

  it("maps membership, conflict and validation errors", async () => {
    for (const [caught, status, code] of [
      [new StoreAccessDeniedError(), 403, "FORBIDDEN"],
      [new StoreConflictError("changed"), 409, "VERSION_CONFLICT"],
      [new StoreValidationError("bad"), 422, "INVALID_INPUT"],
    ] as const) {
      mocks.repository.save.mockRejectedValueOnce(caught);
      const response = await putHostPublicName(request("PUT", { publicDisplayName: "New", publicDisplayNameEn: null, expectedVersion: 2, consentVersion, consentConfirmed: true }));
      expect(response.status).toBe(status);
      expect((await response.json()).error.code).toBe(code);
    }
  });

  it("says which rule refused a name and which of the two names, in a body the older screens still read as INVALID_INPUT (#911)", async () => {
    for (const [caught, reason, field] of [
      [new ProviderPublicNameError("PUBLIC_NAME_RESERVED", "publicDisplayName", "reserved"), "PUBLIC_NAME_RESERVED", "publicDisplayName"],
      [new ProviderPublicNameError("PUBLIC_NAME_INVALID", "publicDisplayNameEn", "invalid"), "PUBLIC_NAME_INVALID", "publicDisplayNameEn"],
    ] as const) {
      mocks.repository.save.mockRejectedValueOnce(caught);
      const response = await putHostPublicName(request("PUT", { publicDisplayName: "NIHO 工房", publicDisplayNameEn: null, expectedVersion: 0, providerKind: "PERSON", consentVersion, consentConfirmed: true }));
      expect(response.status).toBe(422);
      const body = await response.json();
      expect(body).toEqual({ error: { code: "INVALID_INPUT", reason, field } });
      // The name itself is never echoed back.
      expect(JSON.stringify(body)).not.toContain("NIHO 工房");
    }
  });
});
