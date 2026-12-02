import Link from "next/link";
import type { ReactNode } from "react";
import type { AnalyticsExperienceRow, AnalyticsFunnelStep, AnalyticsKpi, AnalyticsSourceRow, AnalyticsView } from "@/host/analytics";
import { ANALYTICS_NOT_COUNTED, japaneseDay } from "@/host/analytics";
import { HostIcon } from "./HostIcon";
import { HostNotice } from "./HostNotice";
import { HOST_HEADING, HOST_SURFACE } from "./host-ui";

/*
 * 分析タブ（#946）の節：まとめ・ファネル・流入経路・体験別（共有リンクは HostShareLinks）。数は `host/analytics.ts` が作る。
 * 見出しは短い名詞。グラフは横の棒だけで、棒には必ず数を添える（棒は飾り：aria-hidden）。色だけで伝えない（最大の離脱は字でも書く）。
 */

const SECTION = "mt-12 md:mt-14";
/** The traveler site's privacy page has its own root layout: a plain link loads it. */
const PRIVACY_PATH = "/privacy";
const SECTION_TITLE = `${HOST_HEADING} text-section text-ink`;
const TRACK = "block h-2.5 overflow-hidden rounded-full bg-sand md:h-3.5";

function Bar({ width, tone = "leaf" }: { width: number; tone?: "leaf" | "warn" | "moss" }) {
  const fill = tone === "warn" ? "bg-warn" : tone === "moss" ? "bg-moss" : "bg-leaf";
  return <span aria-hidden="true" className={TRACK}><span className={`block h-full rounded-full ${fill}`} style={{ width: `${width}%` }} /></span>;
}

export function AnalyticsSection({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={`${SECTION} scroll-mt-24`}>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 md:mb-5">
        <h2 id={`${id}-title`} className={SECTION_TITLE}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** 数え始める前・途中から：0 と読ませない。 */
export function AnalyticsCountingNotice({ view }: { view: AnalyticsView }) {
  const { counting, previousCounting } = view;
  if (counting.kind === "full") {
    // 今の期間は全部数えていて、前の期間は途中から：比べない理由を、今の期間が途中からのときと同じ言い方で。
    if (previousCounting.kind !== "partial") return null;
    return <div className="mt-6"><HostNotice tone="warn">{japaneseDay(previousCounting.since)}から数えています。前の期間は途中からしか数えていないので、前の期間とは比べません。</HostNotice></div>;
  }
  if (counting.kind === "partial") {
    return <div className="mt-6"><HostNotice tone="warn">{japaneseDay(counting.since)}から数えています。それより前の日は、まだ数えていません（ファネルと予約率は、数えている日だけの数です）。前の期間とは比べません。</HostNotice></div>;
  }
  return (
    <div className="mt-6">
      <HostNotice tone="warn">
        {counting.since
          ? `この期間は、まだ数えていません。${japaneseDay(counting.since)}から数えています（その日の数は、日付が変わると出ます）。`
          : "まだ数えていません。数え始めると、次の日からここに数が出ます。"}
      </HostNotice>
    </div>
  );
}

export function AnalyticsKpis({ kpis }: { kpis: readonly AnalyticsKpi[] }) {
  return (
    <section aria-label="まとめ" className="mt-8 grid grid-cols-2 gap-3 md:mt-10 md:grid-cols-4 md:gap-4">
      {kpis.map((kpi) => (
        <div key={kpi.key} data-analytics-kpi={kpi.key} className="min-w-0 rounded-[20px] border border-line px-4 py-4 md:px-6 md:py-5">
          <p className="text-meta text-muted">{kpi.label}</p>
          <p className={`mt-1 tabular-nums [overflow-wrap:anywhere] ${kpi.value === ANALYTICS_NOT_COUNTED ? "text-body text-muted" : "text-title font-sans"}`}>{kpi.value}</p>
          <p className={`text-nav mt-1 tabular-nums ${kpi.compared ? "text-moss" : "text-muted"}`}>{kpi.delta}</p>
        </div>
      ))}
    </section>
  );
}

function FunnelRow({ step }: { step: AnalyticsFunnelStep }) {
  return (
    <li data-analytics-funnel={step.key} data-worst={step.worst ? "" : undefined} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2.5 rounded-2xl border px-4 py-3.5 md:grid-cols-[200px_minmax(0,1fr)_150px] md:gap-x-5 md:px-5 ${step.worst ? "border-warn/40 bg-warn-pale" : "border-line"}`}>
      <span className="text-label">{step.label}</span>
      <span className="col-span-2 row-start-2 md:col-span-1 md:col-start-2 md:row-start-1"><Bar width={step.width} tone={step.worst ? "warn" : step.key === "booking" ? "moss" : "leaf"} /></span>
      <span className="text-right tabular-nums md:col-start-3 md:row-start-1">
        <span className="text-heading">{step.countText}</span>
        {step.rateText ? <span className={`text-nav block ${step.worst ? "text-warn" : "text-muted"}`}>{step.rateText}{step.worst ? "　最大の離脱" : null}</span> : null}
      </span>
    </li>
  );
}

export function AnalyticsFunnel({ steps }: { steps: readonly AnalyticsFunnelStep[] }) {
  return (
    <AnalyticsSection id="analytics-funnel" title="ファネル" aside={<p className="text-meta text-muted">人数・前の段からの割合</p>}>
      {steps.length
        ? <ol className="flex flex-col gap-2.5">{steps.map((step) => <FunnelRow key={step.key} step={step} />)}</ol>
        : <p className="text-body text-muted">{ANALYTICS_NOT_COUNTED}</p>}
    </AnalyticsSection>
  );
}

export function AnalyticsSources({ rows, unattributedBookings, shareLinksHref, notCounted }: { rows: readonly AnalyticsSourceRow[]; unattributedBookings: number | null; shareLinksHref: string; notCounted: boolean }) {
  if (notCounted) {
    return <AnalyticsSection id="analytics-sources" title="流入経路"><p className="text-body text-muted">{ANALYTICS_NOT_COUNTED}</p></AnalyticsSection>;
  }
  return (
    <AnalyticsSection id="analytics-sources" title="流入経路" aside={<a href={shareLinksHref} className="text-action-sm min-h-11 inline-flex items-center underline decoration-1 underline-offset-4 hover:text-moss">共有リンク</a>}>
      {rows.length ? (
        <div className={`${HOST_SURFACE} overflow-hidden`}>
          <table className="w-full table-fixed border-collapse text-left">
            <caption className="sr-only">流入経路ごとの閲覧・日程の確認・予約</caption>
            <colgroup>
              <col />
              <col className="w-14 md:w-[38%]" />
              <col className="w-14 md:w-24" />
              <col className="w-[68px] md:w-24" />
            </colgroup>
            <thead className="text-muted">
              <tr>
                <th scope="col" className="text-nav px-4 py-3 md:px-6 md:py-4">経路</th>
                <th scope="col" className="text-nav px-2 py-3 text-right md:px-3 md:py-4 md:text-left">閲覧</th>
                <th scope="col" className="text-nav px-2 py-3 text-right md:px-3 md:py-4">日程</th>
                <th scope="col" className="text-nav py-3 pr-4 pl-2 text-right md:px-6 md:py-4">予約</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} data-analytics-source={row.key} className="border-t border-line align-middle">
                  <th scope="row" className="text-label px-4 py-3.5 [overflow-wrap:anywhere] md:px-6 md:py-4">
                    {row.name}
                    {row.detail ? <span className="text-meta block text-muted">{row.detail}</span> : null}
                  </th>
                  <td className="px-2 py-3.5 md:px-3 md:py-4">
                    <span className="flex items-center justify-end gap-3">
                      <span className="hidden flex-1 md:block"><Bar width={row.width} /></span>
                      <span className="text-label whitespace-nowrap tabular-nums md:min-w-12 md:text-right">{row.viewsText}</span>
                    </span>
                  </td>
                  <td className="px-2 py-3.5 text-right whitespace-nowrap tabular-nums md:px-3 md:py-4">{row.datesText}</td>
                  <td className="py-3.5 pr-4 pl-2 text-right whitespace-nowrap tabular-nums md:px-6 md:py-4"><span className="text-label">{row.bookingsText}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="text-body text-muted">この期間に見た人は、まだいません。</p>}
      <p className="text-meta mt-3 text-muted">
        予約の経路は、予約に印が残るもの（共有リンク・SNS の utm・埋め込み）だけ分かります。ほかの予約は「—」
        {unattributedBookings === null ? "（経路の分からない予約の件数は、伏せた数が分からないように出していません）"
          : unattributedBookings > 0 ? `（経路の分からない予約：${unattributedBookings.toLocaleString("ja-JP")}件）` : ""}
        {"。経路ごとの数は 1〜4 を「5未満」と書き、5人未満の経路は「少ない経路」にまとめています。"}
      </p>
    </AnalyticsSection>
  );
}

type ExperienceNote = { readonly text: string; readonly tone: "warn" | "moss" };

function ExperienceRow({ row, href, note }: { row: AnalyticsExperienceRow; href: string; note: ExperienceNote | undefined }) {
  const stat = (label: string, value: string) => (
    <span className="text-right tabular-nums"><span className="text-meta block text-muted">{label}</span><span className="text-label">{value}</span></span>
  );
  return (
    <li className="border-t border-line first:border-t-0">
      <Link href={href} data-analytics-experience={row.id} className="grid grid-cols-[repeat(3,minmax(0,1fr))_20px] items-center gap-x-3 gap-y-2 px-4 py-4 hover:bg-sand md:grid-cols-[minmax(0,1fr)_repeat(3,110px)_24px] md:gap-x-4 md:px-6 md:py-5">
        <span className="col-span-4 min-w-0 md:col-span-1">
          <span className="text-label block [overflow-wrap:anywhere]">{row.title}</span>
          {/* 体験別の一言（#947）：要改善の見方1つ、またはみな良好 */}
          {note ? <span data-analytics-experience-note className={`text-nav ${note.tone === "warn" ? "text-warn" : "text-moss"}`}>{note.text}</span> : null}
        </span>
        {stat("閲覧", row.viewsText)}
        {stat("予約", row.bookingsText)}
        {stat("予約率", row.rateText)}
        <HostIcon name="chevronRight" outline className="size-5 text-muted" />
      </Link>
    </li>
  );
}

export function AnalyticsByExperience({ rows, hrefOf, notCounted, notes = new Map() }: { rows: readonly AnalyticsExperienceRow[]; hrefOf: (id: string) => string; notCounted: boolean; notes?: ReadonlyMap<string, ExperienceNote> }) {
  if (notCounted) {
    return <AnalyticsSection id="analytics-experiences" title="体験別"><p className="text-body text-muted">{ANALYTICS_NOT_COUNTED}</p></AnalyticsSection>;
  }
  return (
    <AnalyticsSection id="analytics-experiences" title="体験別">
      {rows.length
        ? <ul className={`${HOST_SURFACE} overflow-hidden`}>{rows.map((row) => <ExperienceRow key={row.id} row={row} href={hrefOf(row.id)} note={notes.get(row.id)} />)}</ul>
        : <p className="text-body text-muted">公開中の体験は、まだありません。</p>}
    </AnalyticsSection>
  );
}

export function AnalyticsFootnote() {
  return (
    <div className="text-meta mt-14 space-y-1 border-t border-line pt-5 text-muted">
      <p>数え方：NIHO Travel が自分で数えています。cookie は使わず、だれが見たかは分かりません。「トラッキングしない」設定の人は数えません。くわしくは<a href={PRIVACY_PATH} className="underline underline-offset-4 hover:text-ink">プライバシー</a>へ。</p>
      <p>数は昨日まで（日本時間）。今日の分は、日付が変わると出ます。人数は日ごとの人数の合計です（同じ人が別の日にも見れば、2人と数えます）。予約は確定したもので、あとで取り消した予約は含みません。</p>
    </div>
  );
}
