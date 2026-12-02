import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AnalyticsByExperience, AnalyticsCountingNotice, AnalyticsFootnote, AnalyticsFunnel, AnalyticsKpis, AnalyticsSources } from "@/components/host/HostAnalytics";
import { HostAnalyticsExperienceSelect } from "@/components/host/HostAnalyticsExperienceSelect";
import { AnalyticsDemandAndEngagement, AnalyticsDiscoveryFacts, AnalyticsInsightsSection } from "@/components/host/HostAnalyticsInsights";
import { HostNotice } from "@/components/host/HostNotice";
import { HostRegisterPrompt } from "@/components/host/HostRegisterPrompt";
import { HostReload } from "@/components/host/HostReload";
import { HostSegmented } from "@/components/host/HostSegmented";
import { HostShareLinks } from "@/components/host/HostShareLinks";
import { HostSubHeader } from "@/components/host/HostSubHeader";
import { HostPageBody } from "@/components/host/ui";
import { ANALYTICS_DEFAULT_PERIOD, ANALYTICS_PERIODS, analyticsPeriod, analyticsPeriodDays, analyticsView, type AnalyticsPeriodDays } from "@/host/analytics";
import { analyticsInsights } from "@/host/analytics-insights";
import { analyticsToday, loadHostAnalytics, loadHostAnalyticsAvailability, loadHostAnalyticsSearch } from "@/host/analytics-server";
import { hostPageContext } from "@/host/data";
import { HOST_ANALYTICS_PATH, HOST_CALENDAR_PATH, HOST_EXPERIENCES_PATH, HOST_MENU_PATH, hostCalendarExperiencePath, withQuery } from "@/lib/host/routes";
import { siteOrigin } from "@/lib/host/server";
import { withShownHost } from "@/host/shown-host";

export const metadata: Metadata = { title: "分析" };

type SearchParams = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? null;

/**
 * 分析（#946、Epic #944 の2本目）：体験のページが見られた数から予約までを、期間（7日・30日・90日、昨日まで）と体験で見る。
 * OWNER とメンバーが見られる（体験の担当者 operator は見ない）。共有リンクを作る・消すのは OWNER。PC はヘッダーの「メッセージ」の右、
 * スマホは「メニュー」から（‹ メニュー で戻る）。数え方は docs/host-analytics.md。
 */
async function HostAnalyticsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const context = await hostPageContext(query);
  // The console layout shows sign-in, refresh and error states.
  if (!context) return null;
  const { provider, providerNotFound } = context;
  if (!provider) return <HostRegisterPrompt title="分析" providerNotFound={providerNotFound} />;
  if (!provider.memberRole) notFound();

  const days = analyticsPeriodDays(query.period);
  const requestedExperience = first(query.experience);
  const period = analyticsPeriod(days, analyticsToday());
  const href = (values: { period?: AnalyticsPeriodDays; experience?: string | null }) => withQuery(HOST_ANALYTICS_PATH, {
    period: (values.period ?? days) === ANALYTICS_DEFAULT_PERIOD ? null : String(values.period ?? days),
    experience: values.experience === undefined ? requestedExperience : values.experience,
  });
  const menuHref = HOST_MENU_PATH;
  const load = await loadHostAnalytics(provider, { ...period, productId: requestedExperience });

  const head = (controls?: ReactNode, subtitle?: string) => (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        <h1 className="text-title font-display">分析</h1>
        {subtitle ? <p data-analytics-period className="text-meta mt-1.5 text-muted">{subtitle}</p> : null}
      </div>
      {controls}
    </div>
  );
  const pageNotice = providerNotFound ? <div className="mt-6"><HostNotice tone="stop">指定されたホストを開けませんでした。利用できる分析を表示しています。</HostNotice></div> : null;

  if (load.status !== "ok") {
    if (load.status === "forbidden" && !providerNotFound) notFound();
    return (
      <>
        <HostSubHeader backHref={menuHref} backLabel="メニュー" title="" />
        <HostPageBody width="page">
          {head()}
          {pageNotice}
          <div className="mt-8"><HostReload href={href({})}>分析を読み込めませんでした。</HostReload></div>
        </HostPageBody>
      </>
    );
  }

  const view = analyticsView(load.data, { period, productId: requestedExperience, origin: siteOrigin() });
  const periods = ANALYTICS_PERIODS.map((value) => ({ key: String(value), label: `${value}日`, href: href({ period: value }) }));
  const experienceOptions = [
    { key: "", label: `すべての体験（${view.experiences.length}）`, href: href({ experience: null }) },
    ...view.experiences.map((experience) => ({ key: experience.id, label: experience.title, href: href({ experience: experience.id }) })),
  ];
  const subtitle = [view.periodLabel, view.comparisonLabel].filter(Boolean).join("・");
  const slugs = Object.fromEntries(load.data.products.flatMap((product) => (product.slug ? [[product.id, product.slug] as const] : [])));
  const shareLinksHref = "#share-links";
  // ヒント・診断・日程の需要・エンゲージメント（#947）
  // 開催の有無は、数え始める前は読まない。検索（Search Console）は自前の計測と関係なく、期間と体験に合わせていつも読む（#950）
  const [availability, search] = await Promise.all([
    view.counting.kind === "none" ? Promise.resolve(new Map()) : loadHostAnalyticsAvailability(provider, load.data, { productId: view.selected?.id ?? null, today: load.today }),
    loadHostAnalyticsSearch(provider, { from: period.from, to: period.to, productId: view.selected?.id ?? null, mockScenario: context.session.mockScenario }),
  ]);
  // The console keeps the host chosen (#964): links to its pages name none, but カレンダー's for an experience (it never guesses the host).
  const experienceHref = (id: string, edit?: string) => withQuery(`${HOST_EXPERIENCES_PATH}/${encodeURIComponent(id)}`, { edit });
  const insights = analyticsInsights(load.data, view, {
    today: load.today, availability, search,
    links: {
      calendar: (id) => id ? hostCalendarExperiencePath(provider.id, id) : HOST_CALENDAR_PATH,
      experiences: HOST_EXPERIENCES_PATH,
      experience: (id) => experienceHref(id),
      price: (id) => experienceHref(id, "price"),
      shareLinks: shareLinksHref,
    },
  });

  return (
    <>
      <HostSubHeader backHref={menuHref} backLabel="メニュー" title="" />
      <HostPageBody width="page">
        {head(
          <div className="flex w-full flex-wrap items-center gap-3 md:w-auto">
            <span className="w-full md:w-auto"><HostSegmented label="期間" current={String(days)} items={periods} stretch="sm" /></span>
            <HostAnalyticsExperienceSelect current={view.selected?.id ?? ""} options={experienceOptions} />
          </div>,
          subtitle,
        )}
        {pageNotice}
        <AnalyticsCountingNotice view={view} />
        <AnalyticsKpis kpis={view.kpis} />
        <AnalyticsFunnel steps={view.funnel} />
        <AnalyticsSources rows={view.sources} unattributedBookings={view.unattributedBookings} shareLinksHref={shareLinksHref} notCounted={view.counting.kind === "none"}>
          <AnalyticsDiscoveryFacts discovery={insights.discovery} />
        </AnalyticsSources>
        <AnalyticsDemandAndEngagement demand={insights.demand} engagement={insights.engagement} />
        {view.selected === null ? <AnalyticsByExperience rows={view.byExperience} hrefOf={(id) => href({ experience: id })} notCounted={view.counting.kind === "none"} /> : null}
        <HostShareLinks
          links={view.shareLinks}
          canManage={provider.memberRole === "OWNER"}
          experiences={view.experiences}
          selectedId={view.selected?.id ?? null}
          providerId={provider.id}
          origin={siteOrigin()}
          slugs={slugs}
        />
        {/* ここまでがファクト。NIHO の読み取りは末尾の「インサイト」にだけ（#947、ファクトと意見を分ける） */}
        <AnalyticsInsightsSection insights={insights.insights} />
        <AnalyticsFootnote />
      </HostPageBody>
    </>
  );
}

// The frame takes its host from the page it is around (#964).
export default withShownHost(HostAnalyticsPage);
