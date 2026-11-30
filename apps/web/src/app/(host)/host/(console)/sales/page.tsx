import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { HostRegisterPrompt } from "@/components/host/HostRegisterPrompt";
import { SalesLoading, SalesPayoutCard, SalesPayoutLines, SalesPayoutNoticeView, SalesPayoutsMessage, SalesSummaryPanel } from "@/components/host/HostSales";
import { HostSalesLedger } from "@/components/host/HostSalesLedger";
import { HOST_SURFACE } from "@/components/host/host-ui";
import { HostPageBody, PageHead } from "@/components/host/ui";
import { hostPageContext, loadHostPayout, loadHostSales } from "@/host/data";
import { salesPayoutNotice } from "@/host/payout";
import { monthLabelJa } from "@/host/sales";
import { previewSalesOverview } from "@/host/sales-overview";
import { SITE_SALES_LOAD_FAILED_TEXT } from "@/host/site-sales";
import { SITE_PAYOUTS_LOADING_TEXT } from "@/host/site-sales-payouts";
import { loadSitePayouts, type HostSitePayoutsLoad } from "@/host/site-sales-payouts-server";
import { loadSiteSales } from "@/host/site-sales-server";
import type { HostProvider } from "@/lib/host/providers";
import { HOST_SETTINGS_PATH, withProvider } from "@/lib/host/routes";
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
    if (providerNotFound) return <HostPageBody><PageHead title="売上" /><p role="alert" className="rounded-2xl bg-warn-pale px-4 py-3 text-warn">指定されたホストを開けませんでした。</p></HostPageBody>;
    notFound();
  }
  const settingsHref = `${withProvider(HOST_SETTINGS_PATH, linkProviderId)}#settings-payout`;
  return (
    <HostPageBody>
      <PageHead title="売上" />
      {providerNotFound ? <p role="alert" className="mb-4 rounded-2xl bg-warn-pale px-4 py-3 text-warn">指定されたホストを開けませんでした。利用できる売上を表示しています。</p> : null}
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
    if (list.status === "unavailable") return <section className={`${HOST_SURFACE} p-5 md:p-6`}><p className="text-body ">売上の明細は準備中です</p></section>;
    const { page, payouts } = previewSalesOverview(list.sales, list.period, month);
    return (
      <>
        <SalesTop summary={<SalesSummaryPanel page={page} providerId={linkProviderId} />} card={<SalesPayoutCard panel={payouts} received={page.amounts.received} />} />
        <HostSalesLedger label={page.label} rows={page.rows} payouts={<SalesPayoutLines panel={payouts} providerId={null} />} />
      </>
    );
  }

  const stripeLoginProviderId = reader.mockScenario ? null : provider.id;
  const selected = site.status === "live" ? site.page.month : site.month;
  const payouts = loadSitePayouts(provider, reader, selected);
  const summary = site.status === "live" ? <SalesSummaryPanel page={site.page} providerId={linkProviderId} />
    : <p role="alert" className="rounded-2xl bg-warn-pale p-4 text-body text-warn">{SITE_SALES_LOAD_FAILED_TEXT}</p>;
  return (
    <>
      <SalesTop summary={summary} card={
        <Suspense fallback={<SalesPayoutsMessage text={SITE_PAYOUTS_LOADING_TEXT} />}>
          <HostSalesPayoutCard read={payouts} received={site.status === "live" ? site.page.amounts.received : null} />
        </Suspense>
      } />
      <HostSalesLedger label={monthLabelJa(selected)} rows={site.status === "live" ? site.page.rows : []} salesFailed={site.status === "error"} payouts={
        <Suspense fallback={<p role="status" className="py-3 text-body text-muted">{SITE_PAYOUTS_LOADING_TEXT}</p>}>
          <HostSalesPayoutLines read={payouts} providerId={stripeLoginProviderId} />
        </Suspense>
      } />
    </>
  );
}

function SalesTop({ summary, card }: { summary: ReactNode; card: ReactNode }) {
  return <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(15rem,1fr)] lg:gap-8">{summary}{card}</div>;
}

async function HostSalesPayoutCard({ read, received }: { read: PayoutsRead; received: number | null }) {
  const payouts = await read;
  if (payouts.status === "closed") return null;
  if (payouts.status === "error") return <SalesPayoutsMessage text={payouts.text} failed />;
  return <SalesPayoutCard panel={payouts.panel} received={received} />;
}

async function HostSalesPayoutLines({ read, providerId }: { read: PayoutsRead; providerId: string | null }) {
  const payouts = await read;
  if (payouts.status === "closed") return <SalesPayoutLines providerId={providerId} message="口座への入金は表示できません。" />;
  if (payouts.status === "error") return <SalesPayoutLines providerId={providerId} failed message={payouts.text} />;
  return <SalesPayoutLines panel={payouts.panel} providerId={providerId} />;
}
