import Link from "next/link";
import type { AnalyticsDemand, AnalyticsEngagement, AnalyticsHint, AnalyticsLens, LensStatus } from "@/host/analytics-insights";
import { ANALYTICS_NOT_COUNTED } from "@/host/analytics";
import { AnalyticsSection } from "./HostAnalytics";
import { HostAnalyticsDemandCalendar } from "./HostAnalyticsDemandCalendar";
import { HOST_HEADING, hostActionClass } from "./host-ui";

/*
 * 分析タブのヒント・診断・日程の需要・エンゲージメント（#947）。数と判定は `host/analytics-insights.ts` が作る。
 * 見出しは短い名詞。判定は色と字の両方（「要改善」などの字を必ず出す）。棒には必ず数を添える。
 */

const CHIP: Readonly<Record<LensStatus, string>> = {
  good: "bg-leaf-pale text-moss",
  improve: "bg-warn-pale text-warn",
  short: "bg-sand text-muted",
};
const LINK = "text-action-sm inline-flex min-h-11 items-center underline decoration-1 underline-offset-4 hover:text-moss";

export function AnalyticsHintPanel({ hint }: { hint: AnalyticsHint }) {
  return (
    <section aria-labelledby="analytics-hint-title" data-analytics-hint className="mt-8 grid gap-5 rounded-[20px] bg-leaf-pale px-5 py-5 md:mt-10 md:grid-cols-[minmax(0,1fr)_auto] md:items-center md:gap-6 md:px-8 md:py-7">
      <div className="min-w-0">
        <h2 id="analytics-hint-title" className={`${HOST_HEADING} text-heading text-moss`}>ヒント</h2>
        <p className={`${HOST_HEADING} text-section mt-1.5 text-ink`}>{hint.title}</p>
        {hint.fact ? <p className="text-body mt-2 text-muted">{hint.fact}</p> : null}
      </div>
      <div className="flex flex-col items-stretch gap-1 md:items-center">
        <Link href={hint.action.href} className={hostActionClass("primary")}>{hint.action.label}</Link>
        {hint.secondary ? <a href={hint.secondary.href} className={`${LINK} justify-center`}>{hint.secondary.label}</a> : null}
      </div>
    </section>
  );
}

export function AnalyticsLenses({ lenses, searchNote }: { lenses: readonly AnalyticsLens[]; searchNote: string | null }) {
  return (
    <AnalyticsSection id="analytics-lenses" title="診断">
      <div className="grid gap-3 sm:grid-cols-2 md:gap-4 lg:grid-cols-4">
        {lenses.map((lens) => (
          <article key={lens.key} data-analytics-lens={lens.key} data-status={lens.status} className="flex min-w-0 flex-col gap-2.5 rounded-[20px] border border-line px-5 py-4 md:py-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className={`${HOST_HEADING} text-heading`}>{lens.title}</h3>
              <span className={`text-nav shrink-0 rounded-full px-2.5 py-0.5 ${CHIP[lens.status]}`}>{lens.statusLabel}</span>
            </div>
            {lens.evidence ? <p className="text-body flex-1 [overflow-wrap:anywhere]">{lens.evidence}</p> : <span className="flex-1" />}
            {lens.action.href.startsWith("#")
              ? <a href={lens.action.href} className={LINK}>{lens.action.label}</a>
              : <Link href={lens.action.href} className={LINK}>{lens.action.label}</Link>}
          </article>
        ))}
      </div>
      {searchNote ? <p data-analytics-search-note className="text-meta mt-3 text-muted">{searchNote}</p> : null}
    </AnalyticsSection>
  );
}

function Demand({ demand }: { demand: AnalyticsDemand | null }) {
  if (!demand) return <p className="text-body text-muted">{ANALYTICS_NOT_COUNTED}</p>;
  if (demand.total === 0) return <p className="text-body text-muted">この期間に選ばれた日は、まだありません。</p>;
  return (
    <>
      {demand.shownTotal === 0 ? <p className="text-meta mb-3 text-muted">今月と来月に選ばれた日は、まだありません（選ばれた日は、もっと先の月です）。</p> : null}
      <div className="hidden md:block"><HostAnalyticsDemandCalendar months={demand.months} /></div>
      <ul aria-label="よく選ばれた曜日" className="flex flex-col gap-2 md:hidden">
        {demand.weekdays.map((day) => (
          <li key={day.label} className={`text-body flex justify-between gap-3 rounded-xl px-3 py-2.5 ${day.note ? "bg-warn-pale text-warn" : "bg-sand"}`}>
            <span>{day.label}</span>
            <span className="tabular-nums">{day.note ? `${day.note}・` : ""}{day.count.toLocaleString("ja-JP")}人</span>
          </li>
        ))}
      </ul>
      {demand.unmet.length ? (
        <div data-analytics-unmet className="mt-4 space-y-1 rounded-xl bg-warn-pale px-4 py-3 text-warn">
          {demand.unmet.map((line) => <p key={line} className="text-label [overflow-wrap:anywhere]">{line}</p>)}
        </div>
      ) : null}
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
            <span aria-hidden="true" className="block h-2.5 overflow-hidden rounded-full bg-sand"><span className="block h-full rounded-full bg-moss" style={{ width: `${read.width}%` }} /></span>
            <span className="text-label min-w-12 text-right tabular-nums">{read.pct}</span>
          </li>
        ))}
      </ul>
      <dl className="mt-5 grid grid-cols-2 gap-3">
        {stats.map((stat) => (
          <div key={stat.label} className="rounded-xl bg-sand px-4 py-3">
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
