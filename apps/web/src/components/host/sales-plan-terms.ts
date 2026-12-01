import { SALES_PLAN_BASIS_POINTS } from "@/lib/ja-service-copy";

/*
 * 売り方（販売プラン）の条件の箇条書きと、数字・言葉の出どころ（#891）。同意のすぐ上に出す内容は、ここの1か所から出す：
 * 売り方を選んだあとの欄（`HostNihoSupportSalesSection`・`HostIndependentSalesSection`）も、売り方を2枚で選ぶ画面（`HostSalesPlanChooser`）も、同じ関数を使う。
 * 同意の文（「上の内容と販売条件を確認し、同意します」）が指す「上の内容」が、どの画面でも同じ文になるように。写しを作らない。
 * 料率は `@/lib/ja-service-copy` の `SALES_PLAN_BASIS_POINTS`（ホスト募集のページと同じ出どころ）から読む。
 * 文面を変えるときは、販売条件（docs/experience-sales-terms.md）と同意版の扱いを先に決める（同意の文面は、ここでは変えない）。
 */

/** 料率の表記（例：15%）。 */
export const ratePercent = (basisPoints: number): string => `${basisPoints / 100}%`;
export const NIHO_SUPPORT_RATE = ratePercent(SALES_PLAN_BASIS_POINTS.support);
export const INDEPENDENT_RATE = ratePercent(SALES_PLAN_BASIS_POINTS.independent);

/** NIHOサポートの報酬が届く日（docs/experience-sales-plans.md）。 */
export const NIHO_SUPPORT_PAYOUT_TIMING = "開催した月の翌月15日";

/** 1万円の予約の手取り（決済手数料こみの料率を引いた残り。返金なし）。ホスト募集のページと同じ式。 */
export const EXAMPLE_AMOUNT_YEN = 10_000;
export const receivedYen = (basisPoints: number): number => Math.floor(EXAMPLE_AMOUNT_YEN * (10_000 - basisPoints) / 10_000);
export const NIHO_SUPPORT_EXAMPLE_YEN = receivedYen(SALES_PLAN_BASIS_POINTS.support);
export const INDEPENDENT_EXAMPLE_YEN = receivedYen(SALES_PLAN_BASIS_POINTS.independent);

/** 独立販売で公開される、販売者の情報（docs/provider-seller-disclosure.md）。法人・事業者は運営責任者名も。 */
export const INDEPENDENT_DISCLOSURE_TEXT = "名前・所在地・電話番号・メールアドレス（法人・事業者は運営責任者名も）";

/** NIHOサポートの条件。同意のすぐ上に出す（売り方を選んだあとの欄と、2枚で選ぶ画面の両方）。 */
export function nihoSupportTermLines(sellerName: string): readonly string[] {
  return [
    `販売者は${sellerName}です。旅行者との契約は NIHO と結ばれます。`,
    "旅行者の決済は NIHO の Stripe で行います。",
    "予約前の相談、予約後のメッセージ、日程変更・取消・返金・異議申立ては、NIHO 事務局が対応します。",
    "体験の作成、日程・在庫、当日の実施はあなたが行います。開催の変更や中止は事務局にも連絡します。",
    `料率は${NIHO_SUPPORT_RATE}です（決済手数料こみ）。報酬は、体験を${NIHO_SUPPORT_PAYOUT_TIMING}に、ホストごとにまとめて支払います。`,
  ];
}

/** 独立販売の条件。 */
export function independentTermLines(sellerName: string): readonly string[] {
  return [
    `販売者はあなた（${sellerName}）です。`,
    "代金は、あなたの Stripe アカウントで直接受け取ります。",
    `料率は${INDEPENDENT_RATE}です（決済手数料こみ。NIHO が補います）。`,
    "返金・異議申立ての損失は、あなたの負担です。",
  ];
}
