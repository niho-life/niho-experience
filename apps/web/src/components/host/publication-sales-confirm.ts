import { INDEPENDENT_RATE, NIHO_SUPPORT_PAYOUT_TIMING, NIHO_SUPPORT_RATE } from "@/lib/sales-plan-facts";

/*
 * 販売プランを選ぶ・切り替える前の確認の言葉（#867）。チェックを入れて1回押しただけで確定していたので、押す前に、
 * 販売者・料率・返金などの負担・受付がどうなるかを言う。規約と同意の文面（`/host/terms/sales/*`）は変えない。ここは、押す前の要約だけ。
 * 事実の出どころ：docs/experience-sales-plans.md（担当範囲・報酬）、`HostIndependentSalesSection`・`HostNihoSupportSalesSection` の欄の箇条書き。
 * 純粋な関数なので、何を言うかを単体で確かめられる。
 */

export type SalesPlanChoice = "independent" | "niho-support";
/** choose: まだプランが無い。switch: いまのプランから切り替える。 */
export type SalesPlanChange = "choose" | "switch";

export interface SalesPlanConfirmCopy {
  readonly title: string;
  readonly description: string;
  /** 販売者・料率・返金の負担・受付、の順。 */
  readonly points: readonly string[];
  readonly confirm: string;
}

const PLAN_NAME: Record<SalesPlanChoice, string> = { independent: "独立 10%（自分の Stripe で販売）", "niho-support": "NIHOサポート 15%" };

/** 確認の対象（プランが変わる押し方）か。再開・同じプランの条件の更新・同じ操作の結果の確認は、新しい約束をしないので確認を挟まない。 */
export function salesPlanNeedsConfirm(change: "choose" | "switch" | "reconsent" | "resume" | null, retrying: boolean): change is SalesPlanChange {
  return !retrying && (change === "choose" || change === "switch");
}

export function salesPlanConfirmCopy(plan: SalesPlanChoice, change: SalesPlanChange, sellerName: string): SalesPlanConfirmCopy {
  const name = PLAN_NAME[plan];
  const stopped = change === "switch"
    ? "切り替えたあとも、予約の受付は止まったままです。新しい条件を確認して、自分で受付を再開するまで、新しい予約は入りません。受け付け済みの予約と決済の記録は、元の条件のまま残ります。"
    : "予約の受付は、このあと公開の手順から自分で始めます。";
  const points = plan === "independent"
    ? [
      `販売者：あなた（${sellerName}）です。旅行者との契約は、あなたと結ばれます。`,
      `料率：${INDEPENDENT_RATE}（決済手数料こみ）です。代金は、あなたの Stripe アカウントで直接受け取ります。`,
      "返金・取消・異議申立て：あなたが判断し、対応します。返金や異議申立ての損失は、あなたの負担です。",
      `受付：${stopped}`,
    ]
    : [
      `販売者：${sellerName}です。旅行者との契約は、NIHO と結ばれます。`,
      `料率：${NIHO_SUPPORT_RATE}（決済手数料こみ）です。代金は NIHO の Stripe で受けます。報酬は、体験を${NIHO_SUPPORT_PAYOUT_TIMING}に、ホストごとにまとめて支払います。`,
      "返金・取消・異議申立て：NIHO 事務局が判断し、対応します。返金した分は、報酬から差し引かれます。",
      `受付：${stopped}`,
    ];
  return {
    title: change === "switch" ? `販売プランを「${name}」に切り替えますか？` : `販売プランを「${name}」にしますか？`,
    description: change === "switch" ? "切り替えると、この体験の新しい予約は、次の条件で受け付けます。" : "この体験の予約は、次の条件で受け付けます。",
    points,
    confirm: change === "switch" ? "切り替える" : "このプランにする",
  };
}
