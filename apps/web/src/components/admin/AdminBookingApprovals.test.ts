import { describe, expect, it } from "vitest";
import { approvalPaymentNotice } from "./AdminBookingApprovals";

/** What the office is told about the time to pay when it approves (#888, Epic #883 decision B). Synthetic times. */
describe("the approval's words about the time to pay", () => {
  it("say a day from the approval, and the latest time when the route knows the end of the window", () => {
    expect(approvalPaymentNotice(undefined)).toBe("お支払いの期限は、承認から24時間です。");
    const notice = approvalPaymentNotice("2026-11-02T01:00:00.000Z");
    expect(notice).toContain("承認から24時間");
    expect(notice).toContain("体験の開始が近いときは、その分短くなります");
    expect(notice).toContain("遅くとも 2026/11/02 10:00 までです。");
  });

  it("never call the time to pay the reply deadline, or the other way round", () => {
    expect(approvalPaymentNotice("2026-11-02T01:00:00.000Z")).not.toContain("返事の期限");
  });
});
