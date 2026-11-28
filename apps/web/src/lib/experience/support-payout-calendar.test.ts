import { describe, expect, it } from "vitest";
import { supportPayoutSchedule } from "./support-payout-calendar";

describe("NIHOサポートの銀行営業日", () => {
  it("brings the bank target and payout forward for the weekend and a national holiday", () => {
    expect(supportPayoutSchedule("2026-07-01")).toEqual({
      dueOn: "2026-08-15",
      bankTargetOn: "2026-08-14",
      payoutFrom: "2026-08-07",
      transferFrom: "2026-08-06",
    });
  });

  it("brings the January processing dates forward around the public holiday", () => {
    expect(supportPayoutSchedule("2026-12-01")).toEqual({
      dueOn: "2027-01-15",
      bankTargetOn: "2027-01-15",
      payoutFrom: "2027-01-08",
      transferFrom: "2027-01-07",
    });
  });

  it("requires the published holiday calendar for the payment year", () => {
    expect(supportPayoutSchedule("2027-12-01")).toBeNull();
  });
});
