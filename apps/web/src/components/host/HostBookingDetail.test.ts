import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MOCK_KITCHEN_BOOKINGS, MOCK_TODAY } from "@/host/mock/bookings";
import type { HostBooking } from "@/host/types";
import { HostBookingDetail, type HostBookingDetailProps } from "./HostBookingDetail";

vi.mock("next/link", () => ({ default: ({ href, children, className, ...rest }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className, ...rest }, children as string) }));

const byId = (id: string): HostBooking => MOCK_KITCHEN_BOOKINGS.find((booking) => booking.id === id)!;
const props = (booking: HostBooking, patch: Partial<HostBookingDetailProps> = {}): HostBookingDetailProps => ({
  booking, experienceTitle: "Kamakura Community Dinner with Locals", today: MOCK_TODAY, headingId: "booking-detail-heading", notice: "", conversation: null, providerId: "sample-provider",
  supportPreview: false, supportHistoryEnabled: false, feeSummaryEnabled: false, translateEnabled: false, onApprove: () => undefined, onDecline: () => undefined, onCancel: () => undefined, ...patch,
});
const render = (booking: HostBooking, patch: Partial<HostBookingDetailProps> = {}) => renderToStaticMarkup(createElement(HostBookingDetail, props(booking, patch))).replace(/<!-- -->/g, "");

describe("a booking's detail (#838)", () => {
  it("puts what the guest wrote first, whole, and does not repeat it in 申込内容", () => {
    const html = render(byId("bk-2041"));
    expect(html.indexOf("申込時のメモと回答")).toBeGreaterThan(-1);
    expect(html.indexOf("申込時のメモと回答")).toBeLessThan(html.indexOf("申込内容"));
    expect(html).toContain("It is our anniversary that evening!");
    expect(html).toContain("One of us is vegetarian.");
    // Once, in the card: the rows of 申込内容 leave out 申込メモ and 回答.
    expect(html.match(/It is our anniversary/g)).toHaveLength(1);
    expect(html).not.toContain(">申込メモ<");
    expect(html).not.toContain("line-clamp");
  });

  it("says nothing of a memo when the guest wrote none", () => {
    expect(render({ ...byId("bk-2038"), note: "", answers: [] })).not.toContain("申込時のメモ");
  });

  it("opens with who, when and the state, then the way to the guest, ahead of the facts", () => {
    const html = render(byId("bk-2038"), { conversation: { href: "/host/messages?booking=bk-2038", last: null, lastUnknown: true } });
    // The name is the panel's title, so the section carries it as its name (one line of state and day under it), with no heading of its own.
    expect(html).toContain('<section aria-label="Emma Larsson" id="booking-detail-heading" tabindex="-1"');
    expect(html).not.toContain("<h2");
    expect(html).not.toContain("予約者とのやりとりは、メッセージで読み書きできます。");
    expect(html.indexOf("メッセージを開く")).toBeLessThan(html.indexOf("申込内容"));
    expect(html).toContain('href="/host/messages?booking=bk-2038"');
  });

  it("keeps 承認する and お断りする for a request, with the deadline, and leaf-colors only 承認する", () => {
    const html = render(byId("bk-2041"), { conversation: { href: "/host/messages?booking=bk-2041", last: null, lastUnknown: true } });
    expect(html).toContain("承認期限");
    expect(html).toContain("承認する");
    expect(html).toContain("お断りする");
    expect(html.match(/bg-leaf /g)).toHaveLength(1);
  });

  it("keeps the irreversible entries to the states that allow them", () => {
    expect(render(byId("bk-2038"))).toContain("取り消して返金する");
    expect(render(byId("bk-2041"))).not.toContain("取り消して返金する");
    const cancelled = MOCK_KITCHEN_BOOKINGS.find((booking) => booking.status === "cancelled")!;
    expect(render(cancelled)).not.toContain("取り消して返金する");
    expect(render(cancelled)).not.toContain("承認する");
  });
});
