"use client";

import Link from "next/link";
import { useState } from "react";
import { StopBookingFirstNotice, type IndependentSalesProduct } from "./HostIndependentSalesSection";
import { nihoSupportChoosable, type NihoSupportSalesProduct } from "./HostNihoSupportSalesSection";
import { ACCEPTANCE_CHOICES, SALES_PLAN_LEAD, salesPlanCards, type SalesPlanKey } from "./sales-plan-compare";
import { hostActionClass } from "./host-ui";
import { SalesPlanTermList } from "./HostSalesPlanTerms";
import { independentTermLines, nihoSupportTermLines } from "./sales-plan-terms";

/*
 * 売り方を選ぶ（#891、基準モック guest-airy-v1 の「売り方を選ぶ」）。まだ売り方を選んでいない体験に、「NIHO に任せる（NIHOサポート 15%）」と
 * 「自分で売る（独立販売 10%）」を2枚並べて、違い（連絡と返金・契約の相手・要る物・お金が届く日・1万円なら）を比べて選ばせる。
 * 独立販売は、自分の Stripe が未登録でも見せ、先に何が要るかと、その画面へ行く手順を言う。選ぶと、既存の確認（販売者・料率・返金の負担・受付）が出る。
 * 料率・規約・同意の文面と、同意の記録の仕組みは、既存の欄のまま（ここは、選ぶ前の見せ方と順序だけ）。
 */

export type SalesPlanChooserProduct = NihoSupportSalesProduct & IndependentSalesProduct & { readonly independentSalesAvailable?: boolean };

/** 売り方の選び方を出すか：まだ選んでいない体験で、選べる売り方（または、先に整えれば選べる独立販売）があるとき。 */
export function salesPlanChooserShown(product: SalesPlanChooserProduct): boolean {
  if (product.salesPlan !== null) return false;
  return nihoSupportChoosable(product) || Boolean(product.independentSales) || (product.independentSalesAvailable === true && Boolean(product.nihoSupportSales));
}

export function HostSalesPlanChooser({ product, busy, dirty, nihoAccepted, onNihoAccept, independentAccepted, onIndependentAccept, acceptanceMode, onAcceptanceMode, nihoRetrying, independentRetrying, onChoose, onStopBooking, setupHref }: {
  product: SalesPlanChooserProduct;
  busy: boolean;
  dirty: boolean;
  nihoAccepted: boolean;
  onNihoAccept: (value: boolean) => void;
  independentAccepted: boolean;
  onIndependentAccept: (value: boolean) => void;
  acceptanceMode: "INSTANT" | "APPROVAL";
  onAcceptanceMode: (value: "INSTANT" | "APPROVAL") => void;
  /** 同じ command の結果の再確認（直前の通信の結果が分からない）。 */
  nihoRetrying: boolean;
  independentRetrying: boolean;
  onChoose: (plan: SalesPlanKey) => void;
  onStopBooking?: () => void;
  /** 受取口座（自分の Stripe の登録）の画面。 */
  setupHref: string;
}) {
  const niho = product.nihoSupportSales ?? null;
  const independent = product.independentSales ?? null;
  const nihoChoosable = niho !== null && nihoSupportChoosable(product);
  const independentChoosable = independent !== null;
  const independentNeedsSetup = independent === null && product.independentSalesAvailable === true;
  const choosable: SalesPlanKey[] = [...(nihoChoosable ? ["niho-support" as const] : []), ...(independentChoosable ? ["independent" as const] : [])];
  const [picked, setPicked] = useState<SalesPlanKey | null>(null);
  const selected: SalesPlanKey | null = picked !== null && choosable.includes(picked) ? picked : choosable.length === 1 ? choosable[0]! : null;
  const cards = salesPlanCards({ nihoSellerName: niho?.sellerName ?? "NIHO Travel の運営法人", hostSellerName: independent?.sellerName ?? null, independentNeedsSetup })
    .filter((card) => (card.key === "niho-support" ? niho !== null : independent !== null || independentNeedsSetup));
  const bookingOpen = product.bookingOpen === true;
  const accepted = selected === "niho-support" ? nihoAccepted : independentAccepted;
  const retrying = selected === "niho-support" ? nihoRetrying : independentRetrying;
  const terms = selected === "independent"
    ? { href: independent?.twoPlanMode ? "/host/terms/sales/independent" : "/host/terms", version: independent?.agreementVersion ?? "" }
    : { href: "/host/terms/sales/niho-support", version: niho?.agreementVersion ?? "" };

  const cardClass = (isSelected: boolean, enabled: boolean) => [
    "block rounded-3xl border p-6 text-left",
    isSelected ? "border-ink bg-sand/60" : "border-line bg-canvas",
    enabled ? "hover:border-ink" : "",
  ].filter(Boolean).join(" ");

  return (
    <section aria-labelledby="sales-plan-chooser-title" className="w-full space-y-6 text-left">
      <div>
        <h2 id="sales-plan-chooser-title" className="text-section">この体験を、どう売りますか</h2>
        <p className="text-body mt-1 text-muted">{SALES_PLAN_LEAD}</p>
      </div>
      <fieldset className="grid gap-4 md:grid-cols-2" disabled={busy}>
        <legend className="sr-only">売り方</legend>
        {cards.map((card) => {
          const enabled = card.key === "niho-support" ? nihoChoosable : independentChoosable;
          const isSelected = selected === card.key;
          return (
            <div key={card.key} className={cardClass(isSelected, enabled)} data-sales-plan-card={card.key} data-selected={isSelected ? "true" : "false"}>
              {enabled ? (
                <label className="flex cursor-pointer items-start gap-3">
                  <input type="radio" name="sales-plan" value={card.key} checked={isSelected} onChange={() => setPicked(card.key)} className="mt-1.5 size-5 accent-moss" />
                  <span className="min-w-0">
                    <span className="text-title block">{card.headline}</span>
                    <span className="text-meta block text-muted">{card.plan}</span>
                  </span>
                </label>
              ) : (
                <div>
                  <p className="text-title">{card.headline}</p>
                  <p className="text-meta text-muted">{card.plan}</p>
                </div>
              )}
              <dl className="mt-4 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-body">
                {card.facts.map(([name, value]) => (
                  <div key={name} className="contents">
                    <dt className="text-meta text-muted">{name}</dt>
                    <dd className="[overflow-wrap:anywhere]">{value}</dd>
                  </div>
                ))}
              </dl>
              {card.needs ? (
                <div className="mt-4 space-y-2 rounded-2xl bg-warn-pale p-3 text-body text-warn">
                  <p>{card.needs}</p>
                  <Link href={setupHref} className={hostActionClass("outline", { small: true })}>受取口座の画面へ</Link>
                </div>
              ) : null}
            </div>
          );
        })}
      </fieldset>

      {bookingOpen ? <StopBookingFirstNotice onStopBooking={onStopBooking} busy={busy} dirty={dirty} /> : null}

      {selected === "niho-support" && niho ? (
        <fieldset className="space-y-2" disabled={busy || nihoRetrying || bookingOpen}>
          <legend className="text-label">予約の受け方</legend>
          {ACCEPTANCE_CHOICES.map((choice) => (
            <label key={choice.value} className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line p-4">
              <input type="radio" name="acceptance-mode" value={choice.value} checked={acceptanceMode === choice.value} onChange={() => onAcceptanceMode(choice.value)} className="mt-1 size-5 accent-moss" />
              <span className="min-w-0"><span className="text-label block">{choice.label}</span><span className="text-meta block text-muted">{choice.help}</span></span>
            </label>
          ))}
        </fieldset>
      ) : null}

      {selected ? (
        <div className="space-y-4">
          {/* 同意のすぐ上：選んだ売り方の条件。売り方を選んだあとの欄と同じ文（`sales-plan-terms.ts`）。 */}
          <div className="space-y-2" data-sales-plan-terms-for={selected}>
            <h3 className="text-label">{cards.find((card) => card.key === selected)?.plan}の内容</h3>
            <SalesPlanTermList lines={selected === "niho-support" ? nihoSupportTermLines(niho?.sellerName ?? "") : independentTermLines(independent?.sellerName ?? "")} />
          </div>
          <label className="flex items-start gap-2 text-label">
            <input type="checkbox" checked={accepted} disabled={busy} onChange={(event) => (selected === "niho-support" ? onNihoAccept : onIndependentAccept)(event.target.checked)} className="mt-1" />
            <span>上の内容と<a className="underline" href={terms.href} target="_blank" rel="noreferrer">販売条件</a>（同意版 {terms.version}）を確認し、同意します。</span>
          </label>
          <button type="button" disabled={busy || dirty || !accepted || bookingOpen} className={hostActionClass("primary")} onClick={() => onChoose(selected)}>
            {retrying ? "同じ操作の結果を確認" : "この売り方にする"}
          </button>
          {dirty ? <p className="text-meta text-muted">入力を保存すると操作できます</p> : null}
        </div>
      ) : null}
    </section>
  );
}
