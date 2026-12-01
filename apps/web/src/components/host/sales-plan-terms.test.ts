import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HostIndependentSalesSection } from "./HostIndependentSalesSection";
import { HostNihoSupportSalesSection } from "./HostNihoSupportSalesSection";
import { HostSalesPlanChooser, type SalesPlanChooserProduct } from "./HostSalesPlanChooser";
import { salesPlanCards } from "./sales-plan-compare";
import { INDEPENDENT_DISCLOSURE_TEXT, INDEPENDENT_EXAMPLE_YEN, NIHO_SUPPORT_EXAMPLE_YEN, NIHO_SUPPORT_PAYOUT_TIMING } from "@/lib/sales-plan-facts";
import { independentTermLines, nihoSupportTermLines } from "./sales-plan-terms";

vi.mock("next/link", async () => {
  const { createElement: h } = await import("react");
  return { default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => h("a", { href, ...rest }, children) };
});

/*
 * 同意のすぐ上に出す売り方の条件（#891）。売り方を選んだあとの欄と、2枚で選ぶ画面は、同じ文を出す（同じ関数から。写しを作らない）。
 * 今の欄の文を、そのまま固定する（変えるときは、販売条件と同意版を先に決める）。
 */
const NIHO = "合成 NIHO 販売者";
const HOST = "合成 販売者";
const niho = { agreementVersion: "niho-support-v1", sellerName: NIHO, choosable: true, onPlan: false };
const independent = { agreementVersion: "independent-sales-v2", sellerName: HOST, twoPlanMode: true as const };
const words = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const chooser = (over: Partial<SalesPlanChooserProduct>) => renderToStaticMarkup(createElement(HostSalesPlanChooser, {
  product: { salesPlan: null, nihoSupportSales: niho, independentSales: independent, ...over }, busy: false, dirty: false,
  nihoAccepted: false, onNihoAccept: () => undefined, independentAccepted: false, onIndependentAccept: () => undefined,
  acceptanceMode: "INSTANT", onAcceptanceMode: () => undefined, nihoRetrying: false, independentRetrying: false, onChoose: () => undefined, setupHref: "/host/settings",
}));
const nihoSection = () => renderToStaticMarkup(createElement(HostNihoSupportSalesSection, {
  product: { nihoSupportSales: niho, salesPlan: null }, busy: false, dirty: false, accepted: false, onAccept: () => undefined,
  acceptanceMode: "INSTANT", onAcceptanceMode: () => undefined, retrying: false, onChoose: () => undefined,
}));
const independentSection = () => renderToStaticMarkup(createElement(HostIndependentSalesSection, {
  product: { independentSales: independent, salesPlan: null }, busy: false, dirty: false, accepted: false, onAccept: () => undefined, retrying: false, onChoose: () => undefined,
}));

describe("売り方の条件の箇条書き：今の欄の文のまま（#891）", () => {
  it("NIHOサポートの5つ", () => {
    expect(nihoSupportTermLines(NIHO)).toEqual([
      `販売者は${NIHO}です。旅行者との契約は NIHO と結ばれます。`,
      "旅行者の決済は NIHO の Stripe で行います。",
      "予約前の相談、予約後のメッセージ、日程変更・取消・返金・異議申立ては、NIHO 事務局が対応します。",
      "体験の作成、日程・在庫、当日の実施はあなたが行います。開催の変更や中止は事務局にも連絡します。",
      "料率は15%です（決済手数料こみ）。報酬は、体験を開催した月の翌月15日に、ホストごとにまとめて支払います。",
    ]);
  });

  it("独立販売の4つ", () => {
    expect(independentTermLines(HOST)).toEqual([
      `販売者はあなた（${HOST}）です。`,
      "代金は、あなたの Stripe アカウントで直接受け取ります。",
      "料率は10%です（決済手数料こみ。NIHO が補います）。",
      "返金・異議申立ての損失は、あなたの負担です。",
    ]);
  });
});

describe("同意のすぐ上の条件は、どの画面でも同じ文（#891）", () => {
  it("NIHOサポート：売り方を選んだあとの欄にも、2枚で選ぶ画面（これを選んだ状態）にも、全部の文が出る", () => {
    const lines = nihoSupportTermLines(NIHO);
    const section = words(nihoSection());
    const picked = words(chooser({ independentSales: null, independentSalesAvailable: false }));
    for (const line of lines) {
      expect(section).toContain(line);
      expect(picked).toContain(line);
    }
    // 同意の文の、すぐ上
    const consent = picked.indexOf("上の内容と 販売条件");
    expect(consent).toBeGreaterThan(-1);
    expect(picked.lastIndexOf(lines[lines.length - 1]!)).toBeLessThan(consent);
    expect(picked.indexOf(lines[0]!)).toBeGreaterThan(picked.indexOf("予約の受け方"));
  });

  it("独立販売：同じ。選べる売り方が独立販売だけのときは、それを選んだ状態で全部の文が出る", () => {
    const lines = independentTermLines(HOST);
    const section = words(independentSection());
    const picked = words(chooser({ nihoSupportSales: null }));
    for (const line of lines) {
      expect(section).toContain(line);
      expect(picked).toContain(line);
    }
    expect(picked.lastIndexOf(lines[lines.length - 1]!)).toBeLessThan(picked.indexOf("上の内容と 販売条件"));
  });

  it("売り方を選ぶ前（2枚とも選べて、どちらも選んでいない）は、条件の箇条書きも同意も出さない", () => {
    const markup = chooser({});
    expect(markup).not.toContain("data-sales-plan-terms");
    expect(words(markup)).not.toContain("上の内容と 販売条件");
  });

  it("選んだ売り方の名前の見出しが付く", () => {
    expect(words(chooser({ independentSales: null }))).toContain("NIHOサポート 15%の内容");
    expect(words(chooser({ nihoSupportSales: null }))).toContain("独立販売 10%の内容");
  });
});

describe("2枚の表の数字と言葉は、同じ出どころ（#891）", () => {
  it("手取り・お金が届く日・要る物の公開範囲は、定数から", () => {
    expect(NIHO_SUPPORT_EXAMPLE_YEN).toBe(8_500);
    expect(INDEPENDENT_EXAMPLE_YEN).toBe(9_000);
    const cards = salesPlanCards({ nihoSellerName: NIHO, hostSellerName: HOST, independentNeedsSetup: false });
    const fact = (key: string, name: string) => cards.find((card) => card.key === key)!.facts.find(([label]) => label === name)![1];
    expect(fact("niho-support", "お金が届く日")).toContain(NIHO_SUPPORT_PAYOUT_TIMING);
    expect(fact("independent", "要る物")).toContain(INDEPENDENT_DISCLOSURE_TEXT);
    // 公開されるのは、名前・所在地・電話・メールアドレスと、法人は運営責任者名も（docs/provider-seller-disclosure.md、ホスト募集のページと同じ）。
    expect(INDEPENDENT_DISCLOSURE_TEXT).toBe("名前・所在地・電話番号・メールアドレス（法人・事業者は運営責任者名も）");
  });
});
