import { describe, expect, it } from "vitest";
import { salesPlanConfirmCopy, salesPlanNeedsConfirm } from "./publication-sales-confirm";

describe("販売プランの切替の前の確認（#867）", () => {
  it("asks only when the plan changes: not for a resumed switch, new terms of the same plan, or a retry of the same command", () => {
    expect(salesPlanNeedsConfirm("choose", false)).toBe(true);
    expect(salesPlanNeedsConfirm("switch", false)).toBe(true);
    expect(salesPlanNeedsConfirm("reconsent", false)).toBe(false);
    expect(salesPlanNeedsConfirm("resume", false)).toBe(false);
    expect(salesPlanNeedsConfirm(null, false)).toBe(false);
    expect(salesPlanNeedsConfirm("switch", true)).toBe(false);
  });

  it("says who sells, the rate, who bears a refund, and that bookings stay stopped, for 独立 10%", () => {
    const copy = salesPlanConfirmCopy("independent", "switch", "鎌倉の家");
    expect(copy.title).toBe("販売プランを「独立 10%（自分の Stripe で販売）」に切り替えますか？");
    const text = copy.points.join("\n");
    expect(text).toContain("販売者：あなた（鎌倉の家）");
    expect(text).toContain("10%");
    expect(text).toContain("損失は、あなたの負担");
    expect(text).toContain("予約の受付は止まったまま");
    expect(text).toContain("自分で受付を再開するまで、新しい予約は入りません");
    expect(text).toContain("受け付け済みの予約と決済の記録は、元の条件のまま残ります");
    expect(copy.confirm).toBe("切り替える");
  });

  it("says who sells, the rate, who bears a refund, and that bookings stay stopped, for NIHOサポート 15%", () => {
    const copy = salesPlanConfirmCopy("niho-support", "switch", "NIHO Travel");
    expect(copy.title).toBe("販売プランを「NIHOサポート 15%」に切り替えますか？");
    const text = copy.points.join("\n");
    expect(text).toContain("販売者：NIHO Travelです");
    expect(text).toContain("15%");
    expect(text).toContain("NIHO 事務局が判断し、対応します");
    expect(text).toContain("返金した分は、報酬から差し引かれます");
    expect(text).toContain("体験を開催した月の翌月15日に、ホストごとにまとめて支払います");
    expect(text).not.toContain("前月");
    expect(text).toContain("予約の受付は止まったまま");
  });

  it("a first choice says the booking is started later by the host, not that it stays stopped", () => {
    for (const plan of ["independent", "niho-support"] as const) {
      const copy = salesPlanConfirmCopy(plan, "choose", "販売者");
      const text = copy.points.join("\n");
      expect(copy.title).toContain("にしますか？");
      expect(text).toContain("このあと公開の手順から自分で始めます");
      expect(text).not.toContain("止まったまま");
      expect(copy.points).toHaveLength(4);
      expect(copy.confirm).toBe("このプランにする");
    }
  });

  it("uses no internal words", () => {
    for (const plan of ["independent", "niho-support"] as const) for (const change of ["choose", "switch"] as const) {
      const copy = salesPlanConfirmCopy(plan, change, "x");
      expect([copy.title, copy.description, ...copy.points].join("\n")).not.toMatch(/version|版 \d|スナップショット|Experience|Host画面|OWNER/);
    }
  });
});
