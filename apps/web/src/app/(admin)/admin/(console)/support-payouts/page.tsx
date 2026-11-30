import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { previousClosedPayoutMonth } from "@niho-experience/experience-store";
import { AdminSupportPayoutArrival } from "@/components/admin/AdminSupportPayoutArrival";
import { AdminSupportPayoutCalculate } from "@/components/admin/AdminSupportPayoutCalculate";
import { HOST_SURFACE } from "@/components/host/host-ui";
import { config } from "@/lib/config";
import { loadAdminHttpSession, isAdminHttp } from "@/lib/admin/server";
import { supportPayoutExceptionLabel, supportPayoutPresentation, supportYen } from "@/lib/experience/support-payout-presentation";
import { supportPayoutStatements } from "@/lib/experience/store-server";

export const metadata: Metadata = { title: "月次報酬 | NIHO 管理" };
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
const monthValue = (value: SearchParams["month"], now: Date): string => typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? `${value}-01` : previousClosedPayoutMonth(now);

export default async function AdminSupportPayoutsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  if (!isAdminHttp() || !config.nihoSupportSalesEnabled) notFound();
  const loaded = await loadAdminHttpSession();
  if (loaded.status !== "ok") return null;
  const query = await searchParams;
  const now = new Date();
  const month = monthValue(query.month, now);
  const attention = query.attention === "1";
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const repository = supportPayoutStatements();
  const page = await repository?.listProvidersForMonth(month, { cursor, limit: 50, needsAttention: attention, now }).catch(() => null) ?? null;
  const monthQuery = month.slice(0, 7);
  return <main className="mx-auto w-full max-w-5xl px-4 py-8">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="font-display text-title ">NIHOサポートの月次報酬</h1></div>
      <Link href="/admin/site-bookings" className="text-action-sm  underline underline-offset-2">予約へ戻る</Link>
    </div>
    <form className={`${HOST_SURFACE} mt-5 flex flex-wrap items-end gap-3 p-4`} method="get">
      <label className="text-label ">開催月<input name="month" type="month" defaultValue={monthQuery} className="ml-2 rounded-lg border border-line-strong bg-canvas px-2 py-1.5" /></label>
      <label className="flex items-center gap-2 text-label "><input name="attention" value="1" type="checkbox" defaultChecked={attention} />要確認のみ</label>
      <button className="rounded-full border border-line-strong px-4 py-1.5 text-action-sm ">表示</button>
    </form>
    <section className={["text-body", (`${HOST_SURFACE} mt-4 p-4  md:p-5`)].filter(Boolean).join(" ")} aria-labelledby="reserve-guidance">
      <h2 id="reserve-guidance" className="text-section ">支払前の確認</h2>
      <p className="mt-1 text-muted">支払前に、ホスト報酬の合計をカバーする日本円の利用可能残高と、処理中の返金・異議申立てに必要な予備資金を確認してください。</p>
      <p className="mt-1 text-muted">受取口座の不備や支払確定後の返金・異議申立ては、明細を確認して個別に対応してください。</p>
    </section>
    {!page ? <p role="alert" className="mt-4 rounded-xl bg-warn-pale p-4 text-warn">月次報酬を読み込めませんでした。対象月が終了済みか確認してください。</p>
      : page.items.length === 0 ? <p className={`${HOST_SURFACE} mt-4 p-5 text-muted`}>{page.nextCursor ? "このページに要確認の明細はありません。" : "表示する明細はありません。"}</p>
      : <div className="mt-4 space-y-4">{page.items.map((item) => {
        const statement = item.statement;
        const view = statement ? supportPayoutPresentation({ ...statement, transfer: item.transfer }) : null;
        return <article key={item.providerId} className={`${HOST_SURFACE} p-4 md:p-5`}>
          <div className="flex flex-wrap justify-between gap-2"><div><h2 className="text-section ">{item.providerName}</h2><p className="text-meta text-muted">{item.providerId}</p></div><p className="text-body ">{view?.statusLabel ?? "未計算"}</p></div>
          {statement && view ? <>
            <p className="mt-2 text-body text-muted">{view.monthLabel} · {view.dueLabel}</p>
            {item.pastDue ? <p className="mt-1 text-body  text-warn">支払期日を過ぎています。銀行への着金を確認してください。</p> : null}
            <dl className="mt-3 grid grid-cols-2 gap-3 text-meta sm:grid-cols-4">
              <div><dt className="text-label text-muted">支払済み売上</dt><dd className="text-meta ">{supportYen(statement.capturedYen)}</dd></div>
              <div><dt className="text-label text-muted">返金 / 異議申立て</dt><dd className="text-meta ">{supportYen(statement.refundedYen)} / {supportYen(statement.lostDisputeYen)}</dd></div>
              <div><dt className="text-label text-muted">NIHO 15%</dt><dd className="text-meta ">{supportYen(statement.nihoYen)}</dd></div>
              <div><dt className="text-label text-muted">ホスト報酬</dt><dd className="text-meta ">{supportYen(statement.hostYen)}</dd></div>
              <div><dt className="text-label text-muted">Stripe Transfer</dt><dd className="text-meta ">{view.transferLabel}</dd></div>
              <div><dt className="text-label text-muted">銀行入金</dt><dd className="text-meta ">{view.bankLabel}</dd></div>
            </dl>
            {view.attention.length ? <ul className="mt-3 text-body text-warn">{view.attention.map((text) => <li key={text}>{text}</li>)}</ul> : null}
          </> : <p className="mt-2 text-body text-muted">再計算するとこの月の明細を確認できます。</p>}
          {item.bookings.length ? <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[860px] text-left text-meta"><thead className="text-muted"><tr><th className="py-2">開催日 / 予約</th><th>予約</th><th>月次状態</th><th>支払済み</th><th>返金</th><th>異議申立て</th><th>NIHO 15%</th><th>ホスト報酬</th></tr></thead><tbody className="divide-y divide-line">{item.bookings.map((booking) => <tr key={booking.publicBookingId}><td className="py-2 pr-2">{booking.localDate}<br/><span className="break-all text-muted">{booking.publicBookingId}</span></td><td>{booking.bookingStatus === "CONFIRMED" ? "確定" : booking.bookingStatus === "CANCELLED" ? "取消" : "決済確認中"}</td><td className={["text-meta", (booking.payoutStatus === "NEEDS_ATTENTION" ? " text-warn" : "")].filter(Boolean).join(" ")}>{booking.payoutStatus === "INCLUDED" ? "計上対象" : booking.payoutStatus === "NOTHING_TO_PAY" ? "支払なし" : "要確認"}{booking.exceptions.length ? `（${booking.exceptions.map(supportPayoutExceptionLabel).join("、")}）` : ""}</td><td>{booking.capturedYen === null ? "—" : supportYen(booking.capturedYen)}</td><td>{supportYen(booking.refundedYen)}</td><td>{supportYen(booking.lostDisputeYen)}</td><td>{booking.nihoYen === null ? "—" : supportYen(booking.nihoYen)}</td><td className="text-meta ">{booking.hostYen === null ? "—" : supportYen(booking.hostYen)}</td></tr>)}</tbody></table></div> : null}
          <AdminSupportPayoutCalculate providerId={item.providerId} payoutMonth={month} />
          {item.transfer?.payoutStatus === "PAID" && item.transfer.payoutRef && !item.transfer.payoutArrivedAtUtc
            ? <AdminSupportPayoutArrival commandId={item.transfer.commandId} payoutRef={item.transfer.payoutRef} version={item.transfer.version} />
            : null}
        </article>;
      })}</div>}
    {page?.nextCursor ? <Link className="mt-5 inline-block rounded-full border border-line-strong px-4 py-2 text-action-sm " href={`/admin/support-payouts?month=${monthQuery}${attention ? "&attention=1" : ""}&cursor=${encodeURIComponent(page.nextCursor)}`}>次の50件</Link> : null}
  </main>;
}
