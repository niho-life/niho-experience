import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoreAccessDeniedError, StoreConflictError, StoreValidationError } from "@niho-experience/experience-store";

const context = vi.hoisted(() => ({
  host: vi.fn(), admin: vi.fn(), mutation: true, storageRead: vi.fn(), translator: vi.fn(),
  repository: { get: vi.fn(), getAsAdmin: vi.fn(), addPhoto: vi.fn(), getConversationPhoto: vi.fn(), save: vi.fn(), recordConsent: vi.fn(), publish: vi.fn(), saveProductSelection: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: { apiMode: "http", experienceHostPublicationApiEnabled: true, experiencePublicationsEnabled: true } }));
vi.mock("@/lib/host/server", () => ({
  loadHostProvidersFresh: context.host,
  noStoreJson: (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "private, no-store" } }),
}));
vi.mock("@/lib/admin/server", () => ({ isAdminHttp: () => true, loadAdminHttpSession: context.admin, adminMutationAllowed: () => context.mutation }));
vi.mock("./publication-host-boundary", () => ({ publicationHostMutationAllowed: () => context.mutation }));
vi.mock("./public-media-storage", () => ({ experiencePublicMediaStorage: () => ({ read: context.storageRead, write: vi.fn(), remove: vi.fn() }) }));
vi.mock("@/lib/translation/anthropic", () => ({ anthropicTranslator: () => context.translator }));
vi.mock("@/lib/guide-cover-image", () => ({
  GuideCoverImageError: class extends Error { code = "invalid"; },
  readGuideCoverInput: async () => new Uint8Array([1]),
  processGuideCoverImage: async () => ({ bytes: new Uint8Array([1, 2]), width: 10, height: 10 }),
}));
vi.mock("./store-server", () => ({ memberProfileRepository: () => context.repository }));

import { adminMemberProfileRequest, hostConversationPhotoRequest, hostMemberProfileRequest, productMemberSelectionRequest } from "./member-profile-http";

const ref = { providerId: "provider-one", memberId: "actual-member" };
const profile = { name: "合成メンバー", ja: { intro: "合成プロフィール" }, en: null, photo: null, expectedVersion: null };
function request(path: string, method: "PUT" | "POST", body: unknown) {
  return new Request(`https://example.test${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

beforeEach(() => {
  vi.resetAllMocks();
  context.mutation = true;
  context.host.mockResolvedValue({ status: "ok", actorId: ref.memberId, providers: [{ id: ref.providerId, memberRole: "COHOST" }] });
  context.admin.mockResolvedValue({ status: "ok", actor: { id: "admin-one" } });
  for (const fn of Object.values(context.repository)) fn.mockResolvedValue({});
});

describe("member profile BFF", () => {
  it("allows a cohost to save their own draft and ignores a member id in the body", async () => {
    const result = await hostMemberProfileRequest(request("/host/api/member-profiles/provider-one", "PUT", { ...profile, memberId: "somebody-else" }), ref.providerId);
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(context.repository.save).toHaveBeenCalledWith(ref, profile, undefined);
    expect((await hostMemberProfileRequest(request("/host/api/member-profiles/another-provider", "PUT", profile), "another-provider")).status).toBe(403);
    expect(context.repository.save).toHaveBeenCalledTimes(1);
  });

  it("serves only a published photo scoped to the authenticated provider, with no cache", async () => {
    const asset = "1a234567-1234-4123-8123-123456789012";
    const request = new Request(`https://example.test/host/api/member-profiles/provider-one/conversation-photo?assetId=${asset}`);
    context.repository.getConversationPhoto.mockResolvedValueOnce({ objectKey: "private-key", byteSize: 2 });
    context.storageRead.mockResolvedValueOnce(Uint8Array.of(1, 2));
    const result = await hostConversationPhotoRequest(request, ref.providerId);
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(context.repository.getConversationPhoto).toHaveBeenCalledExactlyOnceWith({ providerId: ref.providerId, actorId: ref.memberId }, asset);
    expect((await hostConversationPhotoRequest(request, "unrelated-provider")).status).toBe(403);
    expect(context.storageRead).toHaveBeenCalledTimes(1);
  });

  it("checks same-origin writes and authorizes only an OWNER for product selections", async () => {
    const path = "/host/api/products/product-one/members?providerId=provider-one";
    expect((await productMemberSelectionRequest(request(path, "PUT", { selected: [ref], expected: [] }), "product-one")).status).toBe(403);
    context.host.mockResolvedValue({ status: "ok", actorId: ref.memberId, providers: [{ id: ref.providerId, memberRole: "OWNER" }] });
    context.mutation = false;
    expect((await productMemberSelectionRequest(request(path, "PUT", { selected: [ref], expected: [] }), "product-one")).status).toBe(403);
    expect(context.repository.saveProductSelection).not.toHaveBeenCalled();
    context.mutation = true;
    expect((await productMemberSelectionRequest(request(path, "PUT", { selected: [ref], expected: [] }), "product-one")).status).toBe(200);
    expect(context.repository.saveProductSelection).toHaveBeenCalledWith(ref, "product-one", [ref], []);
  });

  it("passes consent and verification as separate Admin requests and handles revoked proxy input", async () => {
    const path = "/admin/api/member-profiles/provider-one/actual-member";
    const body = { action: "recordConsent", method: "ORAL", expectedVersion: 4, profileConsent: true, photoConsent: true };
    expect((await adminMemberProfileRequest(request(path, "POST", body), ref)).status).toBe(200);
    expect(context.repository.recordConsent).toHaveBeenCalledWith(ref, 4, "admin-one", "ORAL", true);
    expect(context.repository.publish).not.toHaveBeenCalled();
    expect((await adminMemberProfileRequest(request(path, "POST", { action: "publish", expectedVersion: 4, verified: true }), ref)).status).toBe(200);
    expect(context.repository.publish).toHaveBeenCalledWith(ref, 4, true, "admin-one");
    context.repository.save.mockRejectedValueOnce(new StoreAccessDeniedError());
    expect((await adminMemberProfileRequest(request(path, "PUT", profile), ref)).status).toBe(403);
  });

  it("passes publish to the store for the member only, and refuses a non-boolean or an Admin publish", async () => {
    const path = "/host/api/member-profiles/provider-one";
    expect((await hostMemberProfileRequest(request(path, "PUT", { ...profile, publish: true }), ref.providerId)).status).toBe(200);
    expect(context.repository.save).toHaveBeenLastCalledWith(ref, { ...profile, publish: true }, undefined);
    expect((await hostMemberProfileRequest(request(path, "PUT", { ...profile, publish: "true" }), ref.providerId)).status).toBe(400);
    expect((await hostMemberProfileRequest(request(path, "PUT", { ...profile, publish: 1 }), ref.providerId)).status).toBe(400);
    expect(context.repository.save).toHaveBeenCalledTimes(1);
    const adminPath = "/admin/api/member-profiles/provider-one/actual-member";
    expect((await adminMemberProfileRequest(request(adminPath, "PUT", { ...profile, publish: true }), ref)).status).toBe(400);
    expect((await adminMemberProfileRequest(request(adminPath, "PUT", { ...profile, publish: false }), ref)).status).toBe(400);
    expect(context.repository.save).toHaveBeenCalledTimes(1);
  });

  it("keeps mapping a missing live publication to 409 and an incomplete publish to 422", async () => {
    const path = "/host/api/member-profiles/provider-one";
    context.repository.save.mockRejectedValueOnce(new StoreConflictError("no live publication"));
    expect((await hostMemberProfileRequest(request(path, "PUT", { ...profile, publish: true }), ref.providerId)).status).toBe(409);
    context.repository.save.mockRejectedValueOnce(new StoreValidationError("incomplete"));
    expect((await hostMemberProfileRequest(request(path, "PUT", { ...profile, publish: true }), ref.providerId)).status).toBe(422);
  });

  const photoRequest = (headers: Record<string, string>, path = "/host/api/member-profiles/provider-one/photo") =>
    new Request(`https://example.test${path}`, { method: "POST", headers: { "content-type": "image/png", "x-experience-photo-rights-confirmed": "true", "x-experience-profile-version": "4", ...headers }, body: new Uint8Array([1]) });

  it("publishes with a photo upload only when the header says true", async () => {
    context.repository.get.mockResolvedValue({ draft: { version: 4, name: "合成メンバー" }, publication: null, proxyPermission: null });
    context.repository.addPhoto.mockResolvedValue({});
    expect((await hostMemberProfileRequest(photoRequest({ "x-experience-profile-publish": "true" }), ref.providerId, true)).status).toBe(201);
    expect(context.repository.addPhoto).toHaveBeenLastCalledWith(ref, 4, "合成メンバーの写真", expect.objectContaining({ byteSize: 2 }), undefined, true);
    expect((await hostMemberProfileRequest(photoRequest({}), ref.providerId, true)).status).toBe(201);
    expect(context.repository.addPhoto).toHaveBeenLastCalledWith(ref, 4, "合成メンバーの写真", expect.anything(), undefined, false);
    expect((await hostMemberProfileRequest(photoRequest({ "x-experience-profile-publish": "false" }), ref.providerId, true)).status).toBe(400);
    expect(context.repository.addPhoto).toHaveBeenCalledTimes(2);
  });

  it("refuses the publish header on an Admin photo upload", async () => {
    context.repository.getAsAdmin.mockResolvedValue({ draft: { version: 4, name: "合成メンバー" }, publication: null, proxyPermission: { method: "ORAL" } });
    const path = "/admin/api/member-profiles/provider-one/actual-member/photo";
    expect((await adminMemberProfileRequest(photoRequest({ "x-experience-profile-publish": "true" }, path), ref, true)).status).toBe(400);
    expect(context.repository.addPhoto).not.toHaveBeenCalled();
  });

  it("makes a translation from one field alone, and still refuses an empty request or a mismatched answer", async () => {
    const path = "/host/api/member-profiles/provider-one";
    const translate = (ja: unknown) => hostMemberProfileRequest(request(path, "POST", { action: "translation", ja }), ref.providerId);
    context.translator.mockResolvedValue({ ok: true, text: JSON.stringify({ role: "Dyer", area: null, quote: null, intro: null }) });
    const done = await translate({ role: "染め物職人", area: null, quote: null, intro: null });
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ en: { role: "Dyer", area: null, quote: null, intro: null } });
    expect((await translate({ role: null, area: null, quote: null, intro: null })).status).toBe(422);
    context.translator.mockResolvedValue({ ok: true, text: JSON.stringify({ role: null, area: null, quote: null, intro: "x" }) });
    expect((await translate({ role: "染め物職人", area: null, quote: null, intro: null })).status).toBe(503);
  });
});
