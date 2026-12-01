import { describe, expect, it } from "vitest";
import { approvalWindowHint, approvalPaymentNotice } from "./AdminBookingApprovals";

/** What the office is told about the time to pay (#888, Epic #883 decision B). Synthetic times. */
describe("the office screen's words about the time to pay", () => {
  it("say the time the server set, and nothing worked out here", () => {
    expect(approvalPaymentNotice("2026-11-02T01:00:00.000Z")).toBe("お支払いの期限は、遅くとも 2026/11/02 10:00 までです。");
    expect(approvalPaymentNotice("2026-11-02T01:00:00.000Z")).not.toMatch(/24|返事の期限/);
  });

  it("tell what an approval will give from the one definition of the window, and when it is shorter", () => {
    expect(approvalWindowHint()).toBe("承認すると、お支払いの期限は承認から24時間になります（体験の開始が近いときは、その分短くなります）。");
  });
});
