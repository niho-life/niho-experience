import { describe, expect, it } from "vitest";
import { legacyConsentNeeded, legacyFeeOf, salesPlanProductsFrom, salesPlanRow, SALES_PLAN_SUMMARY, type SalesPlanProduct } from "./sales-plan-rows";

const product = (salesPlan: SalesPlanProduct["salesPlan"], blockers: string[] = [], title = "合成の茶の体験"): SalesPlanProduct => ({ id: "product-1", title, salesPlan, blockers });
const niho = { plan: "NIHO_SUPPORT_15", feeBasisPoints: 1500, chargeMode: "PLATFORM", sellerParty: "NIHO", phase: "ACTIVE", pendingPlan: null };
const independent = { plan: "INDEPENDENT_10", feeBasisPoints: 1000, chargeMode: "CONNECT_DIRECT", sellerParty: "PROVIDER", phase: "ACTIVE", pendingPlan: null };
const context = { providerId: "provider-one", legacy: null, legacyFeeBasisPoints: null };

describe("設定 › 売り方: one row per experience (#940)", () => {
  it("names the plan as the experience's 販売プラン does, with who answers the guests and when the money comes", () => {
    expect(salesPlanRow(product(niho), context)).toMatchObject({
      kind: "niho-support", label: "NIHOサポート 15%", action: "変える", switchingTo: null,
      facts: [["連絡と返金", "NIHO の事務局"], ["お金が届く日", "開催した月の翌月15日（ホストごとにまとめて）"]],
    });
    expect(salesPlanRow(product(independent), context)).toMatchObject({
      kind: "independent", label: "独立販売 10%", facts: [["連絡と返金", "あなた"], ["お金が届く日", "Stripe の設定のとおり"]],
    });
    // The other plans keep their editor's names, and say nothing they cannot be sure of.
    expect(salesPlanRow(product({ plan: "SUPPORTED_15", feeBasisPoints: 1500, chargeMode: "PLATFORM", sellerParty: "PROVIDER", pendingPlan: null }), context)).toMatchObject({ kind: "agent", label: "サポート 15%（NIHO が代金を受け取る）", facts: [] });
    expect(salesPlanRow(product({ plan: "MANAGED_20", feeBasisPoints: 2000, chargeMode: "PLATFORM", sellerParty: "NIHO", pendingPlan: null }), context)).toMatchObject({ kind: "other", label: "完全代行 20%", facts: [] });
    expect(salesPlanRow(product({ plan: "FUTURE_PLAN", feeBasisPoints: 1200, pendingPlan: null }), context).label).toBe("そのほかの売り方（12%）");
  });

  it("changes a plan at the experience's 販売プラン, by its id and the host", () => {
    expect(salesPlanRow(product(niho), context).href).toBe("/host/experiences/product-1?providerId=provider-one&edit=sales");
    expect(salesPlanRow({ ...product(niho), id: "a b" }, { ...context, providerId: null }).href).toBe("/host/experiences/a%20b?edit=sales");
  });

  it("says when a plan is being switched (new bookings stopped), and to what", () => {
    expect(salesPlanRow(product({ ...independent, phase: "DRAINING", pendingPlan: "NIHO_SUPPORT_15" }), context)).toMatchObject({ label: "独立販売 10%", switchingTo: "NIHOサポート 15%" });
  });

  it("tells an experience with no plan apart: not chosen yet, or the earlier contract (with its fee when the agreement says it)", () => {
    // The server asks for a plan: not chosen, whatever the host's contract.
    expect(salesPlanRow(product(null, ["SALES_PLAN_REQUIRED"]), { ...context, legacy: true })).toMatchObject({ kind: "unchosen", label: "まだ選んでいません", action: "選ぶ" });
    expect(salesPlanRow(product(null, ["SELLER_REQUIRED"]), context).kind).toBe("unchosen");
    // A host that has no earlier contract has no earlier-contract sale.
    expect(salesPlanRow(product(null), { ...context, legacy: false }).kind).toBe("unchosen");
    // The earlier contract: its fee only when the agreement says it.
    expect(salesPlanRow(product(null), { ...context, legacy: true })).toMatchObject({ kind: "legacy", label: "前の契約", action: "新しい売り方にする" });
    expect(salesPlanRow(product(null), { ...context, legacy: true, legacyFeeBasisPoints: 1500 }).label).toBe("前の契約（15%）");
    expect(salesPlanRow(product(null, ["SUPPORT_CONSENT_REQUIRED"]), { ...context, legacyFeeBasisPoints: 1000 }).label).toBe("前の契約（10%）");
  });

  it("follows the earlier contract's agreement as it is read: its fee at the current version, nothing otherwise, and 確認中 while a save is unconfirmed", () => {
    const setting = (fee: number, version = "2026-10-23", revision: number | null = 1) => ({ platformFeeBasisPoints: fee, supportConsentVersion: version, supportAgreementRevision: revision });
    expect(legacyFeeOf(setting(1500), "2026-10-23")).toBe(1500);
    expect(legacyFeeOf(setting(1000), "2026-10-23")).toBe(1000);
    expect(legacyFeeOf(setting(1500, "2026-01-01"), "2026-10-23")).toBeNull();
    expect(legacyFeeOf(setting(1500, "2026-10-23", null), "2026-10-23")).toBeNull();
    expect(legacyFeeOf(setting(1200), "2026-10-23")).toBeNull();
    expect(legacyFeeOf(null, "2026-10-23")).toBeNull();
    // ON → OFF を保存すると、一覧の手数料も変わる。結果が分からないあいだは、古い手数料を言い切らない。
    const legacyRow = (fee: number | null | "checking") => salesPlanRow(product(null), { ...context, legacy: true, legacyFeeBasisPoints: fee }).label;
    expect(legacyRow(legacyFeeOf(setting(1500), "2026-10-23"))).toBe("前の契約（15%）");
    expect(legacyRow(legacyFeeOf(setting(1000), "2026-10-23"))).toBe("前の契約（10%）");
    expect(legacyRow("checking")).toBe("前の契約（手数料を確認中）");
  });

  it("opens the earlier contract's agreement when an earlier-contract experience is waiting for it", () => {
    expect(legacyConsentNeeded([product(null, ["SUPPORT_CONSENT_REQUIRED"])])).toBe(true);
    expect(legacyConsentNeeded([product(null), product(niho, ["SUPPORT_CONSENT_REQUIRED"])])).toBe(false);
  });

  it("names a row's experience even without a title, and uses no internal words anywhere", () => {
    expect(salesPlanRow(product(niho, [], ""), context).title).toBe("（題のない体験）");
    const words = JSON.stringify([
      // What the screen says: the label, the facts, the action (not `kind`, which only picks the look).
      ...[niho, independent, null].map((plan) => salesPlanRow(product(plan), { ...context, legacy: true, legacyFeeBasisPoints: 1500 })).map((row) => [row.label, row.facts, row.action, row.switchingTo]),
      SALES_PLAN_SUMMARY,
    ]);
    expect(words).not.toMatch(/NIHO_SUPPORT_15|INDEPENDENT_10|legacy|fee settings|PLATFORM|CONNECT_DIRECT/i);
  });

  it("says the two plans' difference in one line each, in the words of the two cards", () => {
    expect(SALES_PLAN_SUMMARY.map((item) => `${item.headline}（${item.plan}）`)).toEqual(["NIHO に任せる（NIHOサポート 15%）", "自分で売る（独立販売 10%）"]);
    expect(SALES_PLAN_SUMMARY[0]!.line).toContain("NIHO の事務局");
    expect(SALES_PLAN_SUMMARY[1]!.line).toContain("あなた");
  });
});

describe("reading the list API", () => {
  it("keeps each product's plan, its stage and the server's reasons, and drops what it cannot read", () => {
    const products = salesPlanProductsFrom({ products: [
      { id: "a", draft: { publicTitle: "A" }, salesPlan: { current: { plan: "NIHO_SUPPORT_15", feeBasisPoints: 1500, chargeMode: "PLATFORM", sellerParty: "NIHO" }, phase: "ACTIVE", pending: null }, bookingBlockers: [] },
      { id: "b", draft: { publicTitle: "B" }, salesPlan: null, bookingBlockers: ["SALES_PLAN_REQUIRED"], publicationBlockers: ["SALES_PLAN_REQUIRED", "PHOTOS_REQUIRED"] },
      { id: "c", draft: {}, salesPlan: { current: {} } },
      { id: 7 },
      { id: "d" },
    ] });
    expect(products).toEqual([
      { id: "a", title: "A", blockers: [], salesPlan: { plan: "NIHO_SUPPORT_15", feeBasisPoints: 1500, chargeMode: "PLATFORM", sellerParty: "NIHO", phase: "ACTIVE", pendingPlan: null } },
      { id: "b", title: "B", salesPlan: null, blockers: ["SALES_PLAN_REQUIRED", "PHOTOS_REQUIRED"] },
    ]);
    expect(salesPlanProductsFrom(null)).toBeNull();
    expect(salesPlanProductsFrom({ products: "x" })).toBeNull();
  });
});
