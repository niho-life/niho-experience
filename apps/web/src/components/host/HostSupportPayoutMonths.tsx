import Link from "next/link";
import type { HostSupportPayoutMonth } from "@niho-experience/experience-store";
import { supportPayoutPresentation, supportYen } from "@/lib/experience/support-payout-presentation";
import { HOST_SURFACE } from "./host-ui";

export function HostSupportPayoutMonths({ months, settingsHref }: { readonly months: readonly HostSupportPayoutMonth[]; readonly settingsHref: string }) {
  if (months.length === 0) return null;
  return <section className={`${HOST_SURFACE} mt-4 p-4 md:p-5`} aria-labelledby="support-payout-months-title">
    <h2 id="support-payout-months-title" className="font-extrabold">NIHOサポートの月次報酬</h2>
    <p className="mt-1 text-sm text-muted">NIHO手数料15%を差し引いた報酬は、開催月の翌月15日が支払期日です。</p>
    <div className="mt-3 space-y-3">{months.map((month) => {
      const view = supportPayoutPresentation(month);
      const needsAccount = month.exceptions.includes("NO_PAYOUT_ACCOUNT") || month.exceptions.includes("PAYOUT_ACCOUNT_NOT_READY");
      return <article key={month.id} className="rounded-xl border border-line p-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-extrabold">{view.monthLabel}</h3><p className="text-sm font-bold">{view.statusLabel}</p>
        </div>
        <p className="mt-1 text-xs text-muted">{view.dueLabel}</p>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
          <div><dt className="text-xs text-muted">支払済み売上</dt><dd className="font-bold tabular-nums">{supportYen(month.capturedYen)}</dd></div>
          <div><dt className="text-xs text-muted">返金</dt><dd className="font-bold tabular-nums">{supportYen(month.refundedYen)}</dd></div>
          <div><dt className="text-xs text-muted">異議申立て（敗訴）</dt><dd className="font-bold tabular-nums">{supportYen(month.lostDisputeYen)}</dd></div>
          <div><dt className="text-xs text-muted">ホスト報酬</dt><dd className="font-bold tabular-nums">{supportYen(month.hostYen)}</dd></div>
          <div><dt className="text-xs text-muted">NIHO 15%</dt><dd className="font-bold tabular-nums">{supportYen(month.nihoYen)}</dd></div>
          <div><dt className="text-xs text-muted">Stripe Transfer</dt><dd className="font-bold">{view.transferLabel}</dd></div>
          <div><dt className="text-xs text-muted">銀行入金</dt><dd className="font-bold">{view.bankLabel}</dd></div>
        </dl>
        {view.attention.length ? <ul className="mt-3 space-y-1 text-sm text-warn">{view.attention.map((text) => <li key={text}>{text}</li>)}</ul> : null}
        {needsAccount ? <Link href={settingsHref} className="mt-2 inline-block text-sm font-extrabold underline underline-offset-2">売上受取口座を設定</Link> : null}
        {month.lines.length ? <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[700px] text-left text-xs">
          <thead className="text-muted"><tr><th className="py-2 pr-3">開催日 / 予約</th><th className="px-2">支払済み</th><th className="px-2">返金</th><th className="px-2">異議申立て</th><th className="px-2">NIHO 15%</th><th className="py-2 pl-2">ホスト報酬</th></tr></thead>
          <tbody className="divide-y divide-line">{month.lines.map((line) => <tr key={line.publicBookingId}>
            <td className="py-2 pr-3"><time dateTime={line.localDate}>{line.localDate}</time><br/><span className="break-all text-muted">予約 {line.publicBookingId}</span></td>
            <td className="px-2 tabular-nums">{supportYen(line.capturedYen)}</td><td className="px-2 tabular-nums">{supportYen(line.refundedYen)}</td>
            <td className="px-2 tabular-nums">{supportYen(line.lostDisputeYen)}</td><td className="px-2 tabular-nums">{supportYen(line.nihoYen)}</td><td className="py-2 pl-2 font-bold tabular-nums">{supportYen(line.hostYen)}</td>
          </tr>)}</tbody>
        </table></div> : null}
      </article>;
    })}</div>
  </section>;
}
