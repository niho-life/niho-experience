import { describe, expect, it } from "vitest";
import { salesPlanCards } from "@/components/host/sales-plan-compare";
import { HOST_RECRUIT } from "./host-recruit";
import { USAGE_PAGE } from "./ja-service-copy";
import { INDEPENDENT_EXAMPLE_YEN, INDEPENDENT_RATE, NIHO_SUPPORT_EXAMPLE_YEN, NIHO_SUPPORT_PAYOUT_TIMING, NIHO_SUPPORT_RATE, SALES_PLAN_BASIS_POINTS } from "./sales-plan-facts";

/* 数字と言葉の出どころは1か所（#891）：ホスト募集のページ・日本語の案内・ホスト画面の2枚の表が、同じ値を出す。 */
describe("販売プランの数字と言葉", () => {
  it("料率と1万円の手取りと報酬が届く日", () => {
    expect(SALES_PLAN_BASIS_POINTS).toEqual({ support: 1500, independent: 1000 });
    expect([NIHO_SUPPORT_RATE, INDEPENDENT_RATE]).toEqual(["15%", "10%"]);
    expect([NIHO_SUPPORT_EXAMPLE_YEN, INDEPENDENT_EXAMPLE_YEN]).toEqual([8_500, 9_000]);
    expect(NIHO_SUPPORT_PAYOUT_TIMING).toBe("開催した月の翌月15日");
  });

  it("ホスト募集のページ（日英）と、ホスト画面の2枚の表は、同じ手取りと報酬が届く日を出す", () => {
    expect(HOST_RECRUIT.ja.compare.exampleSupport).toBe("8,500円を受け取る");
    expect(HOST_RECRUIT.ja.compare.exampleIndependent).toBe("9,000円を受け取る");
    expect(HOST_RECRUIT.en.compare.exampleSupport).toBe("You receive ¥8,500");
    expect(HOST_RECRUIT.en.compare.exampleIndependent).toBe("You receive ¥9,000");
    expect(HOST_RECRUIT.ja.compare.rows.find((row) => row.label === "お金が届く日")?.support).toBe(NIHO_SUPPORT_PAYOUT_TIMING);
    const cards = salesPlanCards({ nihoSellerName: "NIHO Travel", hostSellerName: null, independentNeedsSetup: false });
    const facts = (key: string) => Object.fromEntries(cards.find((card) => card.key === key)!.facts);
    expect(facts("niho-support")["1万円なら"]).toContain("8,500円");
    expect(facts("independent")["1万円なら"]).toContain("9,000円");
    expect(facts("niho-support")["お金が届く日"]).toContain(NIHO_SUPPORT_PAYOUT_TIMING);
  });

  it("日本語の案内のページも、同じ料率と報酬が届く日", () => {
    const pages = JSON.stringify(USAGE_PAGE);
    expect(pages).toContain(`独立販売（${INDEPENDENT_RATE}）かNIHOサポート（${NIHO_SUPPORT_RATE}）`);
    expect(pages).toContain(NIHO_SUPPORT_PAYOUT_TIMING);
  });
});
