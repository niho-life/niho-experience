import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HostThread } from "@/host/types";

const state = vi.hoisted(() => ({ query: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(state.query) }));
const actions = vi.hoisted(() => ({ openGuestQuestionThread: vi.fn(), loadMoreGuestQuestionThreads: vi.fn(), sendGuestQuestionReply: vi.fn(), draftReplyEnglish: vi.fn() }));
vi.mock("@/host/actions", () => actions);
vi.mock("@/host/guest-question-resolution-action", () => ({ resolveGuestQuestionThread: vi.fn() }));

import { HostMessages, type HostMessagesProps } from "./HostMessages";

const guest = (id: string, at: string) => ({ id, from: "guest" as const, at, original: "Hello", language: "en", translation: "こんにちは", viaEmail: false });
const threads: HostThread[] = [
  { id: "th-1", experienceId: "walk", guest: "Emma Wilson", topic: "子ども", booking: null, messages: [guest("m1", "2026-12-01T10:00")] },
  { id: "th-2", experienceId: "walk", guest: "Jiwoo Han", topic: null, booking: null, messages: [guest("m2", "2026-11-30T09:00")] },
];
const props: HostMessagesProps = {
  threads, newThread: null, experiences: [{ id: "walk", title: "Kamakura Community Dinner with Locals" }], today: "2026-12-01", now: "2026-12-01T12:00",
  linkProviderId: null, providerId: "sample-provider", live: { loaded: [], nextCursor: null },
};
const render = (query: string) => {
  state.query = query;
  return renderToStaticMarkup(createElement(HostMessages, props));
};

beforeEach(() => { state.query = ""; vi.clearAllMocks(); });

describe("メッセージ：選ぶまでどの会話も開かない（#842、開くと既読になる）", () => {
  it("何も選んでいない一覧は、右側を「会話を選んでください」にし、会話も入力欄も描かない", () => {
    const html = render("");
    expect(html).toContain("会話を選んでください");
    expect(html).not.toContain("<form");
    expect(html).not.toMatch(/data-message=/);
    expect(html).not.toMatch(/aria-label="[^"]*(さんの質問|さんとの連絡)"/);
    // 一覧は全件、どれも選んでいない。
    expect(html).toContain("Emma Wilson");
    expect(html).toContain("Jiwoo Han");
    expect(html).not.toContain('aria-current="page"');
  });

  it("URL で会話が決まっていれば、その会話を描く（先頭ではなく指定の会話）", () => {
    const html = render("thread=th-2");
    expect(html).toContain('aria-label="Jiwoo Han さんの質問"');
    expect(html).not.toContain('aria-label="Emma Wilson さんの質問"');
    expect(html).not.toContain("会話を選んでください");
  });

  it("描いただけでは、既読にするサーバー処理を呼ばない（効果は描画の後で、選んだ会話にだけ向く）", () => {
    render("");
    render("thread=th-1");
    expect(actions.openGuestQuestionThread).not.toHaveBeenCalled();
  });

  it("絞り込みは、すべて・返信待ち・終了の3つで、返信待ちに件数が付く", () => {
    const html = render("");
    expect(html).toMatch(/<div role="group" aria-label="絞り込み"/);
    for (const label of ["すべて", "返信待ち", "終了"]) expect(html).toContain(label);
    expect(html).toMatch(/返信待ち<span[^>]*>2<\/span>/);
  });
});

describe("メッセージの絞り込みと対応済み（#869）", () => {
  it("絞り込みは、すべて・返信待ち・終了の3つ（#786）。対応済みは絞り込みにしない", () => {
    const html = render("");
    const group = html.match(/<div role="group" aria-label="絞り込み"[\s\S]*?<\/div>/)?.[0] ?? "";
    expect((group.match(/<button/g) ?? []).length).toBe(3);
    for (const label of ["すべて", "返信待ち", "終了"]) expect(group).toContain(label);
    expect(group).not.toContain("対応済み");
  });

  it("返信せずに閉じた会話は、「すべて」の中で、行の先頭の「対応済み」で見分けられる", () => {
    state.query = "";
    const resolved = { ...threads[1]!, needsReply: false };
    const html = renderToStaticMarkup(createElement(HostMessages, { ...props, threads: [threads[0]!, resolved] }));
    expect(html).toContain("対応済み · ");
    expect(html.match(/対応済み · /g)).toHaveLength(1);
  });
});
