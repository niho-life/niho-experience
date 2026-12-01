import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BookingReturn } from "./BookingReturn";

vi.mock("next/link", () => ({ default: ({ href, children, className, ...rest }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className, ...rest }, children as string) }));

const render = (props: Parameters<typeof BookingReturn>[0]) => renderToStaticMarkup(createElement(BookingReturn, props)).replace(/<!-- -->/g, "").replace(/&#x27;/g, "'");

describe("the page after payment (#885)", () => {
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
});
