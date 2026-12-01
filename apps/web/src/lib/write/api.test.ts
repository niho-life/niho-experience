import { afterEach, describe, expect, it, vi } from "vitest";
import { WriteApiError, writeApi } from "./api";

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
