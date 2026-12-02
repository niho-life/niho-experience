import Link from "next/link";
import type { AnalyticsDemand, AnalyticsDiscovery, AnalyticsEngagement, AnalyticsInsight } from "@/host/analytics-insights";
import { ANALYTICS_NOT_COUNTED } from "@/host/analytics";
import { AnalyticsSection } from "./HostAnalytics";
import { HostAnalyticsDemandCalendar } from "./HostAnalyticsDemandCalendar";
import { HOST_HEADING } from "./host-ui";

/*
 * 分析タブの日程の需要・エンゲージメント・見つかり方（ファクト）と、末尾の「インサイト」（NIHO の読み取り）（#947）。数は `host/analytics-insights.ts`。
 * ファクトと意見を分ける：ファクトの節は数と割合だけで、良好・要改善・目安・色の判定を付けない。読み取りは「インサイト」の節にだけ。
 * 見出しは短い名詞。棒には必ず数を添える。
 */

const LINK = "text-action-sm inline-flex min-h-11 items-center underline decoration-1 underline-offset-4 hover:text-moss";
const FACT_BOX = "rounded-xl bg-sand px-4 py-3";

/**
 * 流入経路の下：カードの表示とクリック（自前の計測）、検索の表示・クリック・平均の掲載順位と主な検索語（Search Console、#950）。ファクトだけ。
 * 検索は自前の計測と関係なく出す（数え始める前でも）。データの遅れ（最後に取り込んだ日）を小さく添え、止まっていても隠さない。
 */
export function AnalyticsDiscoveryFacts({ discovery }: { discovery: AnalyticsDiscovery | null }) {
  if (!discovery) return null;
  const count = (value: number) => value.toLocaleString("ja-JP");
  const clicks = (value: { clicks: number; rate: string | null }) => `クリック ${count(value.clicks)}${value.rate ? `（${value.rate}）` : ""}`;
  const { cards, search } = discovery;
  return (
    <dl data-analytics-discovery className="mt-4 grid items-start gap-3 sm:grid-cols-2">
      <div className={FACT_BOX}>
        <dt className="text-meta text-muted">カードの表示（一覧・カテゴリ・トップ・記事・ほかの体験）</dt>
        <dd className={cards && cards !== "not_counted" ? "text-label mt-0.5 tabular-nums" : "text-meta mt-0.5 text-muted"}>
          {cards === "not_counted" ? ANALYTICS_NOT_COUNTED : cards ? `${count(cards.impressions)}回・${clicks(cards)}` : "まだありません"}
        </dd>
      </div>
      <div className={FACT_BOX}>
        <dt className="text-meta text-muted">検索での表示（Google）{search?.through ? <span data-analytics-search-through>{`　${search.through}`}</span> : null}</dt>
        <dd data-analytics-search className={search ? "mt-0.5" : "text-meta mt-0.5 text-muted"}>
          {search ? (
            <>
              <span className="text-label block tabular-nums">{`${count(search.impressions)}回・${clicks(search)}${search.position ? `・平均の掲載順位 ${search.position}` : ""}`}</span>
              {search.note ? <span data-analytics-search-note className="text-meta block text-muted">{search.note}</span> : null}
              {search.queries.length ? (
                <details data-analytics-search-queries className="mt-2">
                  <summary className="text-action-sm inline-flex min-h-11 cursor-pointer items-center underline decoration-1 underline-offset-4 hover:text-moss">主な検索語（{search.queries.length}）</summary>
                  <table className="text-meta mt-1 w-full table-fixed border-collapse">
                    <caption className="sr-only">主な検索語の表示とクリック</caption>
                    <thead className="text-muted">
                      <tr>
                        <th scope="col" className="text-nav py-1 text-left">検索語</th>
                        <th scope="col" className="text-nav w-16 py-1 text-right">表示</th>
                        <th scope="col" className="text-nav w-16 py-1 text-right">クリック</th>
                      </tr>
                    </thead>
                    <tbody>
                      {search.queries.map((query) => (
                        <tr key={query.query} className="border-t border-line">
                          <th scope="row" className="text-meta py-1.5 pr-2 text-left [overflow-wrap:anywhere]">{query.query}</th>
                          <td className="py-1.5 text-right tabular-nums">{count(query.impressions)}</td>
                          <td className="py-1.5 text-right tabular-nums">{count(query.clicks)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              ) : null}
            </>
          ) : "検索のデータはまだつながっていません"}
        </dd>
      </div>
    </dl>
  );
}

/** 一覧で日付を探した人（#965、ファクト）：数だけ。判定・目安・色は付けない。 */
function ListSearch({ listSearch }: { listSearch: AnalyticsDemand["listSearch"] }) {
  if (!listSearch) return null;
  const { total, lines } = listSearch;
  const people = (value: number) => `${value.toLocaleString("ja-JP")}人`;
  const within = total ? [total.none ? `開催なし ${people(total.none)}` : "", total.full ? `満席 ${people(total.full)}` : ""].filter(Boolean).join("・") : "";
  return (
    <div data-analytics-list-search className={`mt-3 space-y-1 ${FACT_BOX}`}>
      <p className="text-meta text-muted">一覧で日付を探した人</p>
      {/* 折り返すのは、合計と内訳のあいだ、日と日のあいだだけ（日の中では割らない） */}
      {total ? <p className="text-label tabular-nums"><span className="inline-block">{people(total.count)}</span>{within ? <span className="inline-block">（うち{within}）</span> : null}</p> : null}
      {lines.map((line) => (
        <p key={line.label} className="text-body [overflow-wrap:anywhere]">
          <span className="inline-block">{line.label}：</span>
          {line.days.map((day, index) => <span key={day} className="inline-block">{day}{index < line.days.length - 1 ? "・" : ""}</span>)}
        </p>
      ))}
      {!total && !lines.length ? <p className="text-meta text-muted">体験を選ぶと、人数が出ます。</p> : null}
    </div>
  );
}

function Demand({ demand }: { demand: AnalyticsDemand | null }) {
  if (!demand) return <p className="text-body text-muted">{ANALYTICS_NOT_COUNTED}</p>;
  if (demand.total === 0) return <><p className="text-body text-muted">この期間に選ばれた日は、まだありません。</p><ListSearch listSearch={demand.listSearch} /></>;
  return (
    <>
      {demand.shownTotal === 0 ? <p className="text-meta mb-3 text-muted">今月と来月に選ばれた日は、まだありません（選ばれた日は、もっと先の月です）。</p> : null}
      <div className="hidden md:block"><HostAnalyticsDemandCalendar months={demand.months} /></div>
      <ul aria-label="よく選ばれた曜日" className="flex flex-col gap-2 md:hidden">
        {demand.weekdays.map((day) => (
          <li key={day.label} className="text-body flex justify-between gap-3 rounded-xl bg-sand px-3 py-2.5">
            <span className="shrink-0">{day.label}</span>
            <span className="text-right tabular-nums">{day.count.toLocaleString("ja-JP")}人{day.unavailable ? `（うち開催なし・満席 ${day.unavailable.toLocaleString("ja-JP")}人）` : ""}</span>
          </li>
        ))}
      </ul>
      {demand.unavailableShare ? <p className="text-meta mt-3 text-muted">選ばれた日のうち、選んだときに開催なし・満席だった日：<span className="tabular-nums">{demand.unavailableShare}</span></p> : null}
      {demand.unmet.length ? (
        <div data-analytics-unmet className={`mt-3 space-y-1 ${FACT_BOX}`}>
          {demand.unmet.map((line) => <p key={line} className="text-body [overflow-wrap:anywhere]">{line}</p>)}
        </div>
      ) : null}
      <ListSearch listSearch={demand.listSearch} />
    </>
  );
}

function Engagement({ engagement }: { engagement: AnalyticsEngagement | null }) {
  if (!engagement) return <p className="text-body text-muted">{ANALYTICS_NOT_COUNTED}</p>;
  const stats = [
    { label: "滞在時間（中央値）", value: engagement.medianDwell },
    { label: "直帰（10秒未満）", value: engagement.bounce },
    { label: "英語", value: engagement.english },
    { label: "日本語", value: engagement.japanese },
  ];
  return (
    <>
      <p className="text-meta mb-3 text-muted">閲覧した人のうち、ここまで読んだ人</p>
      <ul className="flex flex-col gap-3">
        {engagement.reads.map((read) => (
          <li key={read.key} data-analytics-read={read.key} className="grid grid-cols-[72px_minmax(0,1fr)_auto] items-center gap-3">
            <span>{read.label}</span>
            <span aria-hidden="true" className="block h-2.5 overflow-hidden rounded-full bg-sand"><span className="block h-full rounded-full bg-leaf" style={{ width: `${read.width}%` }} /></span>
            <span className="text-label min-w-12 text-right tabular-nums">{read.pct}</span>
          </li>
        ))}
      </ul>
      <dl className="mt-5 grid grid-cols-2 gap-3">
        {stats.map((stat) => (
          <div key={stat.label} className={FACT_BOX}>
            <dt className="text-meta text-muted">{stat.label}</dt>
            <dd className={`${HOST_HEADING} text-heading mt-0.5 tabular-nums`}>{stat.value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export function AnalyticsDemandAndEngagement({ demand, engagement }: { demand: AnalyticsDemand | null; engagement: AnalyticsEngagement | null }) {
  return (
    <div className="mt-12 grid gap-4 md:mt-14 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:gap-6">
      <section id="analytics-demand" aria-labelledby="analytics-demand-title" className="min-w-0 scroll-mt-24 rounded-[20px] border border-line px-4 py-5 md:px-6 md:py-6">
        <h2 id="analytics-demand-title" className={`${HOST_HEADING} text-section`}>日程の需要</h2>
        <p className="text-meta mt-1 mb-4 text-muted">選ばれた日の人数（期間のあいだに選ばれた日）。開催の有無は今日から90日。</p>
        <Demand demand={demand} />
      </section>
      <section id="analytics-engagement" aria-labelledby="analytics-engagement-title" className="min-w-0 rounded-[20px] border border-line px-4 py-5 md:px-6 md:py-6">
        <h2 id="analytics-engagement-title" className={`${HOST_HEADING} text-section mb-4`}>エンゲージメント</h2>
        <Engagement engagement={engagement} />
      </section>
    </div>
  );
}

/**
 * ページの末尾の「インサイト」：ここだけが NIHO の読み取り（見出しの下に、そう書く）。事実 → 読み取り（言い切らない）→ 見てみる先、を最大3つ。
 * 判定のチップや色は使わない。根拠の数が少なければ出さない。
 */
export function AnalyticsInsightsSection({ insights }: { insights: readonly AnalyticsInsight[] | null }) {
  return (
    <AnalyticsSection id="analytics-insights" title="インサイト">
      <p className="text-meta -mt-2 mb-4 text-muted">数から読み取れることを、NIHO がまとめたものです。</p>
      {insights === null
        ? <p className="text-body text-muted">{ANALYTICS_NOT_COUNTED}</p>
        : insights.length === 0
          ? <p className="text-body text-muted">いまの数から、まとめられることはありません。</p>
          : (
            <ol className="flex flex-col gap-3">
              {insights.map((insight) => (
                <li key={insight.key} data-analytics-insight={insight.key} className="rounded-[20px] border border-line px-5 py-4 md:px-6">
                  <p className="text-label [overflow-wrap:anywhere]">{insight.fact}</p>
                  <p className="text-body mt-1 text-muted [overflow-wrap:anywhere]">{insight.reading}</p>
                  {insight.link
                    ? insight.link.href.startsWith("#")
                      ? <a href={insight.link.href} className={`${LINK} mt-1`}>{insight.link.label}</a>
                      : <Link href={insight.link.href} className={`${LINK} mt-1`}>{insight.link.label}</Link>
                    : null}
                </li>
              ))}
            </ol>
          )}
    </AnalyticsSection>
  );
}
