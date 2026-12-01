import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  mutationAllowed: true,
  available: true,
  translator: {} as object | null,
  loaded: { ok: true, value: { actorId: "actor", repository: {} } } as { ok: boolean; value?: unknown; response?: Response },
  make: vi.fn(),
}));

vi.mock("@/lib/write/server", () => ({
  writeJson: (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
  writeMutationAllowed: () => state.mutationAllowed,
  validArticleId: (value: unknown) => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value),
  loadWriteContext: async () => state.loaded,
  readWriteJson: async (request: Request) => ({ ok: true, value: await request.json() }),
  writeApiError: () => new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }),
  privateGuideArticle: (article: { id: string }) => ({ id: article.id }),
}));
vi.mock("@/lib/translation/availability", () => ({ translationAvailable: () => state.available }));
vi.mock("@/lib/translation/anthropic", () => ({ anthropicTranslator: () => state.translator }));
vi.mock("@/lib/guide-cover-storage", () => ({ guideCoverStorage: () => null }));
vi.mock("@/lib/write/counterpart", () => ({ makeGuideCounterpart: state.make }));

import { POST } from "./route";

const ID = "2f8fad5b-d9cb-4469-a165-70867728950e";
const call = (body: unknown, url = "https://site.test/write/api/guides/ja-article/counterpart") =>
  POST(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ articleId: "ja-article" }) });

beforeEach(() => {
  state.mutationAllowed = true;
  state.available = true;
  state.translator = {};
  state.loaded = { ok: true, value: { actorId: "actor", repository: {} } };
  state.make.mockReset();
});

describe("POST /write/api/guides/{articleId}/counterpart (#928)", () => {
  it("refuses a cross-site request, a query string and a body that is not exactly { id, mode }, before anything is read", async () => {
    state.mutationAllowed = false;
    expect((await call({ id: ID, mode: "EMPTY" })).status).toBe(403);
    state.mutationAllowed = true;
    expect((await call({ id: ID, mode: "EMPTY" }, "https://site.test/write/api/guides/ja-article/counterpart?x=1")).status).toBe(400);
    for (const body of [{ id: ID }, { mode: "EMPTY" }, { id: "not-a-uuid", mode: "EMPTY" }, { id: ID, mode: "OTHER" }, { id: ID, mode: "EMPTY", extra: 1 }, [], null]) {
      expect((await call(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(state.make).not.toHaveBeenCalled();
  });

  it("offers translating only where translation is available: otherwise 503 before the article is read, and empty drafts still work", async () => {
    state.available = false;
    const unavailable = await call({ id: ID, mode: "TRANSLATE" });
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toEqual({ error: "translation_unavailable" });
    state.available = true;
    state.translator = null;
    expect((await call({ id: ID, mode: "TRANSLATE" })).status).toBe(503);
    expect(state.make).not.toHaveBeenCalled();
    state.make.mockResolvedValue({ ok: true, article: { id: ID }, created: true, translated: false });
    expect((await call({ id: ID, mode: "EMPTY" })).status).toBe(201);
    expect(state.make.mock.calls[0]![0]).toMatchObject({ translator: null });
  });

  it("answers 201 for a new draft, 200 for one that was already made, and the failure's own status and word otherwise", async () => {
    state.make.mockResolvedValueOnce({ ok: true, article: { id: ID }, created: true, translated: true });
    const created = await call({ id: ID, mode: "TRANSLATE" });
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ guide: { id: ID }, created: true, translated: true });
    expect(state.make.mock.calls[0]![1]).toBe("actor");
    expect(state.make.mock.calls[0]![2]).toBe("ja-article");
    state.make.mockResolvedValueOnce({ ok: true, article: { id: ID }, created: false, translated: true });
    expect((await call({ id: ID.toUpperCase(), mode: "TRANSLATE" })).status).toBe(200);
    expect(state.make.mock.calls[1]![3]).toEqual({ id: ID, mode: "TRANSLATE" });
    state.make.mockResolvedValueOnce({ ok: false, failure: { status: 422, error: "translation_unusable" } });
    const unusable = await call({ id: ID, mode: "TRANSLATE" });
    expect(unusable.status).toBe(422);
    expect(await unusable.json()).toEqual({ error: "translation_unusable" });
    state.make.mockResolvedValueOnce({ ok: false, failure: { status: 409, error: "already_paired" } });
    expect((await call({ id: ID, mode: "EMPTY" })).status).toBe(409);
  });

  it("answers what the write context answers when the session is not allowed", async () => {
    state.loaded = { ok: false, response: new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }) };
    expect((await call({ id: ID, mode: "EMPTY" })).status).toBe(403);
    expect(state.make).not.toHaveBeenCalled();
  });
});
