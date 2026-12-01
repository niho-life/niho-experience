import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HostConversationExperience, HostThread } from "@/host/types";

vi.mock("server-only", () => ({}));
vi.mock("@/host/actions", () => ({ draftReplyEnglish: vi.fn() }));

import { createMessageDraftStore } from "./HostMessageDrafts";
import { HostMessageThread } from "./HostMessageThread";

const experience: HostConversationExperience = { id: "walk", title: "Kamakura Community Dinner with Locals", coverUrl: "/pilot/community-dinner/01-long-table.webp", href: "/ja/experiences/community-dinner" };
const guestMessage = { id: "m1", from: "guest" as const, at: "2026-12-01T13:20", original: "Can I walk from the station?", language: "en", translation: "駅から歩いて行けますか？", viaEmail: false };
const booked: HostThread = { id: "th-1", experienceId: "walk", guest: "Emma Wilson", topic: null, booking: { id: "00000000-0000-4000-8000-00000000b101", date: "2026-12-05", start: "18:00", guests: 2, site: true }, messages: [guestMessage] };

function render(thread: HostThread, extra: { loading?: { failed: string | null; onRetry?: () => void } | null } = {}) {
  return renderToStaticMarkup(createElement(HostMessageThread, {
    thread, experience, today: "2026-12-01", headingId: "thread-heading", backHref: "/host/messages", linkProviderId: null, providerId: "sample-provider",
    drafts: createMessageDraftStore(), onSend: async () => null, onResolve: async () => ({ ok: true as const, message: "対応済みにしました", changed: false }), ...extra,
  }));
}

describe("会話の右の列（#842）", () => {
  it("予約の会話は、写真つきの要約（日時・人数・状態）と「予約を見る」を出す", () => {
    const html = render(booked);
    expect(html).toContain('aria-label="予約の内容"');
    expect(html).toContain('src="/pilot/community-dinner/01-long-table.webp"');
    for (const text of ["日時", "12/5（土）18:00", "人数", "2名", "予約", "これから"]) expect(html).toContain(text);
    expect(html).not.toContain("予約あり");
    expect(html).toMatch(/<a [^>]*href="\/host\/bookings\?booking=00000000-0000-4000-8000-00000000b101"[^>]*>予約を見る<\/a>/);
  });

  it("対応済みにする・原文で表示・NIHOに問い合わせを、列に必ず残す（返信待ちのとき）", () => {
    const html = render(booked);
    expect(html).toContain("対応済みにする");
    expect(html).toContain("原文で表示");
    expect(html).toMatch(/role="switch"/);
    expect(html).toMatch(/<a [^>]*href="mailto:info@niho\.life\?subject=[^"]*"[^>]*>NIHOに問い合わせ/);
    // 予約の会話は、予約番号だけを本文に入れる（#864）。
    expect(decodeURIComponent(html.match(/href="(mailto:[^"]+)"/)?.[1] ?? "")).toContain("body=予約番号: 00000000-0000-4000-8000-00000000b101");
  });

  it("対応済みにするは、返信待ちでないとき・読み込み中は出さない", () => {
    const answered: HostThread = { ...booked, messages: [guestMessage, { id: "m2", from: "host", at: "2026-12-01T13:24", japanese: "はい。", english: "Yes.", status: "sent" }] };
    expect(render(answered)).not.toContain("対応済みにする");
    expect(render(booked, { loading: { failed: null } })).not.toContain("対応済みにする");
  });

  it("予約前の質問は要約を持たず、何についてかと体験ページだけ。終了した予約は理由を残す", () => {
    const question: HostThread = { id: "th-2", experienceId: "walk", guest: "Emma Wilson", topic: "子ども", booking: null, messages: [guestMessage] };
    const html = render(question);
    expect(html).not.toContain('aria-label="予約の内容"');
    expect(html).not.toContain("予約を見る");
    expect(html).toContain("予約前の質問 · 子ども");
    expect(html).toContain("体験ページを見る");

    const closed: HostThread = { ...booked, booking: { ...booked.booking!, closed: true } };
    const closedHtml = render(closed);
    expect(closedHtml).toContain("この会話は終了しました");
    expect(closedHtml).toContain("この予約にはメッセージを送れません");
    expect(closedHtml).toContain("終了");
  });

  it("旅行者のメールアドレス・電話番号を出さない", () => {
    // NIHO への問い合わせ先（info@niho.life）は旅行者のものではないので、除いて確かめる。
    const html = render(booked).replaceAll("info@niho.life", "");
    expect(html.includes("tel:")).toBe(false);
    expect(/[\w.+-]+@[\w-]+\.[\w.-]+/.test(html)).toBe(false);
  });
});

describe("会話を開けなかったとき・対応済み・相手の言語（#869）", () => {
  it("開けなかった会話は、理由と「読み直す」（共有の読み直し）を出す（文だけで終わらせない）。読み込み中・正常なときは出さない", () => {
    const failed = render(booked, { loading: { failed: "やりとりを読み込めませんでした。時間をおいて、もう一度お試しください。", onRetry: () => undefined } });
    expect(failed).toContain('role="alert"');
    expect(failed).toMatch(/<button type="button"[^>]*>読み直す<\/button>/);
    expect(render(booked, { loading: { failed: null, onRetry: () => undefined } })).not.toContain("読み直す");
    expect(render(booked)).not.toContain("読み直す");
  });

  it("対応済みにする：押す前に、返信せず閉じることだけを短く言う（戻り方は確認の文が言う）", () => {
    const html = render(booked);
    expect(html).toContain("返信せずに閉じます。");
    expect(html).not.toContain("返信せずに閉じます。新しいメッセージ");
  });

  it("対応済みの会話は、「対応済み」と戻り方を出し、もう一度は押せない。見出しの下にも出す", () => {
    const resolved: HostThread = { ...booked, needsReply: false, resolvedGuestMessageId: "m1" };
    const html = render(resolved);
    expect(html).toContain("対応済み");
    expect(html).toContain("返信せずに閉じた会話です。新しいメッセージが届くと、返信待ちに戻ります。");
    expect(html).not.toContain(">対応済みにする<");
    expect(html).toMatch(/対応済み · [^<]*<\/span>/);
  });

  it("会話の人の言語：日本語の旅行者は「日本語」、英語は「英語」。「外国語」とは書かない", () => {
    expect(render({ ...booked, guestLanguage: "ja" })).toContain("予約者 · 日本語");
    expect(render(booked)).toContain("予約者 · 英語");
    expect(render({ ...booked, guestLanguage: "ja" })).not.toContain("外国語");
  });
});
