import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HostThread } from "@/host/types";

vi.mock("server-only", () => ({}));
vi.mock("@/host/actions", () => ({ draftReplyEnglish: vi.fn() }));

import { createMessageDraftStore, EMPTY_MESSAGE_DRAFT, type MessageDraftStore } from "./HostMessageDrafts";
import { HostMessageComposer } from "./HostMessageComposer";

/*
 * 送っている間に会話を移って戻ると、入力欄は作り直される（HostMessageThread が会話ごとに key を持つ）。
 * 作り直された入力欄が、下書きの store から「送信中・失敗・送れた」を描画だけで決めることを確かめる（#842）。
 */
const english: HostThread = { id: "th-en", experienceId: "walk", guest: "Emma Wilson", topic: null, booking: null, messages: [] };
const japanese: HostThread = { id: "th-ja", experienceId: "walk", guest: "山田 花子", topic: null, booking: null, guestLanguage: "ja", messages: [] };

const mount = (thread: HostThread, drafts: MessageDraftStore) => renderToStaticMarkup(createElement(HostMessageComposer, { thread, providerId: "sample-provider", drafts, onSend: async () => null }));
const textareas = (html: string) => [...html.matchAll(/<textarea\b[^>]*>([\s\S]*?)<\/textarea>/g)].map((match) => ({ tag: match[0], text: match[1] ?? "" }));

function begin(drafts: MessageDraftStore, threadId: string, draft: Partial<typeof EMPTY_MESSAGE_DRAFT>, commandId: string) {
  const payload = threadId === "th-ja" ? (draft.japanese ?? "").trim() : JSON.stringify([(draft.japanese ?? "").trim(), (draft.english ?? "").trim()]);
  const attempt = { payload, commandId };
  drafts.write(threadId, { ...EMPTY_MESSAGE_DRAFT, ...draft, attempt });
  expect(drafts.beginSend(threadId, attempt)).toBe(true);
  return attempt;
}

describe("送っている間に会話を移って戻ったとき（日本語で返す会話）", () => {
  const SENTENCE = "お待ちしています。当日はお気をつけてお越しください。";

  it("送信中：入力欄は書いた文を持ったまま、書き換えられず、送信中と分かる", () => {
    const drafts = createMessageDraftStore();
    begin(drafts, "th-ja", { japanese: SENTENCE }, "11111111-1111-4111-8111-111111111111");
    const html = mount(japanese, drafts);
    const [field] = textareas(html);
    expect(field?.text).toBe(SENTENCE);
    expect(field?.tag).toContain("readOnly");
    expect(html).toContain('aria-busy="true"');
  });

  it("送れた：再表示した入力欄に送った文は残らず、下書きでもなくなる。「送りました」は出さない", () => {
    const drafts = createMessageDraftStore();
    const attempt = begin(drafts, "th-ja", { japanese: SENTENCE }, "22222222-2222-4222-8222-222222222222");
    drafts.finishSend("th-ja", attempt.commandId, null);
    const html = mount(japanese, drafts);
    expect(textareas(html).map((field) => field.text)).toEqual([""]);
    expect(html).not.toContain(SENTENCE);
    expect(html).not.toContain("送りました");
    expect(drafts.has("th-ja")).toBe(false);
    expect(drafts.hasAny()).toBe(false);
    expect(drafts.read("th-ja")).toBeNull();
  });

  it("失敗：書きかけは残り、失敗の文を出す", () => {
    const drafts = createMessageDraftStore();
    const attempt = begin(drafts, "th-ja", { japanese: SENTENCE }, "33333333-3333-4333-8333-333333333333");
    drafts.finishSend("th-ja", attempt.commandId, "返信を送れませんでした。時間をおいて、もう一度お試しください。");
    const html = mount(japanese, drafts);
    expect(textareas(html)[0]?.text).toBe(SENTENCE);
    expect(html).toContain("返信を送れませんでした。時間をおいて、もう一度お試しください。");
    expect(html).toContain('role="alert"');
    expect(drafts.has("th-ja")).toBe(true);
    expect(drafts.read("th-ja")?.attempt?.commandId).toBe(attempt.commandId);
  });
});

describe("送っている間に会話を移って戻ったとき（英語で届ける会話）", () => {
  const JA = "駅から歩いて2分です。";
  const EN = "It is a two-minute walk from the station.";
  const draft = { japanese: JA, english: EN, madeFrom: JA };

  it("送信中：日本語・英語の案を持ったまま、書き換えられない", () => {
    const drafts = createMessageDraftStore();
    begin(drafts, "th-en", draft, "44444444-4444-4444-8444-444444444444");
    const html = mount(english, drafts);
    expect(textareas(html)[0]?.text).toBe(JA);
    expect(textareas(html)[0]?.tag).toContain("readOnly");
    expect(html).toContain(EN);
    expect(html).toContain('aria-busy="true"');
  });

  it("送れた：日本語も英語の案も残らず、英語を確かめる欄も出ない", () => {
    const drafts = createMessageDraftStore();
    const attempt = begin(drafts, "th-en", draft, "55555555-5555-4555-8555-555555555555");
    drafts.finishSend("th-en", attempt.commandId, null);
    const html = mount(english, drafts);
    expect(textareas(html).map((field) => field.text)).toEqual([""]);
    expect(html).not.toContain(JA);
    expect(html).not.toContain(EN);
    expect(html).not.toContain("に届く英語");
    expect(html).not.toContain("送りました");
    expect(drafts.hasAny()).toBe(false);
  });

  it("失敗：日本語も英語の案も残り、失敗の文を出す", () => {
    const drafts = createMessageDraftStore();
    const attempt = begin(drafts, "th-en", draft, "66666666-6666-4666-8666-666666666666");
    drafts.finishSend("th-en", attempt.commandId, "返信を送れませんでした。時間をおいて、もう一度お試しください。");
    const html = mount(english, drafts);
    expect(textareas(html)[0]?.text).toBe(JA);
    expect(html).toContain(EN);
    expect(html).toContain("返信を送れませんでした。時間をおいて、もう一度お試しください。");
    expect(drafts.has("th-en")).toBe(true);
  });
});
