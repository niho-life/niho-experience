import Link from "next/link";
import type { SalesPayoutNotice } from "@/host/payout";
import { monthKey, monthLabelJa, rowDate, type SalesMonth } from "@/host/sales";
import { amountLabel, type SalesOverview } from "@/host/sales-overview";
import { SITE_PAYOUTS_EMPTY_TEXT, SITE_PAYOUTS_SCOPE_TEXT, SITE_PAYOUTS_TITLE, type SitePayoutsPanel } from "@/host/site-sales-payouts";
import { HOST_SALES_PATH, withQuery } from "@/lib/host/routes";
import { HostIcon } from "./HostIcon";
import { HostNotice } from "./HostNotice";
import { HostRow } from "./HostRow";
import { HostStripeLogin } from "./HostStripeLogin";
import { hostActionClass } from "./host-ui";
import { StatusPill } from "./ui";

export function SalesPayoutNoticeView({ notice, settingsHref }: { notice: SalesPayoutNotice; settingsHref: string }) {
  if (notice.kind !== "setup") return <div className="mb-8"><HostNotice tone="quiet">{notice.text}</HostNotice></div>;
  return (
    <div className="mb-8">
      <HostNotice tone="warn" action={<Link href={settingsHref} className={hostActionClass("outline", { small: true })}>口座を設定</Link>}>受取口座がまだ使えません</HostNotice>
    </div>
  );
}

export function SalesLoading() {
  return <div className="py-6"><HostNotice tone="quiet">売上を読み込んでいます…</HostNotice></div>;
}

/** 受取額 (the biggest text on the screen), under it the sum it comes from and the count. 次の入金 is a card of its own beside it (#818, #843). */
export function SalesSummaryPanel({ page }: { page: SalesOverview }) {
  const { amounts, payments, free, label } = page;
  return (
    <section aria-label={`${label}の集計`} className="min-w-0">
      <h2 className="text-label text-muted">{label}の受取額</h2>
      <p className="text-display mt-1 tabular-nums [overflow-wrap:anywhere]">{amountLabel(amounts.received)}</p>
      <p className="text-body mt-2 flex flex-wrap gap-x-2 gap-y-0.5 tabular-nums text-muted">
        <span>売上 {amountLabel(amounts.sales)}</span>
        <span>{amounts.fee !== null && amounts.fee < 0 ? "＋" : "−"} 手数料 {amountLabel(amounts.fee === null ? null : Math.abs(amounts.fee))}</span>
        {amounts.refunds !== 0 ? <span>− 返金 {amountLabel(amounts.refunds)}</span> : null}
        {amounts.adjustments !== 0 ? <span>{amounts.adjustments < 0 ? "−" : "＋"} 調整 {amountLabel(Math.abs(amounts.adjustments))}</span> : null}
        <span>・ 支払いのあった予約 {payments}件</span>
        {free > 0 ? <span>・ 無料予約 {free}件</span> : null}
      </p>
    </section>
  );
}

/**
 * The value written over a bar: at most 5 characters, so six of them fit side by side at 320px (6万, 12.3万, 2100万, 1.2億).
 * The exact amount is in the link's name and title.
 */
function compactAmount(value: number | null): string {
  if (value === null) return "—";
  const sign = value < 0 ? "−" : "";
  const size = Math.abs(value);
  if (size >= 100_000_000) return `${sign}${Math.round(size / 10_000_000) / 10}億`;
  if (size >= 10_000) {
    const man = size / 10_000;
    return `${sign}${man >= 100 ? Math.round(man) : Math.round(man * 10) / 10}万`;
  }
  return `${sign}${size.toLocaleString("ja-JP")}`;
}

/** 6か月とも受取額が 0 円のとき、グラフの代わりに言う 1 文（#864）。売上があって全額を返金した月も 0 円なので、「売上がない」とは言わない。 */
export const SALES_CHART_EMPTY_TEXT = "この6か月の受取額は0円です";

const PLOT = 112;
const ABOVE = 30;
const BELOW = 40;
const VALUE_HEIGHT = 24;

/**
 * Six months, one color; the chosen month is dark. A negative month hangs under the line (in the warning color), an unknown one is a dashed line, 0 is a thin line:
 * all of them are still drawn (#843). The value sits over each bar; the link's name carries the exact amount.
 */
export function SalesChart({ page, providerId }: { page: SalesOverview; providerId: string | null }) {
  const href = (month: SalesMonth) => withQuery(HOST_SALES_PATH, { providerId, month: monthKey(month) });
  const max = Math.max(0, ...page.chart.map(({ received }) => received ?? 0));
  const min = Math.min(0, ...page.chart.map(({ received }) => received ?? 0));
  // Nothing but 0 (or unknown) in six months: no bars to scale, so the plot is not left empty (#864); the months stay to choose from.
  const flat = max === 0 && min === 0;
  const plot = flat ? 0 : PLOT;
  const scale = plot / (max - min || 1);
  const baseline = ABOVE + (min === 0 ? plot : max * scale);
  const noSales = page.chart.every(({ received }) => received === 0);
  return (
    <nav aria-label="表示する月">
      {noSales ? <p className="text-body mb-1 text-center text-muted">{SALES_CHART_EMPTY_TEXT}</p> : null}
      <div className="relative grid grid-cols-6 gap-x-2 sm:gap-x-4 lg:gap-x-6" style={{ height: ABOVE + plot + BELOW }}>
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 border-t border-line" style={{ top: baseline }} />
        {page.chart.map(({ month, received }) => {
          const selected = monthKey(month) === monthKey(page.month);
          const height = received === null || received === 0 ? 2 : Math.max(3, Math.abs(received) * scale);
          const negative = received !== null && received < 0;
          const top = negative ? baseline : baseline - height;
          const label = `${monthLabelJa(month)} 受取額 ${received === null ? "確認中" : amountLabel(received)}`;
          const tone = received === null ? "border border-dashed border-muted"
            : negative ? selected ? "bg-danger" : "border border-danger/50 bg-danger-pale"
            : selected ? "bg-moss" : "border border-moss/30 bg-leaf-pale group-hover:border-moss";
          // The value is written beside the link, not in it: a link's visible words must be in its name (the exact amount is there, not "9.6万").
          return (
            <div key={monthKey(month)} className="relative min-w-0">
              <Link href={href(month)} scroll={false} prefetch={false} aria-label={label} title={label}
                aria-current={selected ? "date" : undefined} className="group absolute inset-0 block rounded-md focus-visible:outline-2 focus-visible:outline-moss">
                <span aria-hidden="true" className={`absolute inset-x-0 rounded-lg ${tone}`} style={{ height, top }} />
                <span aria-hidden="true" className={`absolute inset-x-0 bottom-0 text-center ${selected ? "text-label text-ink" : "text-meta text-muted"}`}>{month.month}月</span>
              </Link>
              {/* `text-meta` sets `text-wrap: pretty` in Japanese, which undoes `whitespace-nowrap` (a class) on the same element: the value stays on one line by style. */}
              <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 text-center tabular-nums" style={{ top: (negative ? baseline : top) - VALUE_HEIGHT, height: VALUE_HEIGHT }}>
                <span className={selected ? "text-label text-ink" : "text-meta text-muted"} style={{ whiteSpace: "nowrap" }}>{compactAmount(received)}</span>
              </span>
            </div>
          );
        })}
      </div>
      {page.earlier || page.later ? <div className="mt-2 flex justify-between gap-2">
        {page.earlier ? <Link href={href(page.earlier)} scroll={false} prefetch={false} className={hostActionClass("link", { small: true, extra: "gap-1" })}><HostIcon name="chevronLeft" outline className="size-4" />前の6か月</Link> : <span />}
        {page.later ? <Link href={href(page.later)} scroll={false} prefetch={false} className={hostActionClass("link", { small: true, extra: "gap-1" })}>次の6か月<HostIcon name="chevronRight" outline className="size-4" /></Link> : null}
      </div> : null}
    </nav>
  );
}

/** The card's place while the bank answers or when it could not (Stripe's own sentence stays as it is). */
export function SalesPayoutsMessage({ text, failed = false }: { text: string; failed?: boolean }) {
  return (
    <section aria-label={SITE_PAYOUTS_TITLE} className="min-w-0 lg:max-w-[26rem]">
      <HostNotice tone={failed ? "stop" : "quiet"}>{text}</HostNotice>
    </section>
  );
}

/** 入金の内訳: what the card opens. Stripe 残高 and 当月に入金済み, and the one sentence that NIHO-sold amounts come to this account too. */
export function SalesPayoutBreakdown({ panel, received }: { panel: SitePayoutsPanel; received: number | null }) {
  const emphasize = received === 0 && panel.hasBalance;
  return (
    <>
      <dl className="mt-6 text-body">
        <div className="pb-4">
          <dt className="text-muted">次の入金</dt>
          <dd className="text-section mt-0.5 break-words tabular-nums">{panel.next?.amount ?? "—"}</dd>
          {panel.next ? <dd className="mt-0.5"><time dateTime={panel.next.date}>{rowDate(panel.next.date).dateLabel}</time> 着金予定</dd> : null}
        </div>
        {panel.balanceYen !== null ? <div className="flex justify-between gap-3 border-t border-line py-4">
          <dt>このあと入金<span className="text-meta block text-muted">Stripe 残高</span></dt><dd className="text-label min-w-0 break-words text-right tabular-nums">{amountLabel(panel.balanceYen)}</dd>
        </div> : null}
        <div className="flex justify-between gap-3 border-t border-line py-4">
          <dt>当月に入金済み</dt><dd className="text-label min-w-0 break-words text-right tabular-nums">{amountLabel(panel.paidYen)}</dd>
        </div>
      </dl>
      <p className={`text-meta ${emphasize ? "rounded-xl bg-sand px-4 py-3 text-ink" : "text-muted"}`}>{SITE_PAYOUTS_SCOPE_TEXT}</p>
    </>
  );
}

/** 入金: one row per payout (or pull-back), then what to know about them. Frameless one sentence when there are none. */
export function SalesPayoutLines({ panel, providerId, message, failed = false }: { panel?: SitePayoutsPanel; providerId: string | null; message?: string; failed?: boolean }) {
  return (
    <>
      {panel?.rows.length ? <ul>
        {panel.rows.map((row) => <li key={row.key}>
          <HostRow
            title={<span className="flex flex-wrap items-center gap-x-3 gap-y-1">{row.title}<StatusPill status={row.status} /></span>}
            meta={<><time dateTime={row.date}>{row.dateLabel}</time> · {row.detail}</>}
            trailing={<span className={`text-label tabular-nums ${row.negative ? "text-danger" : ""}`}>{row.amount}</span>}
          />
        </li>)}
      </ul> : <p role={failed ? "alert" : undefined} className={`text-body py-12 text-center ${failed ? "text-warn" : "text-muted"}`}>{message ?? SITE_PAYOUTS_EMPTY_TEXT}</p>}
      {panel?.notes.length ? <ul className="text-meta mt-4 space-y-1 text-muted">{panel.notes.map((note) => <li key={note}>{note}</li>)}</ul> : null}
      <HostStripeLogin providerId={providerId} label="Stripe で入金の明細を見る" className={hostActionClass("link", { extra: "mt-3" })} />
    </>
  );
}
