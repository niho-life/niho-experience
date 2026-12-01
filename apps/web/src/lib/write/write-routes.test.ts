import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoreConflictError, StoreGuideProductLinkUnavailableError, StoreValidationError } from "@niho-experience/experience-store";

const state = vi.hoisted(() => ({
  config: { apiMode: "mock", guidePublicSource: "static", siteUrl: "https://experience.example.test", nihoWriterEnabled: false },
  providers: { status: "signed-out" } as unknown,
  repository: {
    listActiveCategories: vi.fn(), createArticle: vi.fn(), listArticles: vi.fn(), getArticle: vi.fn(), saveDraft: vi.fn(),
    commitPublication: vi.fn(), stopPublication: vi.fn(), createMediaAsset: vi.fn(), markMediaAssetReady: vi.fn(),
    getReadyMediaAsset: vi.fn(), listReadyMediaAssets: vi.fn(), confirmMediaAssetWebRights: vi.fn(), revokeMediaAsset: vi.fn(),
  },
  products: { listProducts: vi.fn() },
  readNihoUserId: vi.fn(),
  checkAuthority: vi.fn(),
  storage: null as null | { write: ReturnType<typeof vi.fn>; read: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: state.config }));
vi.mock("@/lib/host/server", () => ({
  loadHostProvidersFresh: () => state.providers,
  siteOrigin: () => "https://experience.example.test",
  clearSessionCookie: vi.fn(),
}));
vi.mock("@/lib/experience/store-server", () => ({
  guideRepository: () => state.repository,
  experiencePublicationRepository: () => state.products,
  hostAccountIdentities: () => ({ readNihoUserId: state.readNihoUserId }),
}));
vi.mock("@/lib/article-authority/server", () => ({ checkNihoArticleAuthority: state.checkAuthority }));
vi.mock("@/lib/guide-cover-storage", () => ({ guideCoverStorage: () => state.storage }));
vi.mock("@/lib/guide-cover-image", () => ({
  GuideCoverImageError: class extends Error { readonly code = "invalid_image"; },
  readGuideCoverInput: vi.fn().mockResolvedValue(Buffer.from("source")),
  processGuideCoverImage: vi.fn().mockResolvedValue({ bytes: Buffer.from("jpeg"), width: 800, height: 600 }),
}));

import { POST as createGuide } from "@/app/(write)/write/api/guides/route";
import { PATCH as saveGuide } from "@/app/(write)/write/api/guides/[articleId]/route";
import { POST as uploadPhoto } from "@/app/(write)/write/api/guides/[articleId]/media/route";
import { PUT as confirmPhoto } from "@/app/(write)/write/api/guides/[articleId]/media/[assetId]/route";
import { DELETE as stopGuide, POST as publishGuide } from "@/app/(write)/write/api/guides/[articleId]/publication/route";
import { parseWriteCreate } from "./server";

const ID = "00000000-0000-4000-8000-000000000001";
const ARTICLE = {
  id: ID,
  slug: "morning-guide",
  subject: { kind: "PROVIDER" as const, providerId: "provider-a" },
  title: "Morning guide",
  description: "",
  content: { markdown: "", language: "en" as const },
  draftProductLinks: [] as readonly { providerId: string; productId: string }[],
  status: "DRAFT" as const,
  revision: 1,
  createdAtUtc: "2026-11-08T00:00:00.000Z",
  updatedAtUtc: "2026-11-08T00:00:00.000Z",
};

function owner(providerId = "provider-a") {
  state.providers = {
    status: "ok",
    actorId: "niho-user-a",
    providers: [{ id: providerId, displayName: "Owner", memberRole: "OWNER", actorId: "niho-user-a", legacyProviderId: providerId }],
  };
}

function jsonRequest(url: string, body: unknown, method = "POST") {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json", origin: "https://experience.example.test", "sec-fetch-site": "same-origin" },
    body: JSON.stringify(body),
  });
}

const createBody = { id: ID, providerId: "provider-a", slug: "morning-guide", title: "Morning guide" };
const routeContext = { params: Promise.resolve({ articleId: ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  state.config.apiMode = "mock";
  state.config.guidePublicSource = "static";
  state.config.nihoWriterEnabled = false;
  state.providers = { status: "signed-out" };
  state.storage = { write: vi.fn().mockResolvedValue(undefined), read: vi.fn(), remove: vi.fn().mockResolvedValue(undefined) };
  state.repository.createArticle.mockResolvedValue(ARTICLE);
  state.repository.getArticle.mockResolvedValue(ARTICLE);
  state.repository.saveDraft.mockImplementation(async (_actor, _id, draft) => ({ ...ARTICLE, ...draft, draftProductLinks: draft.draftProductLinks ?? [], revision: 2 }));
  state.repository.createMediaAsset.mockResolvedValue({ id: ID, objectKey: `guide-media/${ID}.jpg`, state: "UPLOADING" });
  state.repository.markMediaAssetReady.mockResolvedValue({ id: ID, width: 800, height: 600, byteSize: 4, state: "READY" });
  state.repository.revokeMediaAsset.mockResolvedValue(ARTICLE);
  state.repository.commitPublication.mockResolvedValue({ slug: ARTICLE.slug, visibility: "PUBLIC" });
  state.repository.stopPublication.mockResolvedValue({ ...ARTICLE, status: "STOPPED", revision: 3 });
  state.products.listProducts.mockResolvedValue([]);
  state.readNihoUserId.mockResolvedValue("niho-writer-a");
  state.checkAuthority.mockResolvedValue({ version: 1, writer: true, links: [] });
});

describe("/write API authority and optimistic writes", () => {
  it("keeps live writes closed until the public reader uses the same database", async () => {
    state.config.apiMode = "http";
    const response = await createGuide(jsonRequest("https://experience.example.test/write/api/guides", createBody));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "write_not_ready" });
    expect(state.repository.createArticle).not.toHaveBeenCalled();
  });

  it("accepts the bounded client create contract", () => {
    expect(parseWriteCreate(createBody)).not.toBeNull();
    expect(parseWriteCreate({ ...createBody, subject: { kind: "WRITER" } })).toBeNull();
    expect(parseWriteCreate({ id: ID, subject: { kind: "WRITER" }, slug: "morning-guide", title: "Morning guide" })).not.toBeNull();
  });

  it("creates a personal WRITER article only from the linked hst actor with current NIHO writer authority", async () => {
    const actorId = `hst_${"a".repeat(32)}`;
    state.config.nihoWriterEnabled = true;
    state.providers = { status: "ok", actorId, providers: [] };
    const writerArticle = { ...ARTICLE, subject: { kind: "WRITER" as const } };
    state.repository.createArticle.mockResolvedValue(writerArticle);
    state.repository.getArticle.mockResolvedValue(writerArticle);
    const body = { id: ID, subject: { kind: "WRITER" }, slug: "morning-guide", title: "Morning guide" };
    const created = await createGuide(jsonRequest("https://experience.example.test/write/api/guides", body));
    expect(created.status).toBe(201);
    expect(state.repository.createArticle).toHaveBeenCalledWith(actorId, expect.objectContaining({ subject: { kind: "WRITER" } }));

    state.repository.createArticle.mockClear();
    state.checkAuthority.mockResolvedValueOnce({ version: 1, writer: false, links: [] });
    const revoked = await createGuide(jsonRequest("https://experience.example.test/write/api/guides", { ...body, id: "00000000-0000-4000-8000-000000000002" }));
    expect(revoked.status).toBe(403);
    expect(state.repository.createArticle).not.toHaveBeenCalled();
  });
  it("answers 401 before parsing a signed-out mutation", async () => {
    const response = await createGuide(jsonRequest("https://experience.example.test/write/api/guides", createBody));
    expect(response.status).toBe(401);
    expect(state.repository.createArticle).not.toHaveBeenCalled();
  });

  it("requires the selected provider to be a current OWNER", async () => {
    owner("provider-b");
    const response = await createGuide(jsonRequest("https://experience.example.test/write/api/guides", createBody));
    expect(response.status, await response.clone().text()).toBe(403);
    expect(state.repository.createArticle).not.toHaveBeenCalled();
  });

  it("rejects query fields outside the experience allowlist", async () => {
    owner();
    const response = await createGuide(jsonRequest("https://experience.example.test/write/api/guides?returnTo=https://evil.example", createBody));
    expect(response.status).toBe(400);
    expect(state.repository.createArticle).not.toHaveBeenCalled();
  });

  it("maps an optimistic draft revision failure to 409 without overwriting", async () => {
    owner();
    state.repository.saveDraft.mockRejectedValueOnce(new StoreConflictError("revision mismatch"));
    const response = await saveGuide(jsonRequest(`https://experience.example.test/write/api/guides/${ID}`, {
      slug: "morning-guide", title: "Changed", description: "", content: { markdown: "table stays verbatim", language: "en" }, expectedRevision: 4,
    }, "PATCH"), routeContext);
    expect(response.status).toBe(409);
    expect(state.repository.saveDraft).toHaveBeenCalledWith("niho-user-a", ID, expect.objectContaining({ content: { markdown: "table stays verbatim", language: "en" } }), 4);
  });

  it("answers a language change after the first publication, and an address another guide already has, with the store's reason code, and keeps the revision conflict a plain conflict (#927)", async () => {
    owner();
    const locked = new StoreConflictError("A guide language cannot change after its first publication.", { reason: "GUIDE_LANGUAGE_LOCKED" });
    state.repository.saveDraft.mockRejectedValueOnce(locked);
    const body = { slug: "morning-guide", title: "Morning guide", description: "", content: { markdown: "", language: "ja" }, expectedRevision: 3 };
    const refused = await saveGuide(jsonRequest(`https://experience.example.test/write/api/guides/${ID}`, body, "PATCH"), routeContext);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "conflict", reason: "GUIDE_LANGUAGE_LOCKED" });
    state.repository.saveDraft.mockRejectedValueOnce(new StoreConflictError("The global guide slug is already in use.", { reason: "GUIDE_SLUG_TAKEN" }));
    const taken = await saveGuide(jsonRequest(`https://experience.example.test/write/api/guides/${ID}`, body, "PATCH"), routeContext);
    expect(taken.status).toBe(409);
    expect(await taken.json()).toEqual({ error: "conflict", reason: "GUIDE_SLUG_TAKEN" });
    state.repository.saveDraft.mockRejectedValueOnce(new StoreConflictError("Guide draft revision mismatch."));
    const stale = await saveGuide(jsonRequest(`https://experience.example.test/write/api/guides/${ID}`, body, "PATCH"), routeContext);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "conflict" });
  });

  it("replays the same client UUID idempotently and links only a same-provider published experience", async () => {
    owner();
    state.products.listProducts.mockResolvedValue([{ id: "product-a", slug: "tea", status: "PUBLISHED" }]);
    const linked = { ...ARTICLE, draftProductLinks: [{ providerId: "provider-a", productId: "product-a" }], revision: 2 };
    state.repository.saveDraft.mockResolvedValue(linked);
    const first = await createGuide(jsonRequest("https://experience.example.test/write/api/guides?experience=tea", createBody));
    expect(first.status, await first.clone().text()).toBe(201);
    expect(await first.json()).toMatchObject({ created: true, experienceLinked: true, guide: { revision: 2 } });

    state.repository.createArticle.mockRejectedValueOnce(new StoreConflictError("already exists"));
    state.repository.getArticle.mockResolvedValueOnce(linked);
    const retry = await createGuide(jsonRequest("https://experience.example.test/write/api/guides?experience=tea", createBody));
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ created: false, experienceLinked: true, guide: { id: ID } });
    expect(state.repository.saveDraft).toHaveBeenCalledTimes(1);
  });

  it("accepts a concurrent create retry when the other request saved the same experience link", async () => {
    owner();
    state.products.listProducts.mockResolvedValue([{ id: "product-a", slug: "tea", status: "PUBLISHED" }]);
    const linked = { ...ARTICLE, draftProductLinks: [{ providerId: "provider-a", productId: "product-a" }], revision: 2 };
    state.repository.saveDraft.mockRejectedValueOnce(new StoreConflictError("revision mismatch"));
    state.repository.getArticle.mockResolvedValueOnce(linked);

    const response = await createGuide(jsonRequest("https://experience.example.test/write/api/guides?experience=tea", createBody));
    expect(response.status, await response.clone().text()).toBe(201);
    expect(await response.json()).toMatchObject({ experienceLinked: true, guide: { revision: 2, draftProductLinks: linked.draftProductLinks } });
  });

  it("does not adopt an unpublished or other-provider experience slug", async () => {
    owner();
    state.products.listProducts.mockResolvedValue([{ id: "other", slug: "tea", status: "DRAFT" }]);
    const response = await createGuide(jsonRequest("https://experience.example.test/write/api/guides?experience=tea", createBody));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ experienceLinked: false, guide: { draftProductLinks: [] } });
    expect(state.repository.saveDraft).not.toHaveBeenCalled();
  });

  it("returns the actual public URL and Store status for publish and stop", async () => {
    owner();
    const publishedArticle = { ...ARTICLE, status: "PUBLISHED" as const, revision: 2 };
    state.repository.getArticle.mockResolvedValueOnce(publishedArticle);
    const published = await publishGuide(jsonRequest(`https://experience.example.test/write/api/guides/${ID}/publication`, { expectedRevision: 1, visibility: "PUBLIC" }), routeContext);
    expect(await published.json()).toMatchObject({ publication: { status: "PUBLISHED", visibility: "PUBLIC", url: "https://experience.example.test/guides/morning-guide" } });

    const stopped = await stopGuide(jsonRequest(`https://experience.example.test/write/api/guides/${ID}/publication`, { expectedRevision: 2 }, "DELETE"), routeContext);
    expect(await stopped.json()).toMatchObject({ publication: { status: "STOPPED", url: "https://experience.example.test/guides/morning-guide" } });
  });
});

describe("/write publish and stop: the URL is the article's own language's page (#922)", () => {
  it("a Japanese article is at /ja/guides/<slug> (the /guides/<slug> of the English site is a 404 for it)", async () => {
    owner();
    const japanese = { ...ARTICLE, slug: "kamakura-calligraphy-first-time-ja", content: { markdown: "", language: "ja" as const }, status: "PUBLISHED" as const, revision: 2 };
    state.repository.commitPublication.mockResolvedValueOnce({ slug: japanese.slug, visibility: "PUBLIC" });
    state.repository.getArticle.mockResolvedValueOnce(japanese);
    const published = await publishGuide(jsonRequest(`https://experience.example.test/write/api/guides/${ID}/publication`, { expectedRevision: 1, visibility: "PUBLIC" }), routeContext);
    expect(await published.json()).toMatchObject({ publication: { status: "PUBLISHED", url: "https://experience.example.test/ja/guides/kamakura-calligraphy-first-time-ja" } });

    state.repository.stopPublication.mockResolvedValueOnce({ ...japanese, status: "STOPPED" as const });
    const stopped = await stopGuide(jsonRequest(`https://experience.example.test/write/api/guides/${ID}/publication`, { expectedRevision: 2 }, "DELETE"), routeContext);
    expect(await stopped.json()).toMatchObject({ publication: { status: "STOPPED", url: "https://experience.example.test/ja/guides/kamakura-calligraphy-first-time-ja" } });
  });

  it("an English article, and one that declares no language, stay at /guides/<slug>", async () => {
    owner();
    const noLanguage = { ...ARTICLE, content: { markdown: "" }, status: "PUBLISHED" as const, revision: 2 };
    state.repository.getArticle.mockResolvedValueOnce(noLanguage);
    const published = await publishGuide(jsonRequest(`https://experience.example.test/write/api/guides/${ID}/publication`, { expectedRevision: 1, visibility: "PUBLIC" }), routeContext);
    expect(await published.json()).toMatchObject({ publication: { url: "https://experience.example.test/guides/morning-guide" } });
  });
});

describe("/write publish refusals carry a reason the screen can say (#922)", () => {
  const publish = () => publishGuide(jsonRequest(`https://experience.example.test/write/api/guides/${ID}/publication`, { expectedRevision: 1, visibility: "PUBLIC" }), routeContext);

  it("adds `reason` to the refusal and keeps the status and `error` as they were", async () => {
    owner();
    state.repository.commitPublication.mockRejectedValueOnce(new StoreValidationError("Guide publication still contains a CONFIRM marker."));
    const confirm = await publish();
    expect(confirm.status).toBe(400);
    expect(await confirm.json()).toEqual({ error: "invalid_input", reason: "confirm" });

    state.repository.commitPublication.mockRejectedValueOnce(new StoreConflictError("The selected guide category is no longer active."));
    const category = await publish();
    expect(category.status).toBe(409);
    expect(await category.json()).toEqual({ error: "conflict", reason: "category" });

    state.repository.commitPublication.mockRejectedValueOnce(new StoreGuideProductLinkUnavailableError());
    const link = await publish();
    expect(link.status).toBe(422);
    expect(await link.json()).toEqual({ error: "guide_product_link_unavailable", reason: "links" });
  });

  it("a real revision conflict has no reason, so the screen still asks which input to keep", async () => {
    owner();
    state.repository.commitPublication.mockRejectedValueOnce(new StoreConflictError("Guide draft revision mismatch."));
    const response = await publish();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "conflict" });
  });
});

describe("/write photo route", () => {
  it("returns 503 with no private bucket and never reports mock success", async () => {
    owner();
    state.storage = null;
    const response = await uploadPhoto(new Request(`https://experience.example.test/write/api/guides/${ID}/media`, {
      method: "POST", headers: { "content-type": "image/jpeg", origin: "https://experience.example.test", "sec-fetch-site": "same-origin" }, body: "bytes",
    }), routeContext);
    expect(response.status).toBe(503);
    expect(state.repository.createMediaAsset).not.toHaveBeenCalled();
  });

  it("keeps object details private, and an uploaded photo is usable at once: its rights record and credit are made by the server (#926)", async () => {
    owner();
    state.repository.getArticle.mockResolvedValue({ ...ARTICLE, content: { markdown: "", language: "en", author: { name: "Hanako Writer", role: "", bio: "" } } });
    state.repository.markMediaAssetReady.mockResolvedValue({ id: ID, width: 800, height: 600, byteSize: 4, state: "READY", publicCredit: "Hanako Writer", webConfirmedAtUtc: "2026-12-02T00:00:00.000Z" });
    const response = await uploadPhoto(new Request(`https://experience.example.test/write/api/guides/${ID}/media`, {
      method: "POST", headers: { "content-type": "image/jpeg", origin: "https://experience.example.test", "sec-fetch-site": "same-origin" }, body: "bytes",
    }), routeContext);
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body).toMatchObject({ asset: { id: ID, width: 800, height: 600, webConfirmed: true, publicCredit: "Hanako Writer" } });
    expect(JSON.stringify(body)).not.toContain("objectKey");
    expect(JSON.stringify(body)).not.toContain("guide-media/");
    // READY化・許諾記録・クレジットは1 transactionで確定。uploadedByActorIdと記録時刻はstoreが保存する。
    expect(state.repository.markMediaAssetReady).toHaveBeenCalledWith("niho-user-a", ID, expect.any(String), {
      width: 800, height: 600, byteSize: 4, publicCredit: "Hanako Writer",
    });
    expect(state.repository.confirmMediaAssetWebRights).not.toHaveBeenCalled();
  });

  it("the automatic credit is the author's name, else the host's name, else a fixed one; one line of 1-300 characters without control characters (#926)", async () => {
    const credits: string[] = [];
    state.repository.markMediaAssetReady.mockImplementation(async (_actor, _article, _asset, input: { publicCredit?: string }) => {
      const credit = input.publicCredit ?? "";
      credits.push(credit);
      return { id: ID, width: 800, height: 600, byteSize: 4, state: "READY", publicCredit: credit, webConfirmedAtUtc: "2026-12-02T00:00:00.000Z" };
    });
    const upload = () => uploadPhoto(new Request(`https://experience.example.test/write/api/guides/${ID}/media`, {
      method: "POST", headers: { "content-type": "image/jpeg", origin: "https://experience.example.test", "sec-fetch-site": "same-origin" }, body: "bytes",
    }), routeContext);
    owner();
    // No author: the host\'s name (the provider the article belongs to).
    await upload();
    // An author\'s name wins; control characters and runs of spaces become one space.
    state.repository.getArticle.mockResolvedValue({ ...ARTICLE, content: { markdown: "", language: "en", author: { name: "  A\u0000B \n\t C  ", role: "", bio: "" } } });
    await upload();
    // Too long: cut at 300 characters, never inside a surrogate pair.
    state.repository.getArticle.mockResolvedValue({ ...ARTICLE, content: { markdown: "", language: "en", author: { name: "😀".repeat(400), role: "", bio: "" } } });
    await upload();
    // Nothing usable: the fixed one.
    state.repository.getArticle.mockResolvedValue({ ...ARTICLE, subject: { kind: "WRITER" as const }, content: { markdown: "", language: "en", author: { name: " \u0007 ", role: "", bio: "" } } });
    await upload();
    expect(credits[0]).toBe("Owner");
    expect(credits[1]).toBe("A B C");
    expect(Array.from(credits[2]!)).toHaveLength(300);
    expect(credits[2]).toBe("😀".repeat(300));
    expect(credits[3]).toBe("NIHO Travel");
    for (const credit of credits) expect(credit).toMatch(/^[^\p{Cc}]{1,300}$/u);
  });

  it("removes only the fresh private object and revokes its row when upload fails", async () => {
    owner();
    state.storage!.write.mockRejectedValueOnce(new Error("bucket unavailable"));
    const response = await uploadPhoto(new Request(`https://experience.example.test/write/api/guides/${ID}/media`, {
      method: "POST", headers: { "content-type": "image/jpeg", origin: "https://experience.example.test", "sec-fetch-site": "same-origin" }, body: "bytes",
    }), routeContext);
    expect(response.status).toBe(503);
    expect(state.storage!.remove).toHaveBeenCalledTimes(1);
    expect(state.repository.revokeMediaAsset).toHaveBeenCalledWith("niho-user-a", ID, expect.any(String));
    expect(state.repository.revokeMediaAsset.mock.invocationCallOrder[0]).toBeLessThan(state.storage!.remove.mock.invocationCallOrder[0]!);
  });

  it("when the atomic READY + rights record fails, the UPLOADING row is revoked before its blob is removed (#926)", async () => {
    owner();
    state.repository.markMediaAssetReady.mockRejectedValueOnce(new Error("database unavailable"));
    const response = await uploadPhoto(new Request(`https://experience.example.test/write/api/guides/${ID}/media`, {
      method: "POST", headers: { "content-type": "image/jpeg", origin: "https://experience.example.test", "sec-fetch-site": "same-origin" }, body: "bytes",
    }), routeContext);
    expect(response.status).toBe(503);
    expect(state.storage!.remove).toHaveBeenCalledTimes(1);
    expect(state.repository.revokeMediaAsset).toHaveBeenCalledWith("niho-user-a", ID, expect.any(String));
    expect(state.repository.revokeMediaAsset.mock.invocationCallOrder[0]).toBeLessThan(state.storage!.remove.mock.invocationCallOrder[0]!);
  });
});

describe("/write photo: a screen or the CLI that still sends the rights (#926)", () => {
  const put = (body: unknown) => confirmPhoto(jsonRequest(`https://experience.example.test/write/api/guides/${ID}/media/${ID}`, body, "PUT"), { params: Promise.resolve({ articleId: ID, assetId: ID }) });

  it("an old screen that sends the rights again for a photo the server already recorded is not refused; the first record (who, when, credit) stays", async () => {
    owner();
    state.repository.confirmMediaAssetWebRights.mockRejectedValueOnce(new StoreConflictError("Guide media rights were already confirmed with a different public credit."));
    state.repository.listReadyMediaAssets.mockResolvedValue([{ id: ID, width: 800, height: 600, publicCredit: "Owner", webConfirmed: true }]);
    const response = await put({ publicCredit: "Photo: Someone else", webConfirmed: true });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ asset: { id: ID, width: 800, height: 600, publicCredit: "Owner", webConfirmed: true } });
  });

  it("the same credit again is the store's own idempotent answer, and a photo that was not recorded yet is recorded with the credit sent", async () => {
    owner();
    state.repository.confirmMediaAssetWebRights.mockResolvedValue({ id: ID, width: 800, height: 600, publicCredit: "Photo: Owner", webConfirmed: true });
    const response = await put({ publicCredit: "Photo: Owner", webConfirmed: true });
    expect(response.status).toBe(200);
    expect(state.repository.confirmMediaAssetWebRights).toHaveBeenCalledWith("niho-user-a", ID, ID, "Photo: Owner");
  });

  it("another conflict, or a body that is not the old screen's, is still refused", async () => {
    owner();
    state.repository.confirmMediaAssetWebRights.mockRejectedValueOnce(new StoreConflictError("synthetic"));
    state.repository.listReadyMediaAssets.mockResolvedValue([]);
    expect((await put({ publicCredit: "x", webConfirmed: true })).status).toBe(409);
    expect((await put({ publicCredit: "x", webConfirmed: false })).status).toBe(400);
    expect((await put({ publicCredit: "x" })).status).toBe(400);
  });
});

describe("/write cover: the server fills the photo's rights and credit from its record (#926)", () => {
  const patch = (cover: unknown) => saveGuide(jsonRequest(`https://experience.example.test/write/api/guides/${ID}`, { expectedRevision: 1, slug: "morning-guide", title: "Morning guide", description: "", content: { markdown: "", language: "en" }, cover }, "PATCH"), routeContext);
  const saved = () => state.repository.saveDraft.mock.calls.at(-1)![2].cover;

  it("a cover sent as only the photo and its description is saved with the recorded credit and the rights confirmed", async () => {
    owner();
    state.repository.listReadyMediaAssets.mockResolvedValue([{ id: ID, width: 800, height: 600, publicCredit: "Owner", webConfirmed: true }]);
    const response = await patch({ assetId: ID, alt: "A gate" });
    expect(response.status).toBe(200);
    expect(saved()).toEqual({ assetId: ID, alt: "A gate", credit: "Owner", webConfirmed: true });
    expect(state.repository.confirmMediaAssetWebRights).not.toHaveBeenCalled();
  });

  it("an empty description is saved as it is (the title stands in only when it is published)", async () => {
    owner();
    state.repository.listReadyMediaAssets.mockResolvedValue([{ id: ID, width: 800, height: 600, publicCredit: "Owner", webConfirmed: true }]);
    expect((await patch({ assetId: ID, alt: "" })).status).toBe(200);
    expect(saved()).toMatchObject({ alt: "" });
  });

  it("an old screen's full cover is accepted, and what the record says wins over the credit and the flag it sent", async () => {
    owner();
    state.repository.listReadyMediaAssets.mockResolvedValue([{ id: ID, width: 800, height: 600, publicCredit: "Owner", webConfirmed: true }]);
    expect((await patch({ assetId: ID, alt: "A gate", credit: "Photo: Someone else", webConfirmed: false })).status).toBe(200);
    expect(saved()).toEqual({ assetId: ID, alt: "A gate", credit: "Owner", webConfirmed: true });
  });

  it("a photo with no rights record yet (made before this) is recorded here, by the person saving, with the automatic credit", async () => {
    owner();
    state.repository.getArticle.mockResolvedValue({ ...ARTICLE, content: { markdown: "", language: "en", author: { name: "Hanako Writer", role: "", bio: "" } } });
    state.repository.listReadyMediaAssets.mockResolvedValue([{ id: ID, width: 800, height: 600, webConfirmed: false }]);
    state.repository.confirmMediaAssetWebRights.mockResolvedValue({ id: ID, width: 800, height: 600, publicCredit: "Hanako Writer", webConfirmed: true });
    expect((await patch({ assetId: ID, alt: "A gate" })).status).toBe(200);
    expect(state.repository.confirmMediaAssetWebRights).toHaveBeenCalledWith("niho-user-a", ID, ID, "Hanako Writer");
    expect(saved()).toEqual({ assetId: ID, alt: "A gate", credit: "Hanako Writer", webConfirmed: true });
  });

  it("a photo that is not there is passed through as sent, so the store decides, and removing the cover or keeping it is untouched", async () => {
    owner();
    state.repository.listReadyMediaAssets.mockResolvedValue([]);
    await patch({ assetId: ID, alt: "A gate" });
    expect(saved()).toEqual({ assetId: ID, alt: "A gate", credit: "", webConfirmed: false });
    await patch(null);
    expect(saved()).toBeNull();
    state.repository.listReadyMediaAssets.mockClear();
    await saveGuide(jsonRequest(`https://experience.example.test/write/api/guides/${ID}`, { expectedRevision: 1, slug: "morning-guide", title: "Morning guide", description: "", content: { markdown: "", language: "en" } }, "PATCH"), routeContext);
    expect(state.repository.listReadyMediaAssets).not.toHaveBeenCalled();
  });

  it("a cover with other keys is still refused", async () => {
    owner();
    expect((await patch({ assetId: ID, alt: "A", extra: 1 })).status).toBe(400);
    expect((await patch({ assetId: ID })).status).toBe(400);
    expect((await patch({ assetId: ID, alt: "A", webConfirmed: "yes" })).status).toBe(400);
  });
});
