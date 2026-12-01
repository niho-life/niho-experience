import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SalesOverview } from "@/host/sales-overview";
import { SALES_CHART_EMPTY_TEXT, SalesChart, SalesSummaryPanel } from "./HostSales";

const month = { year: 2026, month: 11 };

/** Six synthetic months, June to November; the last one is the chosen month. */
function overview(values: (number | null)[], overrides: Partial<SalesOverview> = {}): SalesOverview {
  return {
    month,
    label: "2026年11月",
    chart: values.map((received, index) => ({ month: { year: 2026, month: 6 + index }, received })),
    earlier: null,
    later: null,
    amounts: { currency: "JPY", sales: 0, fee: 0, refunds: 0, adjustments: 0, received: 0 },
    payments: 0,
    free: 0,
    rows: [],
    ...overrides,
  };
}

const chartHtml = (values: (number | null)[]) => renderToStaticMarkup(createElement(SalesChart, { page: overview(values), providerId: "sample-provider" }));
const heightOf = (html: string) => Number(html.match(/relative grid grid-cols-6[^>]*style="height:(\d+(?:\.\d+)?)px"/)?.[1]);

describe("売上のグラフ（#864）", () => {
  it("6か月とも受取額が 0 円のときは、上の空白を残さず、高さを詰めて1文を言う（全額返金した月も 0 円なので「売上がない」とは言わない）", () => {
    const html = chartHtml([0, 0, 0, 0, 0, 0]);
    expect(html).toContain(SALES_CHART_EMPTY_TEXT);
    expect(SALES_CHART_EMPTY_TEXT).toBe("この6か月の受取額は0円です");
    expect(heightOf(html)).toBeLessThan(80);
    // どの月も選べる（リンクは残る）。
    expect(html.match(/<a /g)).toHaveLength(6);
  });

  it("売上のある月が1つでもあれば、ふつうの高さで、1文は出さない", () => {
    const html = chartHtml([0, 0, 0, 96_000, 0, 0]);
    expect(html).not.toContain(SALES_CHART_EMPTY_TEXT);
    expect(heightOf(html)).toBeGreaterThan(150);
  });

  it("マイナスの月があるときも、ふつうの高さで描く", () => {
    const html = chartHtml([0, 0, -3_000, 0, 0, 0]);
    expect(html).not.toContain(SALES_CHART_EMPTY_TEXT);
    expect(heightOf(html)).toBeGreaterThan(150);
  });

  it("0 円と確認中だけのときは高さを詰めるが、「ありません」とは言わない", () => {
    const html = chartHtml([null, 0, null, 0, 0, 0]);
    expect(heightOf(html)).toBeLessThan(80);
    expect(html).not.toContain(SALES_CHART_EMPTY_TEXT);
    expect(html).toContain("確認中");
  });
});

describe("売上の集計の1行（#864）", () => {
  const render = (page: SalesOverview) => renderToStaticMarkup(createElement(SalesSummaryPanel, { page }));

  it("「支払い 0件」ではなく、何を数えたかが分かる言い方にする", () => {
    const zero = render(overview([0, 0, 0, 0, 0, 0]));
    expect(zero).toContain("支払いのあった予約 0件");
    expect(zero).not.toMatch(/・ 支払い \d/);
    expect(render(overview([0, 0, 0, 0, 0, 5_000], { payments: 3 }))).toContain("支払いのあった予約 3件");
  });

  it("無料の予約は、あるときだけ数える", () => {
    expect(render(overview([0, 0, 0, 0, 0, 0]))).not.toContain("無料予約");
    expect(render(overview([0, 0, 0, 0, 0, 0], { free: 2 }))).toContain("無料予約 2件");
  });
});
