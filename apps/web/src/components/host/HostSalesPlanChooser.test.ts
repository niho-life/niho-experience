import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HostSalesPlanChooser, salesPlanChooserShown, type SalesPlanChooserProduct } from "./HostSalesPlanChooser";

vi.mock("next/link", async () => {
  const { createElement: h } = await import("react");
  return { default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => h("a", { href, ...rest }, children) };
});

const niho = { agreementVersion: "niho-support-v1", sellerName: "NIHO Travel", choosable: true, onPlan: false };
const independent = { agreementVersion: "independent-sales-v2", sellerName: "鎌倉の家", twoPlanMode: true as const };
const product = (over: Partial<SalesPlanChooserProduct> = {}): SalesPlanChooserProduct => ({ salesPlan: null, nihoSupportSales: niho, independentSales: independent, ...over });
const render = (value: SalesPlanChooserProduct, extra: { nihoAccepted?: boolean; independentAccepted?: boolean; busy?: boolean; dirty?: boolean } = {}) => renderToStaticMarkup(createElement(HostSalesPlanChooser, {
  product: value, busy: extra.busy ?? false, dirty: extra.dirty ?? false, nihoAccepted: extra.nihoAccepted ?? false, onNihoAccept: () => undefined,
  independentAccepted: extra.independentAccepted ?? false, onIndependentAccept: () => undefined, acceptanceMode: "INSTANT", onAcceptanceMode: () => undefined,
  nihoRetrying: false, independentRetrying: false, onChoose: () => undefined, setupHref: "/host/settings?providerId=prov-1#settings-payout",
}));
const words = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("売り方を選ぶ：2枚を並べて選ぶ (#891)", () => {
  it("is shown only for a product that has not chosen, and only when something can be chosen", () => {
    expect(salesPlanChooserShown(product())).toBe(true);
    expect(salesPlanChooserShown(product({ salesPlan: { current: { revision: 1, plan: "NIHO_SUPPORT_15", agreementVersion: "v1", acceptanceMode: "INSTANT" as const } } }))).toBe(false);
    expect(salesPlanChooserShown(product({ nihoSupportSales: null, independentSales: null }))).toBe(false);
    expect(salesPlanChooserShown(product({ independentSales: null, independentSalesAvailable: true }))).toBe(true);
    expect(salesPlanChooserShown(product({ nihoSupportSales: undefined, independentSales: independent }))).toBe(true);
  });

  it("puts the two plans side by side with what differs, and never says 切り替える before anything was chosen", () => {
    const markup = render(product());
    const text = words(markup);
    expect(text).toContain("この体験を、どう売りますか");
    expect(text).toContain("あとで変えられます（変えるときは、予約の受付をいったん止めます）。");
    for (const word of ["NIHO に任せる", "NIHOサポート 15%", "自分で売る", "独立販売 10%", "連絡と返金", "契約の相手", "要る物", "お金が届く日", "1万円なら", "手取り 8,500円", "手取り 9,000円"]) expect(text).toContain(word);
    expect(text).not.toContain("切り替え");
    expect(markup).toContain('data-sales-plan-card="niho-support"');
    expect(markup).toContain('data-sales-plan-card="independent"');
    expect(markup.match(/<input[^>]*name="sales-plan"/g)).toHaveLength(2);
  });

  it("asks for nothing until a plan is picked: no button, no consent, no way to take bookings; with two choices none is picked for the host", () => {
    const text = words(render(product()));
    expect(text).not.toContain("この売り方にする");
    expect(text).not.toContain("同意します");
    expect(text).not.toContain("予約の受け方");
  });

  it("with only NIHOサポート to choose, picks it and asks how to take bookings (office approval named), the consent with the terms link, and has one button that waits for the consent", () => {
    const markup = render(product({ independentSales: null, independentSalesAvailable: false }));
    const text = words(markup);
    expect(text).toContain("予約の受け方");
    expect(text).toContain("すぐ確定する");
    expect(text).toContain("確かめてから確定する");
    expect(text).toContain("NIHO の事務局が申込みを確かめ");
    expect(text).toContain("（同意版 niho-support-v1）");
    expect(markup).toContain('href="/host/terms/sales/niho-support"');
    expect(markup.match(/この売り方にする/g)).toHaveLength(1);
    expect(markup).toMatch(/<button[^>]* disabled=""[^>]*>この売り方にする/);
    expect(render(product({ independentSales: null }), { nihoAccepted: true })).not.toMatch(/<button[^>]* disabled=""[^>]*>この売り方にする/);
  });

  it("shows 独立販売 before the host has its own Stripe, says what is needed first, and sends to the payout screen instead of letting it be chosen", () => {
    const markup = render(product({ independentSales: null, independentSalesAvailable: true }));
    const text = words(markup);
    expect(text).toContain("独立販売 10%");
    expect(text).toContain("先に自分の Stripe と販売者表示が要ります");
    expect(markup).toContain('href="/host/settings?providerId=prov-1#settings-payout"');
    expect(text).toContain("受取口座の画面へ");
    // 選べるのは NIHOサポートだけ。独立販売の枠には、選ぶ丸が無い。
    expect(markup.match(/<input[^>]*name="sales-plan"/g)).toHaveLength(1);
    expect(markup).toContain('data-selected="true"');
  });

  it("while bookings are open it says to stop them first, and does not let the plan be chosen", () => {
    const markup = render(product({ independentSales: null, bookingOpen: true }), { nihoAccepted: true });
    expect(words(markup)).toContain("販売プランを変える前に、予約の受付を止めてください");
    expect(markup).toMatch(/<button[^>]* disabled=""[^>]*>この売り方にする/);
  });

  it("waits for saved input: the button is off and says so", () => {
    const markup = render(product({ independentSales: null }), { nihoAccepted: true, dirty: true });
    expect(markup).toMatch(/<button[^>]* disabled=""[^>]*>この売り方にする/);
    expect(words(markup)).toContain("入力を保存すると操作できます");
  });
});
