import { describe, expect, it, vi } from "vitest";
import { WriteApiError } from "./api";
import type { WriteDraft, WriteGuide } from "./client-types";
import { createWriteSaveQueue } from "./save-queue";

const draft = (markdown: string): WriteDraft => ({ slug: "tea-walk", title: "A tea walk", description: "", content: { markdown, language: "en" }, cover: null, draftProductLinks: [] });

/** 保存を受ける側の、まねごと。版の合わない送り方は 409 で断る。`lose` は、保存はしたが返事が届かない回数。 */
function fakeServer(initial: string) {
  const state = { markdown: initial, revision: 1, lose: 0, fail: null as WriteApiError | null, sent: [] as string[] };
  const request = vi.fn(async (_path: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { expectedRevision: number; content: { markdown: string } };
    state.sent.push(body.content.markdown);
    if (state.fail) throw state.fail;
    if (body.expectedRevision !== state.revision) throw new WriteApiError("conflict", 409);
    state.markdown = body.content.markdown;
    state.revision += 1;
    if (state.lose > 0) { state.lose -= 1; throw new WriteApiError("unavailable", 0); }
    return { guide: { revision: state.revision } as unknown as WriteGuide };
  });
  return { state, request: request as unknown as <T>(path: string, init?: RequestInit) => Promise<T> };
}
const queueOn = (server: ReturnType<typeof fakeServer>, markdown: string) => createWriteSaveQueue("a", draft(markdown), draft(markdown), 1, () => undefined, () => undefined, server.request);

describe("the save queue does not send what the server already holds (#923)", () => {
  it("skips a save that is the same as the server's, so writing and undoing does not move the revision", async () => {
    const server = fakeServer("A");
    const queue = queueOn(server, "A");
    queue.update(draft("B"));
    queue.update(draft("A"));
    await expect(queue.flush()).resolves.toBe(true);
    expect(server.request).not.toHaveBeenCalled();
    expect(queue.state).toMatchObject({ phase: "saved", dirty: false, revision: 1 });
  });

  it("sends a change, and then skips going back to what it just saved", async () => {
    const server = fakeServer("A");
    const queue = queueOn(server, "A");
    queue.update(draft("B"));
    await queue.flush();
    expect(server.state).toMatchObject({ markdown: "B", revision: 2 });
    queue.update(draft("B"));
    await queue.flush();
    expect(server.request).toHaveBeenCalledTimes(1);
  });
});

describe("when the answer to a save is lost", () => {
  it("still sends the text written back to the old one: the server may hold the new one, and the stale revision then meets the conflict screen", async () => {
    const server = fakeServer("A");
    server.state.lose = 1; // B は保存されるが、返事が届かない
    const queue = queueOn(server, "A");
    queue.update(draft("B"));
    await expect(queue.flush()).resolves.toBe(false);
    expect(server.state).toMatchObject({ markdown: "B", revision: 2 });
    expect(queue.state).toMatchObject({ phase: "failed", dirty: true });
    queue.update(draft("A"));
    await expect(queue.retry()).resolves.toBe(false);
    // 「保存済み」と出して捨てない。古い版での送り直しは、競合になる。
    expect(server.request).toHaveBeenCalledTimes(2);
    expect(server.state.sent).toEqual(["B", "A"]);
    expect(queue.state).toMatchObject({ phase: "conflict", dirty: true });
  });

  it("when the first save did not reach the server either, the written-back text is sent and saved", async () => {
    const server = fakeServer("A");
    server.state.fail = new WriteApiError("unavailable", 0);
    const queue = queueOn(server, "A");
    queue.update(draft("B"));
    await expect(queue.flush()).resolves.toBe(false);
    server.state.fail = null;
    queue.update(draft("A"));
    await expect(queue.retry()).resolves.toBe(true);
    expect(server.state).toMatchObject({ markdown: "A", revision: 2 });
    expect(queue.state).toMatchObject({ phase: "saved", dirty: false });
  });

  it("when the server plainly refused (nothing was saved), going back to the old text needs no save", async () => {
    const server = fakeServer("A");
    server.state.fail = new WriteApiError("guide-link-unavailable", 422);
    const queue = queueOn(server, "A");
    queue.update(draft("B"));
    await expect(queue.flush()).resolves.toBe(false);
    queue.update(draft("A"));
    await expect(queue.retry()).resolves.toBe(true);
    expect(server.request).toHaveBeenCalledTimes(1);
    expect(queue.state).toMatchObject({ phase: "saved", dirty: false });
  });
});
