import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PAYMENT_REVIEW_WAITING_TEXT, type BookingWaiting } from "@/host/booking-needs";
import { HostBookingWaiting } from "./HostBookingWaiting";

vi.mock("next/link", () => ({ default: ({ href, children, className, ...rest }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className, ...rest }, children as string) }));

const item = (patch: Partial<BookingWaiting> = {}): BookingWaiting => ({ key: "k", bookingId: "bk-1", name: "Léa Dubois", meta: "10月28日（水）18:00 ・ 大人1人", text: PAYMENT_REVIEW_WAITING_TEXT, href: null, ...patch });
const render = (waiting: readonly BookingWaiting[]) =>
  renderToStaticMarkup(createElement(HostBookingWaiting, { waiting, providerId: "sample-provider", bookingHref: (id) => `/host/bookings?booking=${id}` })).replace(/<!-- -->/g, "");

describe("進行中 (#865)", () => {
  it("is not drawn when nothing waits", () => {
    expect(render([])).toBe("");
  });

  it("says who, when and what is awaited, with a link to the booking and no button", () => {
    const html = render([item()]);
    expect(html).toContain("進行中");
    expect(html).toContain("Léa Dubois");
    expect(html).toContain("10月28日（水）18:00 ・ 大人1人");
    expect(html).toContain("NIHO サポートが支払いを確認します。席はまだ確保されていません。ここですることはありません");
    expect(html).toContain('href="/host/bookings?booking=bk-1"');
    expect(html).toContain(">内容を見る<");
    expect(html).not.toContain("<button");
    // Not a 要対応: it asks nothing of the host, so it is neither named nor styled as one.
    expect(html).not.toContain("要対応");
    expect(html).not.toContain("bg-leaf ");
  });

  it("leads a session-wide line to its session, with the provider added", () => {
    const html = render([item({ bookingId: null, name: "確認待ちの支払いがあります", href: "/host/bookings/session?date=2026-11-30" })]);
    expect(html).toContain("/host/bookings/session?date=2026-11-30&amp;providerId=sample-provider");
  });

  it("counts the lines", () => {
    expect(render([item(), item({ key: "b", bookingId: "bk-2", name: "Noah Kim" })])).toContain(">2<");
  });
});
