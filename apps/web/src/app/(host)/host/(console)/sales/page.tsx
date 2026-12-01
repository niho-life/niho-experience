import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { HostNotice } from "@/components/host/HostNotice";
import { HostRegisterPrompt } from "@/components/host/HostRegisterPrompt";
import { SalesChart, SalesLoading, SalesPayoutBreakdown, SalesPayoutLines, SalesPayoutNoticeView, SalesPayoutsMessage, SalesSummaryPanel } from "@/components/host/HostSales";
import { HostSalesLedger } from "@/components/host/HostSalesLedger";
import { HostSalesWorkspace, SalesPayoutCard } from "@/components/host/HostSalesWorkspace";
import { hostActionClass } from "@/components/host/host-ui";
import { HostPageBody, PageHead } from "@/components/host/ui";
import { hostPageContext, loadHostPayout, loadHostSales } from "@/host/data";
import { salesPayoutNotice } from "@/host/payout";
import { monthKey, monthLabelJa } from "@/host/sales";
import { previewSalesOverview } from "@/host/sales-overview";
import { SITE_SALES_LOAD_FAILED_TEXT } from "@/host/site-sales";
import { SITE_PAYOUTS_LOADING_TEXT } from "@/host/site-sales-payouts";
import { loadSitePayouts, type HostSitePayoutsLoad } from "@/host/site-sales-payouts-server";
import { loadSiteSales } from "@/host/site-sales-server";
import type { HostProvider } from "@/lib/host/providers";
import { HOST_SALES_PATH, HOST_SETTINGS_PATH, withProvider, withQuery } from "@/lib/host/routes";
import type { HostSession } from "@/lib/host/session";

export const metadata: Metadata = { title: "売上" };

type SearchParams = Record<string, string | string[] | undefined>;
type PayoutsRead = Promise<HostSitePayoutsLoad>;

interface MonthProps {
  provider: HostProvider;
  reader: Pick<HostSession, "mockScenario">;
  month: SearchParams["month"];
  linkProviderId: string | null;
}

export default async function HostSalesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const context = await hostPageContext(query);
  if (!context) return null;
  const { provider, linkProviderId, providerNotFound } = context;
  if (!provider) return <HostRegisterPrompt title="売上" providerNotFound={providerNotFound} />;
  if (provider.memberRole !== "OWNER") {
    if (providerNotFound) return <HostPageBody width="page"><PageHead title="売上" /><HostNotice tone="stop">指定されたホストを開けませんでした。</HostNotice></HostPageBody>;
    notFound();
  }
  const settingsHref = `${withProvider(HOST_SETTINGS_PATH, linkProviderId)}#settings-payout`;
  return (
    <HostPageBody width="page">
      <PageHead title="売上" />
      {providerNotFound ? <div className="mb-8"><HostNotice tone="stop">指定されたホストを開けませんでした。利用できる売上を表示しています。</HostNotice></div> : null}
      <Suspense fallback={null}><HostSalesNotice provider={provider} settingsHref={settingsHref} /></Suspense>
      <Suspense key={`${provider.id}/${String(query.month ?? "")}`} fallback={<SalesLoading />}>
        <HostSalesMonth provider={provider} reader={{ mockScenario: context.session.mockScenario }} month={query.month} linkProviderId={linkProviderId} />
      </Suspense>
    </HostPageBody>
  );
}

async function HostSalesNotice({ provider, settingsHref }: { provider: HostProvider; settingsHref: string }) {
  const payout = await loadHostPayout(provider, { candidates: false });
  const notice = salesPayoutNotice(payout.load);
  return notice ? <SalesPayoutNoticeView notice={notice} settingsHref={settingsHref} /> : null;
}

async function HostSalesMonth({ provider, reader, month, linkProviderId }: MonthProps) {
  const site = await loadSiteSales(provider, reader, month);
  if (site.status === "closed") {
    const list = loadHostSales(provider);
    if (list.status === "unavailable") return <p className="text-body py-12 text-center text-muted">売上の明細は準備中です</p>;
    const { page, payouts } = previewSalesOverview(list.sales, list.period, month);
    return (
      <HostSalesWorkspace payoutDetail={<SalesPayoutBreakdown panel={payouts} received={page.amounts.received} />}>
        <SalesTop summary={<SalesSummaryPanel page={page} />} card={<SalesPayoutCard next={payouts.next} />} />
        <SalesChartBlock><SalesChart page={page} providerId={linkProviderId} /></SalesChartBlock>
        <HostSalesLedger label={page.label} rows={page.rows} payouts={<SalesPayoutLines panel={payouts} providerId={null} />} />
      </HostSalesWorkspace>
    );
  }

  const stripeLoginProviderId = reader.mockScenario ? null : provider.id;
  const selected = site.status === "live" ? site.page.month : site.month;
  const payouts = loadSitePayouts(provider, reader, selected);
  const received = site.status === "live" ? site.page.amounts.received : null;
  const retry = withQuery(HOST_SALES_PATH, { providerId: linkProviderId, month: monthKey(selected) });
  const summary = site.status === "live" ? <SalesSummaryPanel page={site.page} />
    : <div className="min-w-0 flex-1"><HostNotice tone="stop" action={<a href={retry} className={hostActionClass("outline", { small: true })}>読み直す</a>}>{SITE_SALES_LOAD_FAILED_TEXT}</HostNotice></div>;
  return (
    <HostSalesWorkspace payoutDetail={
      <Suspense fallback={<p role="status" className="text-body mt-6 text-muted">{SITE_PAYOUTS_LOADING_TEXT}</p>}>
        <HostSalesPayoutDetail read={payouts} received={received} />
      </Suspense>
    }>
      <SalesTop summary={summary} card={
        <Suspense fallback={<SalesPayoutsMessage text={SITE_PAYOUTS_LOADING_TEXT} />}>
          <HostSalesPayoutCard read={payouts} />
        </Suspense>
      } />
      {site.status === "live" ? <SalesChartBlock><SalesChart page={site.page} providerId={linkProviderId} /></SalesChartBlock> : null}
      <HostSalesLedger label={monthLabelJa(selected)} rows={site.status === "live" ? site.page.rows : []} salesFailed={site.status === "error"} payouts={
        <Suspense fallback={<p role="status" className="text-body py-6 text-muted">{SITE_PAYOUTS_LOADING_TEXT}</p>}>
          <HostSalesPayoutLines read={payouts} providerId={stripeLoginProviderId} />
        </Suspense>
      } />
    </HostSalesWorkspace>
  );
}

/** 受取額 on the left, 次の入金 (a card of its own) on the right; one under the other below `lg`. */
function SalesTop({ summary, card }: { summary: ReactNode; card: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-8 lg:flex-row lg:items-end lg:justify-between lg:gap-10">{summary}{card}</div>;
}

function SalesChartBlock({ children }: { children: ReactNode }) {
  return <div className="mt-10 md:mt-12">{children}</div>;
}

async function HostSalesPayoutCard({ read }: { read: PayoutsRead }) {
  const payouts = await read;
  if (payouts.status === "closed") return null;
  if (payouts.status === "error") return <SalesPayoutsMessage text={payouts.text} failed />;
  return <SalesPayoutCard next={payouts.panel.next} />;
}

async function HostSalesPayoutDetail({ read, received }: { read: PayoutsRead; received: number | null }) {
  const payouts = await read;
  if (payouts.status === "closed") return <p className="text-body mt-6 text-muted">口座への入金は表示できません。</p>;
  if (payouts.status === "error") return <p role="alert" className="text-body mt-6 text-warn">{payouts.text}</p>;
  return <SalesPayoutBreakdown panel={payouts.panel} received={received} />;
}

async function HostSalesPayoutLines({ read, providerId }: { read: PayoutsRead; providerId: string | null }) {
  const payouts = await read;
  if (payouts.status === "closed") return <SalesPayoutLines providerId={providerId} message="口座への入金は表示できません。" />;
  if (payouts.status === "error") return <SalesPayoutLines providerId={providerId} failed message={payouts.text} />;
  return <SalesPayoutLines panel={payouts.panel} providerId={providerId} />;
}
