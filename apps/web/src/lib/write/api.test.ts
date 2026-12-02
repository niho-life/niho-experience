import { afterEach, describe, expect, it, vi } from "vitest";
import { WriteApiError, createGuideCounterpart, writeApi } from "./api";

const answer = (status: number, body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })));
const failure = async () => { try { await writeApi("/write/api/guides/x", { method: "PATCH" }); } catch (error) { return error as WriteApiError; } throw new Error("did not fail"); };

afterEach(() => vi.unstubAllGlobals());

describe("書く画面の API の断り（#927）", () => {
  it("保存の断りの理由の語（記事の URL が使われている・公開後に言語を替えた）は saveReason に、公開の理由とは別に持つ", async () => {
    answer(409, { error: "conflict", reason: "GUIDE_SLUG_TAKEN" });
    expect(await failure()).toMatchObject({ kind: "conflict", status: 409, saveReason: "GUIDE_SLUG_TAKEN", reason: undefined });
    answer(409, { error: "conflict", reason: "GUIDE_LANGUAGE_LOCKED" });
    expect(await failure()).toMatchObject({ kind: "conflict", saveReason: "GUIDE_LANGUAGE_LOCKED", reason: undefined });
  });

  it("公開の理由は reason のまま。理由の無い・知らない語の断りは、どちらも持たない", async () => {
    answer(409, { error: "conflict", reason: "category" });
    expect(await failure()).toMatchObject({ kind: "conflict", reason: "category", saveReason: undefined });
    answer(409, { error: "conflict" });
    expect(await failure()).toMatchObject({ kind: "conflict", reason: undefined, saveReason: undefined });
    answer(409, { error: "conflict", reason: "NO_SUCH_REASON" });
    expect(await failure()).toMatchObject({ reason: undefined, saveReason: undefined });
  });
});

describe("もう一方の言語の下書きを作る API の呼び出し（#928）", () => {
  afterEach(() => vi.unstubAllGlobals());
  const input = { id: "2f8fad5b-d9cb-4469-a165-70867728950e", mode: "TRANSLATE" as const };

  it("成功は、作った記事と、新しく作ったか（再送の答えか）を返す。送るのは id と種類だけ", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ guide: { id: input.id }, created: true, translated: true }), { status: 201, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetch);
    expect(await createGuideCounterpart("ja article", input)).toEqual({ ok: true, guide: { id: input.id }, created: true, translated: true });
    const [path, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/write/api/guides/ja%20article/counterpart");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual(input);
    answer(200, { guide: { id: input.id }, created: false, translated: true });
    expect(await createGuideCounterpart("x", input)).toMatchObject({ ok: true, created: false });
  });

  it("失敗は例外にせず、サーバーの語から決めた種類で返す。通信できなければ、結果が分からない種類", async () => {
    answer(422, { error: "translation_unusable" });
    expect(await createGuideCounterpart("x", input)).toEqual({ ok: false, status: 422, code: "translation_unusable" });
    answer(503, { error: "translation_unavailable" });
    expect(await createGuideCounterpart("x", input)).toMatchObject({ ok: false, code: "translation_unavailable" });
    answer(409, { error: "already_paired" });
    expect(await createGuideCounterpart("x", input)).toMatchObject({ ok: false, code: "already_paired" });
    answer(401, { error: "unauthenticated" });
    expect(await createGuideCounterpart("x", input)).toMatchObject({ ok: false, code: "unauthenticated" });
    answer(500, null);
    expect(await createGuideCounterpart("x", input)).toMatchObject({ ok: false, code: "unknown" });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(await createGuideCounterpart("x", input)).toEqual({ ok: false, status: 0, code: "network" });
  });
});

