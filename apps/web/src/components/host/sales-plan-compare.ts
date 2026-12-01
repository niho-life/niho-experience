/*
 * 売り方を2枚並べて比べる（#891、基準モック guest-airy-v1 の「売り方を選ぶ」）。違いは、お客さんと連絡する人・契約の相手・要る物・お金が届く日・1万円ならいくら。
 * 事実の出どころは docs/experience-sales-plans.md（担当範囲・報酬・料率）と、各プランの欄（`HostNihoSupportSalesSection`・`HostIndependentSalesSection`）の箇条書き。
 * 料率・規約・同意の文面は変えない。ここは、選ぶ前に違いを見せるための要約だけ。純粋なデータなので、何を言うかを単体で確かめられる。
 */

import { INDEPENDENT_DISCLOSURE_TEXT, INDEPENDENT_EXAMPLE_YEN, INDEPENDENT_RATE, NIHO_SUPPORT_EXAMPLE_YEN, NIHO_SUPPORT_PAYOUT_TIMING, NIHO_SUPPORT_RATE } from "@/lib/sales-plan-facts";

export { INDEPENDENT_EXAMPLE_YEN, NIHO_SUPPORT_EXAMPLE_YEN };

export type SalesPlanKey = "niho-support" | "independent";

export interface SalesPlanCard {
  readonly key: SalesPlanKey;
  /** 見出し：どうするか。 */
  readonly headline: string;
  /** プランの名前（規約と同意の文面と同じ呼び方）。 */
  readonly plan: string;
  /** 比べる項目：[名前, 値]。2枚で同じ順・同じ名前。 */
  readonly facts: readonly (readonly [string, string])[];
  /** 選べないときの1行（自分の Stripe がまだ、など）。 */
  readonly needs?: string;
}

const yen = (value: number) => `${value.toLocaleString("ja-JP")}円`;

export function salesPlanCards(input: {
  /** NIHOサポートの販売者（NIHO の運営法人）。 */
  readonly nihoSellerName: string;
  /** 独立販売の販売者（ホスト自身）。まだ分からない（自分の Stripe が未登録）ときは null。 */
  readonly hostSellerName: string | null;
  /** 独立販売を選ぶのに、先に自分の Stripe と販売者表示が要る（自分の Stripe が未登録）。 */
  readonly independentNeedsSetup: boolean;
}): readonly SalesPlanCard[] {
  return [
    {
      key: "niho-support", headline: "NIHO に任せる", plan: `NIHOサポート ${NIHO_SUPPORT_RATE}`,
      facts: [
        ["連絡と返金", "NIHO の事務局"],
        ["契約の相手", input.nihoSellerName],
        ["要る物", "なし。受取口座は、あとで報酬を受け取るときに使います"],
        ["お金が届く日", `${NIHO_SUPPORT_PAYOUT_TIMING}（ホストごとにまとめて）`],
        ["1万円なら", `手取り ${yen(NIHO_SUPPORT_EXAMPLE_YEN)}（決済手数料こみ）`],
      ],
    },
    {
      key: "independent", headline: "自分で売る", plan: `独立販売 ${INDEPENDENT_RATE}`,
      facts: [
        ["連絡と返金", "あなた（返金や異議申立ての損失も、あなたの負担）"],
        ["契約の相手", input.hostSellerName ? `あなた（${input.hostSellerName}）` : "あなた"],
        ["要る物", `自分の Stripe（10分ほど）と、販売者の情報の公開：${INDEPENDENT_DISCLOSURE_TEXT}`],
        ["お金が届く日", "Stripe の設定のとおり"],
        ["1万円なら", `手取り ${yen(INDEPENDENT_EXAMPLE_YEN)}（決済手数料こみ）`],
      ],
      ...(input.independentNeedsSetup ? { needs: "先に自分の Stripe と販売者表示が要ります。受取口座の画面で、自分の Stripe を登録してください。" } : {}),
    },
  ];
}

/** 予約の受け方の2つ。承認制の確認は NIHO の事務局が行う（NIHOサポートだけ。独立販売は即時確定）。 */
export const ACCEPTANCE_CHOICES = [
  { value: "INSTANT", label: "すぐ確定する", help: "お支払いが済むと、予約が決まります。" },
  { value: "APPROVAL", label: "確かめてから確定する", help: "NIHO の事務局が申込みを確かめ、承認のあとに支払ってもらいます。" },
] as const;

export const SALES_PLAN_LEAD = "あとで変えられます（変えるときは、予約の受付をいったん止めます）。";
