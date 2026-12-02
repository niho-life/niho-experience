import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BookingNeed } from "@/host/booking-needs";
import { HostBookingTodos } from "./HostBookingTodos";

const need = (patch: Partial<BookingNeed> = {}): BookingNeed => ({ key: "k", kind: "approval", bookingId: "bk-1", name: "Sofia Rossi", meta: "12月12日（土）18:00 ・ 大人2人", aside: { text: "あと 5 時間", tone: "warn" }, state: { label: "承認待ち", tone: "wait" }, action: { label: "内容を見る", href: null }, ...patch });
const render = (needs: readonly BookingNeed[], props: Partial<Parameters<typeof HostBookingTodos>[0]> = {}) =>
  renderToStaticMarkup(createElement(HostBookingTodos, { needs, bookingHref: (id) => `/host/bookings?booking=${id}`, leaf: true, ...props })).replace(/<!-- -->/g, "");

describe("要対応 (#838)", () => {
  it("is not drawn when nothing waits", () => {
    expect(render([])).toBe("");
  });

  it("counts the rows, names who and when, and opens the booking with a link: no 承認・返金・取消 button", () => {
    const html = render([need(), need({ key: "r", kind: "refund", bookingId: "bk-2", name: "Noah Kim", aside: null, state: { label: "要返金", tone: "wait" }, action: { label: "内容を見る", href: null } })]);
    expect(html).toContain("要対応");
    expect(html).toContain(">2<");
    expect(html).toContain("Sofia Rossi");
    expect(html).toContain("あと 5 時間");
    expect(html).toContain('href="/host/bookings?booking=bk-1"');
    expect(html).toContain('href="/host/bookings?booking=bk-2"');
    expect(html).not.toContain("<button");
    // The same button on every row, and the reason once (the pill), not again in the line under the name (#865).
    expect(html.match(/>内容を見る</g)).toHaveLength(2);
    expect(html.match(/>承認待ち</g)).toHaveLength(1);
    expect(html.match(/>要返金</g)).toHaveLength(1);
    expect(html.indexOf("Sofia Rossi")).toBeLessThan(html.indexOf("12月12日（土）18:00"));
  });

  it("makes only the first row's link leaf-colored, and none while a booking is open", () => {
    const two = [need(), need({ key: "b", bookingId: "bk-2" })];
    expect(render(two).match(/bg-leaf /g)).toHaveLength(1);
    expect(render(two, { leaf: false })).not.toContain("bg-leaf ");
  });

  it("keeps the payment review's way to its session, with the provider added", () => {
    const html = render([need({ key: "p", kind: "todo", bookingId: null, name: "確認待ちの支払いがあります", meta: "席は確保されていません", aside: null, action: { label: "この回を見る", href: "/host/bookings/session?date=2026-11-30" } })]);
    expect(html).toContain("確認待ちの支払いがあります");
    expect(html).toContain("席は確保されていません");
    expect(html).toContain("/host/bookings/session?date=2026-11-30");
    // The console keeps the host chosen (#964): its links do not name it.
    expect(html).not.toContain("providerId");
  });

  it("shows the 担当 below the rows and counts it", () => {
    const html = render([], { extra: createElement("p", null, "担当の募集"), count: 3 });
    expect(html).toContain("担当の募集");
    expect(html).toContain(">3<");
  });
});
