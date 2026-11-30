import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HostBookingTodos } from "./HostBookingTodos";

describe("booking actions moved from the former home (#803)", () => {
  it("keeps the payment review message and links to the selected provider's session", () => {
    const html = renderToStaticMarkup(createElement(HostBookingTodos, {
      providerId: "sample-provider",
      onApprove: () => undefined,
      todos: [{
        key: "payment",
        title: "確認待ちの支払いがあります",
        detail: "席は確保されていません",
        status: null,
        aside: null,
        approval: null,
        action: { label: "この回を見る", href: "/host/bookings/session?date=2026-11-30", primary: false },
      }],
    }));
    expect(html).toContain("確認待ちの支払いがあります");
    expect(html).toContain("席は確保されていません");
    expect(html).toContain("/host/bookings/session?date=2026-11-30&amp;providerId=sample-provider");
  });
});
