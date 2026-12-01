import { describe, expect, it } from "vitest";
import { ACCEPTANCE_CHOICES, INDEPENDENT_EXAMPLE_YEN, NIHO_SUPPORT_EXAMPLE_YEN, salesPlanCards } from "./sales-plan-compare";

const cards = (over: Partial<Parameters<typeof salesPlanCards>[0]> = {}) => salesPlanCards({ nihoSellerName: "NIHO Travel", hostSellerName: "鎌倉の家", independentNeedsSetup: false, ...over });

describe("売り方を2枚並べて比べる (#891)", () => {
  it("has the two plans, in the same order and with the same items, so they can be read side by side", () => {
    const [niho, independent] = cards();
    expect([niho!.key, independent!.key]).toEqual(["niho-support", "independent"]);
    expect([niho!.headline, independent!.headline]).toEqual(["NIHO に任せる", "自分で売る"]);
    expect([niho!.plan, independent!.plan]).toEqual(["NIHOサポート 15%", "独立販売 10%"]);
    expect(niho!.facts.map(([name]) => name)).toEqual(independent!.facts.map(([name]) => name));
    expect(niho!.facts.map(([name]) => name)).toEqual(["連絡と返金", "契約の相手", "要る物", "お金が届く日", "1万円なら"]);
  });

  it("says who talks to the guest and refunds, who the contract is with, what is needed, when money arrives, and what 10,000 yen leaves", () => {
    const [niho, independent] = cards();
    const fact = (card: typeof niho, name: string) => Object.fromEntries(card!.facts)[name];
    expect(fact(niho, "連絡と返金")).toBe("NIHO の事務局");
    expect(fact(niho, "契約の相手")).toBe("NIHO Travel");
    expect(fact(niho, "要る物")).toContain("なし");
    expect(fact(niho, "お金が届く日")).toContain("翌月15日");
    expect(fact(independent, "連絡と返金")).toContain("あなた");
    expect(fact(independent, "連絡と返金")).toContain("損失も、あなたの負担");
    expect(fact(independent, "契約の相手")).toBe("あなた（鎌倉の家）");
    expect(fact(independent, "要る物")).toContain("自分の Stripe");
    expect(fact(independent, "要る物")).toContain("名前・所在地・電話番号・メールアドレス（法人・事業者は運営責任者名も）");
    expect(fact(independent, "お金が届く日")).toBe("Stripe の設定のとおり");
    expect(NIHO_SUPPORT_EXAMPLE_YEN).toBe(8500);
    expect(INDEPENDENT_EXAMPLE_YEN).toBe(9000);
    expect(fact(niho, "1万円なら")).toBe("手取り 8,500円（決済手数料こみ）");
    expect(fact(independent, "1万円なら")).toBe("手取り 9,000円（決済手数料こみ）");
  });

  it("shows 独立販売 also before the host has its own Stripe, and sends it to set that up first, without a name it does not have yet", () => {
    const [, independent] = cards({ hostSellerName: null, independentNeedsSetup: true });
    expect(independent!.needs).toBe("先に自分の Stripe と販売者表示が要ります。受取口座の画面で、自分の Stripe を登録してください。");
    expect(Object.fromEntries(independent!.facts)["契約の相手"]).toBe("あなた");
    expect(cards()[1]!.needs).toBeUndefined();
  });

  it("offers the two ways to take bookings, with the office approval named as the NIHO office's", () => {
    expect(ACCEPTANCE_CHOICES.map((choice) => choice.value)).toEqual(["INSTANT", "APPROVAL"]);
    expect(ACCEPTANCE_CHOICES[1]!.help).toContain("NIHO の事務局");
  });

  it("uses no internal words a host would not know", () => {
    const text = JSON.stringify(cards());
    for (const word of ["revision", "CONNECT", "PLATFORM", "Direct Charge", "スナップショット", "OWNER"]) expect(text).not.toContain(word);
  });
});
