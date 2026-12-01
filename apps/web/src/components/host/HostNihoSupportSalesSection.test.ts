import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HostNihoSupportSalesSection, isNihoSupportPlan, nihoSupportChoosable, type NihoSupportSalesProduct } from "./HostNihoSupportSalesSection";

/* NIHOサポート 15% の欄 (#507): the choice for any host, the current plan, and nothing for another plan. Static markup only. */
const offer = { agreementVersion: "niho-support-v1", sellerName: "合成 NIHO 販売者", choosable: true, onPlan: false };
const plan = (over: Record<string, unknown> = {}) => ({ current: { revision: 1, plan: "NIHO_SUPPORT_15", agreementVersion: "niho-support-v1", chargeMode: "PLATFORM", sellerParty: "NIHO", acceptanceMode: "INSTANT" as const, ...over } });
const product = (over: Partial<NihoSupportSalesProduct> = {}): NihoSupportSalesProduct => ({ nihoSupportSales: offer, salesPlan: null, ...over });
const html = (value: NihoSupportSalesProduct, extra: { accepted?: boolean; retrying?: boolean; acceptanceMode?: "INSTANT" | "APPROVAL" } = {}) => renderToStaticMarkup(createElement(HostNihoSupportSalesSection, {
  product: value, busy: false, dirty: false, accepted: extra.accepted ?? false, onAccept: () => undefined,
  acceptanceMode: extra.acceptanceMode ?? value.salesPlan?.pending?.acceptanceMode ?? value.salesPlan?.current.acceptanceMode ?? "INSTANT",
  onAcceptanceMode: () => undefined, retrying: extra.retrying ?? false, onChoose: () => undefined,
}));
const words = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the NIHOサポート 15% section of 料金・予約", () => {
  it("offers the choice with the owner-decided scope, the configured seller name and the consent version, and asks for no Stripe account", () => {
    const text = words(html(product()));
    expect(text).toContain("NIHOサポート 15%");
    expect(text).toContain("Stripe の販売用アカウントを用意しなくても");
    expect(text).toContain("販売者は合成 NIHO 販売者です");
    expect(text).toContain("相談、予約後のメッセージ、日程変更・取消・返金・異議申立ては、NIHO 事務局が対応します");
    expect(text).toContain("体験の作成、日程・在庫、当日の実施はあなたが行います");
    expect(text).toContain("料率は15%です（決済手数料こみ）");
    expect(text).toContain("翌月15日");
    expect(text).toContain("予約の受付方法");
    expect(text).toContain("承認制");
    expect(text).toContain("即時確定");
    expect(text).toContain("同意版 niho-support-v1");
    expect(html(product())).toContain('href="/host/terms/sales/niho-support"');
    expect(html(product())).toContain("disabled");
    expect(html(product(), { accepted: true })).not.toContain("disabled");
    expect(html(product(), { accepted: true, retrying: true })).toContain("同じ操作の結果を確認");
    expect(nihoSupportChoosable(product())).toBe(true);
  });

  it("shows nothing for a host with no offer (the gate is off)", () => {
    expect(html(product({ nihoSupportSales: null }))).toBe("");
    expect(html(product({ nihoSupportSales: undefined }))).toBe("");
  });

  it("shows the current plan, and requires booking to stop before applying changed terms", () => {
    const current = product({ salesPlan: plan(), nihoSupportSales: { ...offer, onPlan: true, current: true } });
    expect(isNihoSupportPlan(current)).toBe(true);
    expect(words(html(current))).toContain("販売者は合成 NIHO 販売者です。旅行者の代金は NIHO の Stripe で受け");
    expect(html(current)).toContain('<option value="INSTANT" selected="">即時確定</option>');
    expect(words(html(current))).not.toContain("NIHOサポート 15% で売る");
    expect(nihoSupportChoosable(current)).toBe(false);
    const outdated = product({ salesPlan: plan(), nihoSupportSales: { ...offer, onPlan: true, current: false } });
    expect(nihoSupportChoosable(outdated)).toBe(true);
    expect(nihoSupportChoosable({ ...outdated, bookingOpen: true })).toBe(true);
    expect(words(html({ ...outdated, bookingOpen: true }, { accepted: true }))).toContain("予約の受付を止めてください");
    expect(words(html({ ...outdated, bookingOpen: true }, { accepted: true }))).not.toContain("この画面の");
    expect(html({ ...outdated, bookingOpen: true }, { accepted: true })).toContain("disabled");
    expect(words(html(outdated))).toContain("新しい条件に同意する");
  });

  it("offers a stopped mode change as a new immutable revision and blocks the selector while selling", () => {
    const current = product({ salesPlan: plan(), nihoSupportSales: { ...offer, onPlan: true, current: true } });
    expect(nihoSupportChoosable(current, "APPROVAL")).toBe(true);
    expect(words(html(current, { acceptanceMode: "APPROVAL", accepted: true }))).toContain("新しい条件に同意する");
    const selling = { ...current, bookingOpen: true };
    expect(html(selling, { acceptanceMode: "INSTANT" })).toMatch(/aria-label="予約の受付方法"[^>]*disabled/);
  });

  it("offers the replacement choice for old plans without reading them as NIHO support", () => {
    for (const other of [plan({ plan: "MANAGED_20", acceptanceMode: "APPROVAL" }), plan({ plan: "SUPPORTED_15", sellerParty: "PROVIDER" }), plan({ plan: "INDEPENDENT_10", chargeMode: "CONNECT_DIRECT", sellerParty: "PROVIDER" })]) {
      const value = product({ salesPlan: other });
      expect(isNihoSupportPlan(value)).toBe(false);
      expect(nihoSupportChoosable(value)).toBe(true);
      expect(words(html(value, { accepted: true }))).toContain("NIHOサポート 15% に切り替える");
    }
    const managedApproval = product({ salesPlan: plan({ plan: "MANAGED_20", acceptanceMode: "APPROVAL" }) });
    expect(html(managedApproval)).toContain('<option value="APPROVAL" selected="">承認制</option>');
  });
});
