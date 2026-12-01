import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BookingReturn } from "./BookingReturn";

vi.mock("next/link", () => ({ default: ({ href, children, className, ...rest }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className, ...rest }, children as string) }));

const render = (props: Parameters<typeof BookingReturn>[0]) => renderToStaticMarkup(createElement(BookingReturn, props)).replace(/<!-- -->/g, "").replace(/&#x27;/g, "'");

describe("the page after payment (#885, guest-airy-v1 7)", () => {
  it("promises the meeting details once, the same words as the booking page and the email, and sends the guest who got no email to the page that sends a link", () => {
    const en = render({ type: null, showReview: false });
    expect(en).toContain("Once your booking is confirmed, the meeting details are on your booking page. We also email them 24 hours before the start (right away for a booking made closer than that).");
    expect(en).toContain('href="/bookings"');
    expect(en).not.toContain('href="/help"');
    const ja = render({ type: null, showReview: false, locale: "ja" });
    expect(ja).toContain("ご予約が確定すると、集合場所のご案内が予約ページに出ます。開始の24時間前にメールでもお送りします（直前のご予約は、すぐお送りします）。");
    // The Japanese page opens the Japanese find page: there is no /ja twin, so the language is in the query.
    expect(ja).toContain('href="/bookings?lang=ja"');
    expect(ja).not.toContain('href="/ja/help"');
  });

  it("is three lines in the mock's order: the email, where to meet, a question; one main button; and never says confirmed or paid", () => {
    for (const locale of ["en", "ja"] as const) {
      const html = render({ type: "instant", showReview: false, locale });
      const order = (locale === "ja" ? ["確認メールをご確認ください", "集合場所のご案内", "ご質問は"] : ["Check your email", "Where to meet", "A question?"]).map((title) => html.indexOf(title));
      expect(order.every((at) => at > 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(html.match(/<li class="flex gap-4">/g)).toHaveLength(3);
      expect(html).not.toMatch(/you're booked|booking confirmed|payment (was )?(successful|received|complete)|have booked|ご予約が確定しました|お支払いが完了しました/i);
    }
    expect(render({ type: "instant", showReview: true }).match(/<li class="flex gap-4">/g)).toHaveLength(4);
  });

  it("offers a new link only where there can be a booking page, and says where to write for a wrong address, with no personal detail in the link", () => {
    const paid = render({ type: "instant", showReview: false });
    expect(paid).toContain("Nothing after a few minutes? Send a link again");
    for (const type of ["approval", "managed-request"] as const) expect(render({ type, showReview: false })).not.toContain("Send a link again");
    expect(paid).toContain("If you may have typed the wrong email address, write to us with the experience, the date and the address you meant:");
    expect(paid).toContain('href="mailto:info@niho.life?subject=NIHO%20Travel%3A%20wrong%20email%20address"');
    const ja = render({ type: "instant", showReview: false, locale: "ja" });
    expect(ja).toContain("体験名・日付・正しいメールアドレスを書いて、");
    expect(ja).toContain("NIHOに問い合わせてください");
    expect(ja).not.toContain("Nothing after");
  });

  it("says an approval request is not confirmed yet, and what the guest gets within 24 hours without promising an answer", () => {
    const managed = render({ type: "managed-request", showReview: false });
    expect(managed).toContain("Your booking isn’t confirmed yet.");
    expect(managed).toContain("within 24 hours another email: NIHO support’s answer, or that the request has ended.");
    expect(render({ type: "approval", showReview: false })).toContain("Your booking isn’t confirmed yet. You are charged only if the host accepts.");
    expect(render({ type: "managed-request", showReview: false, locale: "ja" })).toContain("24時間以内に、NIHO事務局の返事か、リクエストが終了したことを、メールでお知らせします。");
    expect(render({ type: "approval", showReview: false, locale: "ja" })).toContain("ご予約は、まだ確定していません。");
  });

  it("before an approval there is no booking to find: no button for it, one main button to browse, and one name for NIHO's side", () => {
    for (const type of ["approval", "managed-request"] as const) {
      for (const locale of ["en", "ja"] as const) {
        const html = render({ type, showReview: false, locale });
        expect(html).not.toContain("Find your booking");
        expect(html).not.toContain("ご予約を確認する");
        expect(html).not.toContain(locale === "ja" ? 'href="/bookings?lang=ja"' : 'href="/bookings"');
        // The one button left is the main one.
        expect(html.match(/bg-leaf /g)).toHaveLength(1);
      }
    }
    // A booking that is paid keeps its two buttons: find it (main) and browse.
    expect(render({ type: "instant", showReview: false })).toContain("Find your booking");
    // NIHO's side is "NIHO support" / "NIHO事務局" and nothing else: no bare "NIHO" actor, no bare "事務局".
    const en = render({ type: "managed-request", showReview: false });
    expect(en).toContain("NIHO support will review your request");
    expect(en).toContain("Wait for an email from NIHO support");
    expect(en).not.toMatch(/NIHO(’s| will| approves)/);
    const ja = render({ type: "managed-request", showReview: false, locale: "ja" });
    expect(ja).toContain("NIHO事務局からのメールをお待ちください");
    expect(ja.replace(/NIHO事務局/g, "")).not.toContain("事務局");
  });
});

describe("the answer when a booking cannot be cancelled from the page (#885)", () => {
  it("says nothing was cancelled or refunded, why it may be so, and what to do, in both languages", async () => {
    const { notCancellableWords } = await import("./BookingCancel");
    const en = notCancellableWords(false);
    expect(en.title).toBe("This booking can't be cancelled from here");
    expect(en.body).toContain("It may already be cancelled, or it may already be with NIHO support. Nothing was cancelled or refunded by this.");
    expect(en.action).toBe("Show the current state");
    const ja = notCancellableWords(true);
    expect(ja.body).toContain("この操作では、キャンセルも返金もされていません。");
    expect(ja.title).toBe("ここからはキャンセルできない状態です");
  });
});

describe("the cancel box where the answer was lost (#885)", () => {
  it("looks again as its main button, retries with the same command, and never says the booking is kept", async () => {
    const { boxButtonWords } = await import("./BookingCancel");
    expect(boxButtonWords(false, false)).toEqual({ main: "Keep my booking", retry: null });
    expect(boxButtonWords(false, true)).toEqual({ main: "Check again", retry: "Try again" });
    expect(boxButtonWords(true, false)).toEqual({ main: "予約を残す", retry: null });
    expect(boxButtonWords(true, true)).toEqual({ main: "もう一度確かめる", retry: "もう一度送る" });
    for (const ja of [false, true]) expect(JSON.stringify(boxButtonWords(ja, true))).not.toMatch(/Keep|残す/);
  });
});

describe("a free booking promises no day-before email (#885)", () => {
  it("says the host sends the meeting details, in both languages, and the paid page keeps the 24-hour promise", () => {
    const free = render({ type: "instant", showReview: false, freeBooking: true });
    expect(free).toContain("Your host will send you the meeting details before the day.");
    expect(free).not.toContain("24 hours before the start");
    const ja = render({ type: "instant", showReview: false, freeBooking: true, locale: "ja" });
    expect(ja).toContain("集合場所のご案内は、ホストから開催前にお届けします。");
    expect(ja).not.toContain("開始の24時間前");
    expect(render({ type: "instant", showReview: false })).toContain("We also email them 24 hours before the start");
  });
});
