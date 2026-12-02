"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { hostApiPath } from "@/lib/host/api-path";
import { hostFetch } from "@/lib/host/client-session";
import { HOST_EXPERIENCES_PATH, withProvider } from "@/lib/host/routes";
import { legacyConsentNeeded, salesPlanProductsFrom, salesPlanRow, SALES_PLAN_LEAD, SALES_PLAN_SUMMARY, type SalesPlanProduct, type SalesPlanRow } from "@/host/sales-plan-rows";
import { EXPERIENCE_SUPPORT_CONSENT_VERSION, HostExperienceSupportSettings } from "./HostExperienceSupportSettings";
import { HostReload } from "./HostReload";
import { HOST_SURFACE, hostActionClass } from "./host-ui";
import { StatusPill } from "./ui";

/*
 * 設定 › 売り方（#940）。体験ごとの売り方を1行ずつ並べ、「変える」でその体験の「販売プラン」の欄へ行く。選ぶ・切り替える（同意・受付の停止・
 * 切り替えの台帳）は、体験の編集の欄のまま。この画面では選ばせない。前の契約の体験があるあいだだけ、ホスト全体の同意（前の契約の条件）を、
 * たたんで下に置く（同意の文面・版・API は今のまま）。
 */

type Load = { status: "loading" } | { status: "error" } | { status: "ready"; products: readonly SalesPlanProduct[] };

/** 前の契約の手数料：ホスト全体の同意が、今の版で記録されているときだけ（それ以外は、手数料を言わない）。 */
async function legacyFee(providerId: string): Promise<number | null> {
  try {
    const response = await hostFetch(`/experience-support-settings/${encodeURIComponent(providerId)}`);
    if (!response.ok) return null;
    const body = await response.json().catch(() => null) as { setting?: { platformFeeBasisPoints?: unknown; supportConsentVersion?: unknown; supportAgreementRevision?: unknown } | null } | null;
    const setting = body?.setting;
    if (!setting || setting.supportConsentVersion !== EXPERIENCE_SUPPORT_CONSENT_VERSION || !(Number(setting.supportAgreementRevision) > 0)) return null;
    return setting.platformFeeBasisPoints === 1000 || setting.platformFeeBasisPoints === 1500 ? setting.platformFeeBasisPoints : null;
  } catch {
    return null;
  }
}

function Row({ row }: { row: SalesPlanRow }) {
  const waiting = row.kind === "unchosen" || row.kind === "legacy";
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-4 py-3.5 first:border-t-0 md:px-5" data-sales-plan-row={row.kind}>
      <div className="min-w-0 flex-1 basis-60">
        <p className="text-label [overflow-wrap:anywhere]">{row.title}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          {waiting ? <StatusPill status={{ label: row.label, tone: "wait" }} /> : <span className="text-body">{row.label}</span>}
          {row.switchingTo ? <span className="text-meta text-warn">{row.switchingTo}へ切り替えの途中（新しい予約は止めています）</span> : null}
        </div>
        {row.facts.length ? (
          <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-meta text-muted">
            {row.facts.map(([name, value]) => <div key={name} className="flex min-w-0 gap-1"><dt className="shrink-0 whitespace-nowrap">{name}：</dt><dd className="min-w-0">{value}</dd></div>)}
          </dl>
        ) : null}
      </div>
      <Link href={row.href} className={hostActionClass("outline", { small: true })} aria-label={`${row.title}：${row.action}（販売プランを開く）`}>{row.action}</Link>
    </li>
  );
}

export function HostSalesPlans({ providerId, displayName, legacy }: {
  providerId: string;
  displayName: string;
  /** サーバーの事実の「前の契約のホストか」。null：確かめられない（体験の行から決める）。 */
  legacy: boolean | null;
}) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [fee, setFee] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void fetch(hostApiPath("/host/api/products", providerId), { cache: "no-store", credentials: "same-origin" })
      .then(async (response) => (response.ok ? salesPlanProductsFrom(await response.json().catch(() => null)) : null))
      .catch(() => null)
      .then((products) => { if (active) setLoad(products ? { status: "ready", products } : { status: "error" }); });
    return () => { active = false; };
  }, [providerId, attempt]);

  const products = load.status === "ready" ? load.products : [];
  const hasLegacyRow = products.some((product) => salesPlanRow(product, { providerId, legacy, legacyFeeBasisPoints: null }).kind === "legacy");
  useEffect(() => {
    if (!hasLegacyRow) return;
    let active = true;
    void legacyFee(providerId).then((value) => { if (active) setFee(value); });
    return () => { active = false; };
  }, [hasLegacyRow, providerId]);

  const rows = products.map((product) => salesPlanRow(product, { providerId, legacy, legacyFeeBasisPoints: fee }));
  const showLegacy = legacy !== false && (legacy === true || hasLegacyRow);
  const retry = () => { setLoad({ status: "loading" }); setAttempt((value) => value + 1); };

  return (
    <div className="grid gap-3.5">
      <p className="text-body text-muted">体験ごとに、売り方を選びます。変えるときは、その体験の「販売プラン」で選び直します（同意と、予約の受付の切り替えも、そこで行います）。</p>
      <section aria-labelledby="sales-plans-summary" className={`${HOST_SURFACE} p-4 md:p-5`}>
        <h2 id="sales-plans-summary" className="sr-only">2つの売り方</h2>
        <ul className="grid gap-2 text-body">
          {SALES_PLAN_SUMMARY.map((item) => <li key={item.plan}><strong className="text-label">{item.headline}（{item.plan}）</strong>：{item.line}</li>)}
        </ul>
        <p className="mt-2 text-meta text-muted">{SALES_PLAN_LEAD}</p>
      </section>

      <section aria-labelledby="sales-plans-list">
        <h2 id="sales-plans-list" className="mb-2 text-section">体験ごとの売り方</h2>
        {load.status === "loading" ? <p role="status" className="text-body text-muted">体験を読み込んでいます…</p> : null}
        {load.status === "error" ? <HostReload onReload={retry}>体験の売り方を読み込めませんでした。</HostReload> : null}
        {load.status === "ready" && rows.length === 0 ? (
          <div className={`${HOST_SURFACE} p-4 md:p-5`}>
            <p className="text-body">まだ体験がありません。体験を作ると、ここに売り方が並びます。</p>
            <Link href={withProvider(`${HOST_EXPERIENCES_PATH}/new`, providerId)} className={hostActionClass("outline", { small: true, extra: "mt-3" })}>体験を作る</Link>
          </div>
        ) : null}
        {rows.length ? <ul className={HOST_SURFACE}>{rows.map((row) => <Row key={row.id} row={row} />)}</ul> : null}
      </section>

      {showLegacy && load.status === "ready" ? (
        <details open={legacyConsentNeeded(products)} className={`${HOST_SURFACE} px-4 md:px-5`} data-legacy-terms>
          <summary className="min-h-12 cursor-pointer py-3 text-label">前の契約の条件</summary>
          <div className="grid gap-3 pb-4">
            <p className="text-body text-muted">「前の契約」の体験は、このホスト全体で同意した条件（サポートの ON／OFF と手数料）で売っています。新しい売り方に切り替えた体験には、この条件は使いません。</p>
            <HostExperienceSupportSettings embedded providerId={providerId} displayName={displayName} />
          </div>
        </details>
      ) : null}
    </div>
  );
}
