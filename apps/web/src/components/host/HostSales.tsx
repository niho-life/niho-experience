import Link from "next/link";
import type { SalesPayoutNotice } from "@/host/payout";
import { monthKey, monthLabelJa, rowDate, type SalesMonth } from "@/host/sales";
import { amountLabel, type SalesOverview } from "@/host/sales-overview";
import { SITE_PAYOUTS_EMPTY_TEXT, SITE_PAYOUTS_SCOPE_TEXT, SITE_PAYOUTS_TITLE, type SitePayoutsPanel } from "@/host/site-sales-payouts";
import { HOST_SALES_PATH, withQuery } from "@/lib/host/routes";
import { HostIcon } from "./HostIcon";
import { HostStripeLogin } from "./HostStripeLogin";
import { consoleButtonClass, HOST_SURFACE } from "./host-ui";
import { StatusPill } from "./ui";

export function SalesPayoutNoticeView({ notice, settingsHref }: { notice: SalesPayoutNotice; settingsHref: string }) {
  if (notice.kind !== "setup") return <p role="status" className="mb-4 text-sm text-muted">{notice.text}</p>;
  return (
    <section aria-labelledby="sales-payout-notice" className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-warn/20 bg-warn-pale px-4 py-3 md:px-5">
      <h2 id="sales-payout-notice" className="min-w-0 flex-1 text-sm font-bold text-warn">受取口座がまだ使えません</h2>
      <Link href={settingsHref} className={consoleButtonClass("secondary", "sm", "min-h-9")}>口座を設定</Link>
    </section>
  );
}

export function SalesLoading() {
  return <p role="status" className={`${HOST_SURFACE} px-4 py-6 text-muted md:px-5`}>売上を読み込んでいます…</p>;
}

export function SalesSummaryPanel({ page, providerId }: { page: SalesOverview; providerId: string | null }) {
  const { amounts, payments, free, label } = page;
  return (
    <section aria-label={`${label}の集計`} className="min-w-0">
      <h2 className="text-sm font-bold text-ink-soft">{label}の受取額</h2>
      <p className="mt-1 break-words text-[2.5rem] leading-tight font-extrabold tracking-tight tabular-nums sm:text-5xl">{amountLabel(amounts.received)}</p>
      <p className="mt-2 flex flex-wrap gap-x-2 gap-y-0.5 text-sm text-ink-soft tabular-nums">
        <span>売上 {amountLabel(amounts.sales)}</span>
        <span>{amounts.fee !== null && amounts.fee < 0 ? "＋" : "−"} 手数料 {amountLabel(amounts.fee === null ? null : Math.abs(amounts.fee))}</span>
        {amounts.refunds !== 0 ? <span>− 返金 {amountLabel(amounts.refunds)}</span> : null}
        {amounts.adjustments !== 0 ? <span>{amounts.adjustments < 0 ? "−" : "＋"} 調整 {amountLabel(Math.abs(amounts.adjustments))}</span> : null}
      </p>
      <p className="mt-1 text-xs text-muted">支払い {payments}件{free > 0 ? ` · 無料予約 ${free}件` : ""}</p>
      <SalesChart page={page} providerId={providerId} />
    </section>
  );
}

function SalesChart({ page, providerId }: { page: SalesOverview; providerId: string | null }) {
  const href = (month: SalesMonth) => withQuery(HOST_SALES_PATH, { providerId, month: monthKey(month) });
  const max = Math.max(0, ...page.chart.map(({ received }) => received ?? 0));
  const min = Math.min(0, ...page.chart.map(({ received }) => received ?? 0));
  const scale = 82 / (max - min || 1);
  const baseline = min === 0 ? 84 : Math.max(2, 2 + max * scale);
  return (
    <nav aria-label="表示する月" className="mt-5">
      <div className="relative grid grid-cols-6 gap-x-1.5 sm:gap-x-3">
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 border-t border-line" style={{ top: baseline }} />
        {page.chart.map(({ month, received }) => {
          const selected = monthKey(month) === monthKey(page.month);
          const height = received === null || received === 0 ? 2 : Math.max(3, Math.abs(received) * scale);
          const label = `${monthLabelJa(month)} 受取額 ${received === null ? "確認中" : amountLabel(received)}`;
          const tone = received === null ? "border border-dashed border-muted"
            : received < 0 ? selected ? "bg-danger" : "bg-danger-pale border border-danger/50"
            : selected ? "bg-moss" : "bg-leaf-pale border border-moss/30 group-hover:bg-leaf";
          return (
            <Link key={monthKey(month)} href={href(month)} scroll={false} prefetch={false} aria-label={label} title={label}
              aria-current={selected ? "date" : undefined} className="group relative flex h-28 min-w-0 flex-col items-center justify-end rounded-md pb-0.5 text-xs text-ink-soft focus-visible:outline-2 focus-visible:outline-moss">
              <span aria-hidden="true" className={`absolute inset-x-[10%] rounded-sm ${tone}`} style={{ height, top: received !== null && received < 0 ? baseline : baseline - height }} />
              <span aria-hidden="true" className={selected ? "font-extrabold text-ink" : ""}>{month.month}月</span>
            </Link>
          );
        })}
      </div>
      {page.earlier || page.later ? <div className="mt-2 flex justify-between gap-2 text-xs font-bold">
        {page.earlier ? <Link href={href(page.earlier)} scroll={false} prefetch={false} className="inline-flex min-h-9 items-center gap-0.5 hover:underline"><HostIcon name="chevronLeft" className="size-3.5" />前の6か月</Link> : <span />}
        {page.later ? <Link href={href(page.later)} scroll={false} prefetch={false} className="inline-flex min-h-9 items-center gap-0.5 hover:underline">次の6か月<HostIcon name="chevronRight" className="size-3.5" /></Link> : null}
      </div> : null}
    </nav>
  );
}

export function SalesPayoutsMessage({ text, failed = false }: { text: string; failed?: boolean }) {
  return <section aria-label={SITE_PAYOUTS_TITLE} className={`${HOST_SURFACE} p-4 md:p-5`}>
    <h2 className="mb-2 text-sm font-extrabold">{SITE_PAYOUTS_TITLE}</h2>
    <p role={failed ? "alert" : "status"} className={`text-sm ${failed ? "text-warn" : "text-muted"}`}>{text}</p>
  </section>;
}

export function SalesPayoutCard({ panel, received }: { panel: SitePayoutsPanel; received: number | null }) {
  const emphasize = received === 0 && panel.hasBalance;
  return (
    <section aria-labelledby="sales-bank-heading" className={`${HOST_SURFACE} min-w-0 p-4 md:p-5`}>
      <h2 id="sales-bank-heading" className="flex items-center gap-2 text-sm font-extrabold"><HostIcon name="providers" outline />{SITE_PAYOUTS_TITLE}</h2>
      <dl className="mt-4 text-sm">
        <div className="pb-3">
          <dt className="text-ink-soft">次の入金</dt>
          <dd className="mt-0.5 break-words text-xl leading-tight font-extrabold tabular-nums">{panel.next?.amount ?? "—"}</dd>
          {panel.next ? <dd className="mt-0.5 text-xs text-ink-soft"><time dateTime={panel.next.date}>{rowDate(panel.next.date).dateLabel}</time> 着金予定</dd> : null}
        </div>
        {panel.balanceYen !== null ? <div className="flex justify-between gap-2 border-t border-line py-2.5">
          <dt>このあと入金<span className="block text-xs text-muted">Stripe 残高</span></dt><dd className="min-w-0 break-words text-right font-extrabold tabular-nums">{amountLabel(panel.balanceYen)}</dd>
        </div> : null}
        <div className="flex justify-between gap-2 border-t border-line py-2.5">
          <dt>当月に入金済み</dt><dd className="min-w-0 break-words text-right font-extrabold tabular-nums">{amountLabel(panel.paidYen)}</dd>
        </div>
      </dl>
      <p className={`mt-2 text-xs leading-relaxed ${emphasize ? "rounded-xl bg-sand px-3 py-2.5 font-extrabold text-ink" : "text-muted"}`}>{SITE_PAYOUTS_SCOPE_TEXT}</p>
    </section>
  );
}

export function SalesPayoutLines({ panel, providerId, message, failed = false }: { panel?: SitePayoutsPanel; providerId: string | null; message?: string; failed?: boolean }) {
  return (
    <>
      {panel?.rows.length ? <ul className="divide-y divide-line">
        {panel.rows.map((row) => <li key={row.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-3 sm:grid-cols-[6rem_minmax(0,1fr)_auto]">
          <time className="col-span-2 text-sm text-muted sm:col-span-1" dateTime={row.date}>{row.dateLabel}</time>
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-extrabold">{row.title}<StatusPill status={row.status} /></p>
            <p className="text-xs text-muted">{row.detail}</p>
          </div>
          <span className={`font-extrabold tabular-nums ${row.negative ? "text-danger" : ""}`}>{row.amount}</span>
        </li>)}
      </ul> : <p role={failed ? "alert" : undefined} className={`rounded-2xl bg-sand p-4 text-sm ${failed ? "text-warn" : "text-muted"}`}>{message ?? SITE_PAYOUTS_EMPTY_TEXT}</p>}
      {panel?.notes.length ? <ul className="mt-3 space-y-1 text-xs text-muted">{panel.notes.map((note) => <li key={note}>{note}</li>)}</ul> : null}
      <HostStripeLogin providerId={providerId} label="Stripe で入金の明細を見る"
        className="mt-2 inline-flex min-h-11 items-center gap-1 text-sm font-bold underline underline-offset-4 hover:text-ink-soft" />
    </>
  );
}
