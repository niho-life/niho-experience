import { createElement, isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { salesOverview } from "@/host/sales-overview";

type Load = ReturnType<typeof vi.fn<(...args: unknown[]) => Promise<unknown>>>;
const state = vi.hoisted(() => ({
  role: "OWNER",
  loadSiteSales: null as null | Load,
  loadSitePayouts: null as null | Load,
  payout: { status: "owner", payout: { reason: "READY", sharedFrom: null, candidates: [], reuseConsent: null } },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/host/shown-host", () => ({ withShownHost: <Page,>(page: Page) => page }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));
vi.mock("@/host/data", () => ({
  hostPageContext: async () => ({
    session: { accessToken: "never-passed-on", refreshToken: "never-passed-on" },
    provider: { id: "sample-provider", displayName: "Synthetic provider", memberRole: state.role },
    providerNotFound: false,
    linkProviderId: "sample-provider",
  }),
  loadHostPayout: async () => ({ load: state.payout, notice: null, redirectTo: null }),
  loadHostSales: () => ({ status: "unavailable" }),
}));
vi.mock("@/host/site-sales-server", () => ({ loadSiteSales: (...args: unknown[]) => state.loadSiteSales!(...args) }));
vi.mock("@/host/site-sales-payouts-server", () => ({ loadSitePayouts: (...args: unknown[]) => state.loadSitePayouts!(...args) }));

import HostSalesPage from "./page";
import { SalesChart, SalesLoading, SalesPayoutBreakdown, SalesPayoutLines, SalesPayoutNoticeView, SalesPayoutsMessage, SalesSummaryPanel } from "@/components/host/HostSales";
import { HostReload } from "@/components/host/HostReload";
import { HostSalesLedger } from "@/components/host/HostSalesLedger";
import { HostSalesWorkspace, SalesPayoutCard } from "@/components/host/HostSalesWorkspace";
import { SITE_PAYOUTS_FAILED_TEXT, SITE_PAYOUTS_LOADING_TEXT } from "@/host/site-sales-payouts";

const month = { year: 2026, month: 11 };
const monthlySales = salesOverview([], { first: month, last: month, current: month }, month);
const stripe = { next: { amount: "¥10,000", date: "2026-12-08" }, balanceYen: 42_500, hasBalance: true, paidYen: 500, notes: [], rows: [] };

beforeEach(() => {
  state.role = "OWNER";
  state.loadSiteSales = vi.fn(async () => ({ status: "closed" }));
  state.loadSitePayouts = vi.fn(async () => ({ status: "closed" }));
  state.payout.payout.reason = "READY";
});

async function elements(node: ReactNode): Promise<ReactElement<Record<string, unknown>>[]> {
  if (Array.isArray(node)) return (await Promise.all(node.map(elements))).flat();
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  if (typeof node.type === "function" && ["HostSalesMonth", "HostSalesNotice", "SalesTop", "SalesChartBlock", "HostSalesPayoutCard", "HostSalesPayoutDetail", "HostSalesPayoutLines"].includes(node.type.name)) {
    return [node, ...await elements(await (node.type as (props: unknown) => ReactNode | Promise<ReactNode>)(node.props))];
  }
  // The 内訳 the card opens is a slot of the workspace, not a child.
  const children = node.type === HostSalesWorkspace ? [node.props.children, node.props.payoutDetail] : node.props.children ?? (node.type === HostSalesLedger ? node.props.payouts : null);
  return [node, ...await elements(children as ReactNode)];
}

async function page() {
  const all = await elements(await HostSalesPage({ searchParams: Promise.resolve({ month: "2026-11" }) }));
  return { all, find: (type: unknown) => all.find((item) => item.type === type) };
}

describe("売上", () => {
  it("streams sales and the account after the OWNER check, with a shared Stripe read", async () => {
    state.loadSiteSales!.mockResolvedValue({ status: "live", page: monthlySales });
    state.loadSitePayouts!.mockResolvedValue({ status: "live", panel: stripe });
    state.payout.payout.reason = "NOT_CONNECTED";
    const { all, find } = await page();
    expect(all.some((item) => item.type === Suspense && isValidElement(item.props.fallback) && item.props.fallback.type === SalesLoading)).toBe(true);
    expect(all.some((item) => item.type === Suspense && isValidElement(item.props.fallback) && item.props.fallback.type === SalesPayoutsMessage && (item.props.fallback.props as { text: string }).text === SITE_PAYOUTS_LOADING_TEXT)).toBe(true);
    expect(state.loadSiteSales).toHaveBeenCalledWith(expect.objectContaining({ id: "sample-provider" }), { mockScenario: undefined }, "2026-11");
    expect(state.loadSitePayouts).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "sample-provider" }), { mockScenario: undefined }, month);
    expect(find(SalesPayoutNoticeView)).toBeDefined();
    expect(find(SalesSummaryPanel)?.props.page).toBe(monthlySales);
    expect(find(HostSalesLedger)?.props.rows).toBe(monthlySales.rows);
    expect(find(SalesChart)?.props.page).toBe(monthlySales);
    expect(find(SalesPayoutCard)?.props.next).toBe(stripe.next);
    expect(find(SalesPayoutBreakdown)?.props).toEqual({ panel: stripe, received: monthlySales.amounts.received });
    expect(find(SalesPayoutLines)?.props.panel).toBe(stripe);
  });

  it("emphasizes the shared-account explanation when the received amount is zero and the account has a balance", () => {
    expect(renderToStaticMarkup(createElement(SalesPayoutBreakdown, { received: 0, panel: stripe }))).toContain("rounded-xl bg-sand px-4 py-3 text-ink");
    expect(renderToStaticMarkup(createElement(SalesPayoutBreakdown, { received: 500, panel: stripe }))).not.toContain("rounded-xl bg-sand px-4 py-3 text-ink");
    expect(renderToStaticMarkup(createElement(SalesPayoutBreakdown, { received: 500, panel: stripe }))).toContain("NIHO で販売した体験の分も、この口座に入ります。");
  });

  it("shows — for the next payout when nothing is on its way, and leaves out the Stripe balance when it is unknown", () => {
    const html = renderToStaticMarkup(createElement(SalesPayoutBreakdown, { received: 500, panel: { ...stripe, next: null, balanceYen: null } }));
    expect(html).toContain("次の入金");
    expect(html).toContain("—");
    expect(html).not.toContain("このあと入金");
  });

  it("keeps the reservations when Stripe fails and keeps the account when the reservations fail", async () => {
    state.loadSiteSales!.mockResolvedValue({ status: "live", page: monthlySales });
    state.loadSitePayouts!.mockResolvedValueOnce({ status: "error", text: SITE_PAYOUTS_FAILED_TEXT });
    const failedStripe = await page();
    expect(failedStripe.find(SalesPayoutsMessage)?.props).toEqual({ text: SITE_PAYOUTS_FAILED_TEXT, failed: true });
    expect(failedStripe.find(SalesSummaryPanel)?.props.page).toBe(monthlySales);

    state.loadSiteSales!.mockResolvedValue({ status: "error", month });
    state.loadSitePayouts!.mockResolvedValue({ status: "live", panel: stripe });
    const failedSales = await page();
    expect(failedSales.find(SalesSummaryPanel)).toBeUndefined();
    expect(failedSales.find(HostSalesLedger)?.props.salesFailed).toBe(true);
    expect(failedSales.find(SalesChart)).toBeUndefined();
    // 失敗は隠さず、同じ月をもう一度開く「読み直す」を共通の部品で出す（#864）。
    expect(String(failedSales.find(HostReload)?.props.href)).toMatch(/^\/host\/sales\?.*month=2026-11/);
    expect(failedSales.find(SalesPayoutCard)?.props.next).toBe(stripe.next);
  });

  it("keeps 準備中 while the ledger is closed to the account", async () => {
    const { all } = await page();
    expect(all.some(({ props }) => props.children === "売上の明細は準備中です")).toBe(true);
    expect(state.loadSitePayouts).not.toHaveBeenCalled();
  });

  it("returns a 404 to non-owners before any sales read", async () => {
    state.role = "EDITOR";
    await expect(HostSalesPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_NOT_FOUND");
    expect(state.loadSiteSales).not.toHaveBeenCalled();
  });
});
