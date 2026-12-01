import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createMessageDraftStore } from "./HostMessageDrafts";
import { HostMessageRow, type HostMessageRowProps } from "./HostMessageRow";

const base: HostMessageRowProps = {
  id: "thread-row-th-1",
  href: "/host/messages?thread=th-1",
  threadId: "th-1",
  drafts: createMessageDraftStore(),
  chosen: false,
  onOpen: vi.fn(),
  guest: "Emma Wilson",
  time: { at: "2026-12-01T13:20", label: "13:20" },
  preview: "駅から歩いて行けますか？",
  meta: "Kamakura Community Dinner with Locals · 12/5（土）予約",
  waiting: false,
};
const render = (overrides: Partial<HostMessageRowProps> = {}) => renderToStaticMarkup(createElement(HostMessageRow, { ...base, ...overrides }));

describe("メッセージ一覧の行（#842）", () => {
  it("リンクのまま、名前・時刻・最後の1文・種別を2行＋補助で出す", () => {
    const html = render();
    expect(html).toContain('href="/host/messages?thread=th-1"');
    expect(html).toContain('id="thread-row-th-1"');
    // 会話の移動で離脱確認を出さないための印。
    expect(html).toContain("data-messages-move");
    for (const text of ["Emma Wilson", "13:20", "駅から歩いて行けますか？", "Kamakura Community Dinner with Locals · 12/5（土）予約"]) expect(html).toContain(text);
    // 頭文字は56px。
    expect(html).toContain("size-14");
    expect(html).not.toContain("aria-current");
  });

  it("返信待ちは、点（装飾）と太字と読み上げの文で示し、返信待ちでなければ出さない", () => {
    const waiting = render({ waiting: true });
    expect(waiting).toContain('<span class="sr-only">返信待ち</span>');
    expect(waiting).toMatch(/<span aria-hidden="true" class="[^"]*rounded-full[^"]*bg-moss/);
    expect(waiting).toContain("font-strong");
    expect(render()).not.toContain("返信待ち");
  });

  it("選んだ会話は aria-current=page で示す", () => {
    expect(render({ chosen: true })).toContain('aria-current="page"');
  });

  it("旅行者のメールアドレス・電話番号の欄を持たない", () => {
    const html = render();
    expect(html).not.toMatch(/@|tel:|mailto:/);
  });
});
