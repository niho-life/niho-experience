import { describe, expect, it } from "vitest";
import { consentSummary } from "./publication-consent-summary";

const terms = (over: Record<string, string> = {}) => ({ cancellationPolicy: "FREE_UNTIL_24H" as const, cancellationWindowValue: "", cancellationWindowUnit: "HOURS" as const, cancellationRefundPercent: "", ...over });

describe("同意する内容の要約 (#891)", () => {
  it("names the plan, the rate and the cancellation rule as the traveler reads it, with the terms of that plan", () => {
    expect(consentSummary({ plan: { plan: "NIHO_SUPPORT_15", feeBasisPoints: 1500 }, terms: terms() })).toEqual({
      lines: ["売り方：NIHOサポート 15%", "料率：15%（決済手数料こみ）", "取消条件：開始24時間前までキャンセル無料"],
      termsHref: "/host/terms/sales/niho-support",
    });
    expect(consentSummary({ plan: { plan: "INDEPENDENT_10", feeBasisPoints: 1000 }, terms: terms({ cancellationPolicy: "NONE" }) })).toEqual({
      lines: ["売り方：独立販売 10%", "料率：10%（決済手数料こみ）", "取消条件：返金不可"],
      termsHref: "/host/terms/sales/independent",
    });
  });

  it("reads a custom rule the way the traveler does", () => {
    const summary = consentSummary({ plan: { plan: "NIHO_SUPPORT_15", feeBasisPoints: 1500 }, terms: terms({ cancellationPolicy: "CUSTOM", cancellationWindowValue: "2", cancellationWindowUnit: "DAYS", cancellationRefundPercent: "50" }) });
    expect(summary.lines.at(-1)).toBe("取消条件：2880分前までの取消で50％返金");
  });

  it("for a previous contract says no plan name and no 「決済手数料こみ」, and links to the general terms; it leaves out what is not known", () => {
    expect(consentSummary({ plan: { plan: "MANAGED_20", feeBasisPoints: 2000 }, terms: terms() })).toEqual({ lines: ["料率：20%", "取消条件：開始24時間前までキャンセル無料"], termsHref: "/host/terms" });
    expect(consentSummary({ plan: null, terms: terms({ cancellationPolicy: "" as never }) })).toEqual({ lines: [], termsHref: "/host/terms" });
  });
});
