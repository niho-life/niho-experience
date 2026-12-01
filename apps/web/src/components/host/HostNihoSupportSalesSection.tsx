import { StopBookingFirstNotice } from "./HostIndependentSalesSection";
import { HOST_SURFACE, consoleButtonClass } from "./host-ui";

/*
 * 「NIHOサポート 15%」(#507, docs/experience-sales-plans.md) の欄。料金・予約のタブに出す。feature flag が ON のとき商品の `nihoSupportSales` が
 * null にならない。ホストの Stripe アカウントも販売者プロフィールも要らない。
 *
 * 担当範囲を要約し、選択前に販売条件を読めるようにする。販売者名と同意版は商品の設定から受け取る。
 */

export interface NihoSupportSalesOffer {
  readonly agreementVersion: string;
  /** NIHO's seller name from configuration (never the host's). */
  readonly sellerName: string;
  /** The product has no plan yet, or is on this plan: it can be chosen (again). */
  readonly choosable: boolean;
  readonly onPlan: boolean;
  /** On the plan: the revision's consent version and seller are the configured ones. */
  readonly current?: boolean;
}

export interface NihoSupportSalesProduct {
  readonly bookingOpen?: boolean;
  readonly nihoSupportSales?: NihoSupportSalesOffer | null;
  readonly salesPlan: null | {
    readonly current: { readonly revision: number; readonly plan?: string; readonly agreementVersion: string; readonly chargeMode?: string; readonly sellerParty?: string; readonly acceptanceMode: "INSTANT" | "APPROVAL" };
    readonly phase?: string;
    readonly pending?: { readonly plan?: string; readonly agreementVersion?: string; readonly acceptanceMode: "INSTANT" | "APPROVAL" } | null;
    readonly transitionCommandId?: string | null;
  };
}

export const isNihoSupportPlan = (product: Pick<NihoSupportSalesProduct, "salesPlan">): boolean =>
  product.salesPlan?.current.plan === "NIHO_SUPPORT_15" && product.salesPlan.current.chargeMode === "PLATFORM" && product.salesPlan.current.sellerParty === "NIHO";

/** 選べる（選び直せる）か。受付中は出さない。プランが無ければ選べる。このプランの版が今の同意の版・販売者と違うときは選び直せる。 */
export function nihoSupportChoosable(product: NihoSupportSalesProduct, acceptanceMode?: "INSTANT" | "APPROVAL"): boolean {
  const offer = product.nihoSupportSales;
  if (!offer || !offer.choosable) return false;
  if (product.salesPlan === null) return true;
  if (product.salesPlan.phase !== undefined && product.salesPlan.phase !== "ACTIVE") {
    return product.salesPlan.pending?.plan === "NIHO_SUPPORT_15" && !!product.salesPlan.transitionCommandId;
  }
  return !isNihoSupportPlan(product) || offer.current === false
    || (acceptanceMode !== undefined && acceptanceMode !== product.salesPlan.current.acceptanceMode);
}

export function HostNihoSupportSalesSection({ product, busy, dirty, accepted, onAccept, acceptanceMode, onAcceptanceMode, retrying, onChoose, onStopBooking }: {
  product: NihoSupportSalesProduct;
  busy: boolean;
  dirty: boolean;
  accepted: boolean;
  onAccept: (value: boolean) => void;
  acceptanceMode: "INSTANT" | "APPROVAL";
  onAcceptanceMode: (value: "INSTANT" | "APPROVAL") => void;
  /** 同じ command の結果の再確認（直前の通信の結果が分からない）。 */
  retrying: boolean;
  onChoose: () => void;
  /** 受付中の「先に受付を止めてください」から、そのまま止める（確認は、止める側の確認が出す）。 */
  onStopBooking?: () => void;
}) {
  const offer = product.nihoSupportSales;
  if (!offer) return null;
  const choosable = nihoSupportChoosable(product, acceptanceMode);
  const resuming = product.salesPlan?.phase !== undefined && product.salesPlan.phase !== "ACTIVE"
    && product.salesPlan.pending?.plan === "NIHO_SUPPORT_15" && !!product.salesPlan.transitionCommandId;
  const modeSelect = <label className="block text-label ">予約の受付方法
    <select aria-label="予約の受付方法" value={acceptanceMode} disabled={busy || retrying || resuming || product.bookingOpen === true}
      onChange={(event) => onAcceptanceMode(event.currentTarget.value as "INSTANT" | "APPROVAL")}
      className="mt-1 block min-h-11 w-full rounded-xl border border-line-strong bg-canvas px-3 text-body  ">
      <option value="APPROVAL">承認制</option>
      <option value="INSTANT">即時確定</option>
    </select>
  </label>;
  return <>
    {isNihoSupportPlan(product) ? <section className={`${HOST_SURFACE} space-y-2 p-4 md:p-5`} aria-labelledby="niho-support-current-title">
      <h2 id="niho-support-current-title" className="text-section ">NIHOサポート 15%</h2>
      <p className="text-body text-muted">販売者は{offer.sellerName}です。旅行者の代金は NIHO の Stripe で受け、相談・変更・取消・返金は事務局が対応します（版 {product.salesPlan!.current.revision}）。</p>
      {modeSelect}
    </section> : null}
    {choosable ? <section className={`${HOST_SURFACE} space-y-3 p-4 md:p-5`} aria-labelledby="niho-support-title">
      <h2 id="niho-support-title" className="text-section ">NIHOサポート 15%</h2>
      <p className="text-body text-muted">Stripe の販売用アカウントを用意しなくても、予約を受け付けられます。</p>
      <ul className="list-disc space-y-1 pl-5 text-body">
        <li>販売者は{offer.sellerName}です。旅行者との契約は NIHO と結ばれます。</li>
        <li>旅行者の決済は NIHO の Stripe で行います。</li>
        <li>予約前の相談、予約後のメッセージ、日程変更・取消・返金・異議申立ては、NIHO 事務局が対応します。</li>
        <li>体験の作成、日程・在庫、当日の実施はあなたが行います。開催の変更や中止は事務局にも連絡します。</li>
        <li>料率は15%です（決済手数料こみ）。報酬は、体験を開催した月の翌月15日に、ホストごとにまとめて支払います。</li>
      </ul>
      {!isNihoSupportPlan(product) ? modeSelect : null}
      {product.bookingOpen === true ? <StopBookingFirstNotice onStopBooking={onStopBooking} busy={busy} dirty={dirty} /> : null}
      <label className="flex items-start gap-2 text-label"><input type="checkbox" checked={accepted} disabled={busy} onChange={(event) => onAccept(event.target.checked)} className="mt-1" /><span>上の内容と<a className="underline" href="/host/terms/sales/niho-support" target="_blank" rel="noreferrer">販売条件</a>（同意版 {offer.agreementVersion}）を確認し、同意します。</span></label>
      <button type="button" disabled={busy || dirty || (!resuming && (!accepted || product.bookingOpen === true))} className={consoleButtonClass("primary")} onClick={onChoose}>{resuming ? "旧決済の照合を再開" : retrying ? "同じ操作の結果を確認" : isNihoSupportPlan(product) ? "新しい条件に同意する" : "NIHOサポート 15% に切り替える"}</button>
    </section> : null}
  </>;
}
