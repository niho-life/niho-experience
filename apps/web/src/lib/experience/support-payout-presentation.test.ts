import { describe, expect, it } from "vitest";
import type { HostSupportPayoutMonth } from "@niho-experience/experience-store";
import { supportPayoutPresentation, supportYen } from "./support-payout-presentation";

const month = (over: Partial<HostSupportPayoutMonth> = {}): HostSupportPayoutMonth => ({
  id: "00000000-0000-4000-8000-000000000744", providerId: "provider-744", payoutMonth: "2026-11-01", dueOn: "2026-12-15", currency: "JPY",
  status: "COMMANDED", exceptions: [], version: 2, calculatedAtUtc: "2026-12-01T01:00:00.000Z", bookingCount: 1,
  capturedYen: 10_000, refundedYen: 0, lostDisputeYen: 0, confirmedYen: 10_000, nihoYen: 1_500, hostYen: 8_500,
  lines: [], drift: [], transfer: { status: "TRANSFERRED", payoutStatus: null, payoutArrivedAtUtc: null }, ...over,
});

describe("NIHOサポート月次報酬の日本語表示", () => {
  it("JPYを明記し、Transfer済みを銀行入金済みとは表示しない", () => {
    expect(supportYen(8_500)).toBe("8,500円（JPY）");
    expect(supportPayoutPresentation(month())).toMatchObject({ statusLabel: "送金指示済み", transferLabel: "Stripe Transfer 済み", bankLabel: "銀行入金 未記録" });
    expect(supportPayoutPresentation(month({ transfer: { status: "TRANSFERRED", payoutStatus: "PAID", payoutArrivedAtUtc: null } }))).toMatchObject({ statusLabel: "送金指示済み", bankLabel: "Stripe送金完了（銀行着金未確認）" });
    expect(supportPayoutPresentation(month({ transfer: { status: "TRANSFERRED", payoutStatus: "PAID", payoutArrivedAtUtc: "2026-12-16T01:00:00.000Z" } }))).toMatchObject({ statusLabel: "銀行着金確認済み", bankLabel: "銀行着金確認済み" });
  });

  it("開催中と確定後差分を要確認として説明する", () => {
    expect(supportPayoutPresentation(month({ status: "NEEDS_ATTENTION", exceptions: ["OCCURRENCE_IN_PROGRESS"], transfer: null })).attention).toContain("開催終了を待っています");
    expect(supportPayoutPresentation(month({ drift: ["booking-1"] })).attention[0]).toContain("自動相殺しません");
  });
});
