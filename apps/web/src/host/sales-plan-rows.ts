import { salesPlanCards, SALES_PLAN_LEAD } from "@/components/host/sales-plan-compare";
import { hostExperienceSalesEditPath } from "@/lib/host/routes";
import { INDEPENDENT_RATE, NIHO_SUPPORT_RATE, ratePercent } from "@/lib/sales-plan-facts";

/*
 * 設定の「売り方」（#940）：体験ごとの売り方を一覧で見て、体験の編集の「販売プラン」へ行って変える。
 * 読むのは、体験の一覧 API（体験の画面とホームの「公開までの道のり」が読むもの）の `salesPlan` と、予約の受付の理由（`bookingBlockers`）と、
 * サーバーの事実の「前の契約か」（`ProviderSalesContext.legacySupportContract`）だけ。新しい読み取りは足さない。
 * 言葉は、体験の編集の「販売プラン」（`HostSalesPlanChooser`・`sales-plan-compare.ts`・`publish-progress.ts` の `PLAN_NAME`）と同じ。
 */

export type SalesPlanRowKind = "niho-support" | "independent" | "agent" | "other" | "legacy" | "unchosen";

export interface SalesPlanProduct {
  readonly id: string;
  readonly title: string;
  /** null: 販売プランが無い（まだ選んでいない、または前の契約）。 */
  readonly salesPlan: null | {
    readonly plan: string;
    readonly feeBasisPoints?: number;
    readonly chargeMode?: string;
    readonly sellerParty?: string;
    /** ACTIVE 以外は、切り替えの途中（新しい予約を止めている）。 */
    readonly phase?: string;
    readonly pendingPlan?: string | null;
  };
  /** 予約の受付の理由（サーバーの判定）。 */
  readonly blockers: readonly string[];
}

export interface SalesPlanRow {
  readonly id: string;
  readonly title: string;
  readonly kind: SalesPlanRowKind;
  /** いまの売り方（体験の編集の「販売プラン」と同じ呼び方）。 */
  readonly label: string;
  /** 短く添える事実：[名前, 値]。分からない売り方には添えない。 */
  readonly facts: readonly (readonly [string, string])[];
  /** 切り替えの途中なら、切り替え先の名前。 */
  readonly switchingTo: string | null;
  /** 体験の編集の「販売プラン」の欄。 */
  readonly href: string;
  readonly action: string;
}

/** 売り方を選んでいないとき、サーバーが予約の受付の理由に挙げるもの（publish-progress.ts と同じ）。 */
const PLAN_CHOICE = ["SALES_PLAN_REQUIRED", "SELLER_REQUIRED"] as const;
/** 前の契約の条件（設定での同意）が足りないとき、サーバーが挙げるもの。 */
export const LEGACY_CONSENT_BLOCKERS = ["SUPPORT_CONSENT_REQUIRED"] as const;

const PLAN_NAME: Readonly<Record<string, string>> = {
  NIHO_SUPPORT_15: `NIHOサポート ${NIHO_SUPPORT_RATE}`,
  INDEPENDENT_10: `独立販売 ${INDEPENDENT_RATE}`,
  SUPPORTED_15: "サポート 15%（NIHO が代金を受け取る）",
  MANAGED_20: "完全代行 20%",
};

const cards = salesPlanCards({ nihoSellerName: "NIHO Travel の運営法人", hostSellerName: null, independentNeedsSetup: false });
const fact = (key: "niho-support" | "independent", name: string): string => cards.find((card) => card.key === key)!.facts.find(([label]) => label === name)![1];
/** 一覧に添える2つ：お客さんとの連絡（と返金）をする人、お金が届く日。2枚の表と同じ値。 */
const FACTS: Readonly<Record<"niho-support" | "independent", readonly (readonly [string, string])[]>> = {
  "niho-support": [["連絡と返金", fact("niho-support", "連絡と返金")], ["お金が届く日", fact("niho-support", "お金が届く日")]],
  independent: [["連絡と返金", "あなた"], ["お金が届く日", fact("independent", "お金が届く日")]],
};

/** 一覧の上の、2つの売り方の違い（体験の編集の「この体験を、どう売りますか」の2枚と同じ言葉）。 */
export const SALES_PLAN_SUMMARY: readonly { readonly headline: string; readonly plan: string; readonly line: string }[] = cards.map((card) => ({
  headline: card.headline,
  plan: card.plan,
  line: card.key === "niho-support"
    ? `連絡と返金は NIHO の事務局。お金は${fact("niho-support", "お金が届く日")}に届きます。`
    : `連絡と返金はあなた（返金や異議申立ての損失も、あなたの負担）。お金は Stripe の設定のとおり届きます。`,
}));
export { SALES_PLAN_LEAD };

function planKind(plan: NonNullable<SalesPlanProduct["salesPlan"]>): SalesPlanRowKind {
  if (plan.plan === "NIHO_SUPPORT_15" && plan.chargeMode === "PLATFORM" && plan.sellerParty === "NIHO") return "niho-support";
  if (plan.plan === "INDEPENDENT_10" && (plan.chargeMode === undefined || plan.chargeMode === "CONNECT_DIRECT")) return "independent";
  if (plan.chargeMode === "PLATFORM" && plan.sellerParty === "PROVIDER") return "agent";
  return "other";
}

function planLabel(plan: NonNullable<SalesPlanProduct["salesPlan"]>, kind: SalesPlanRowKind): string {
  if (kind === "agent") return PLAN_NAME.SUPPORTED_15!;
  const named = PLAN_NAME[plan.plan];
  if (named) return named;
  return typeof plan.feeBasisPoints === "number" ? `そのほかの売り方（${ratePercent(plan.feeBasisPoints)}）` : "そのほかの売り方";
}

/**
 * 体験ごとの1行。`legacy`：サーバーの事実の「前の契約のホストか」（null：確かめられない）。`legacyFeeBasisPoints`：前の契約の手数料（設定の同意から。
 * 分からないときは null。保存したが結果を確かめられないときは "checking"：古い手数料を言い切らない）。販売プランが無い体験は、売り方を選ぶ理由が
 * サーバーにあれば「まだ選んでいません」、前の契約のホストなら「前の契約」。
 */
export function salesPlanRow(product: SalesPlanProduct, context: { readonly legacy: boolean | null; readonly legacyFeeBasisPoints: number | null | "checking" }): SalesPlanRow {
  // The experience's 販売プラン, for the host the console keeps chosen (#964): the link names no host.
  const href = hostExperienceSalesEditPath(null, product.id);
  const base = { id: product.id, title: product.title || "（題のない体験）", href };
  const plan = product.salesPlan;
  if (plan === null) {
    const choiceLeft = product.blockers.some((code) => (PLAN_CHOICE as readonly string[]).includes(code));
    if (choiceLeft || context.legacy === false) return { ...base, kind: "unchosen", label: "まだ選んでいません", facts: [], switchingTo: null, action: "選ぶ" };
    const fee = context.legacyFeeBasisPoints;
    const label = fee === null ? "前の契約" : fee === "checking" ? "前の契約（手数料を確認中）" : `前の契約（${ratePercent(fee)}）`;
    return { ...base, kind: "legacy", label, facts: [], switchingTo: null, action: "新しい売り方にする" };
  }
  const kind = planKind(plan);
  const switching = plan.phase !== undefined && plan.phase !== "ACTIVE";
  return {
    ...base,
    kind,
    label: planLabel(plan, kind),
    facts: kind === "niho-support" || kind === "independent" ? FACTS[kind] : [],
    switchingTo: switching ? (plan.pendingPlan ? PLAN_NAME[plan.pendingPlan] ?? "新しい売り方" : "新しい売り方") : null,
    action: "変える",
  };
}

type ApiPlan = { plan?: unknown; feeBasisPoints?: unknown; chargeMode?: unknown; sellerParty?: unknown };
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/** 体験の一覧 API の答えから。形の分からない体験は入れない（売り方を言い当てられないものを、言い当てたように見せない）。 */
export function salesPlanProductsFrom(body: unknown): SalesPlanProduct[] | null {
  if (typeof body !== "object" || body === null || !Array.isArray((body as { products?: unknown }).products)) return null;
  return (body as { products: unknown[] }).products.flatMap((item): SalesPlanProduct[] => {
    if (typeof item !== "object" || item === null) return [];
    const product = item as { id?: unknown; draft?: { publicTitle?: unknown }; salesPlan?: unknown; bookingBlockers?: unknown; publicationBlockers?: unknown };
    if (typeof product.id !== "string" || !("salesPlan" in product)) return [];
    const title = text(product.draft?.publicTitle) ?? "";
    const blockers = [...new Set([...strings(product.bookingBlockers), ...strings(product.publicationBlockers)])];
    if (product.salesPlan === null) return [{ id: product.id, title, salesPlan: null, blockers }];
    const state = product.salesPlan as { current?: ApiPlan; phase?: unknown; pending?: ApiPlan | null };
    const plan = text(state?.current?.plan);
    if (!plan) return [];
    return [{
      id: product.id, title, blockers,
      salesPlan: {
        plan,
        ...(typeof state.current?.feeBasisPoints === "number" ? { feeBasisPoints: state.current.feeBasisPoints } : {}),
        ...(text(state.current?.chargeMode) ? { chargeMode: text(state.current?.chargeMode)! } : {}),
        ...(text(state.current?.sellerParty) ? { sellerParty: text(state.current?.sellerParty)! } : {}),
        ...(text(state.phase) ? { phase: text(state.phase)! } : {}),
        pendingPlan: text(state.pending?.plan) ?? null,
      },
    }];
  });
}

/**
 * 前の契約の手数料：ホスト全体の同意が、今の版（`consentVersion`）で記録されているときだけ。それ以外（同意が無い・古い版）は言わない（null）。
 */
export function legacyFeeOf(setting: { readonly platformFeeBasisPoints?: unknown; readonly supportConsentVersion?: unknown; readonly supportAgreementRevision?: unknown } | null, consentVersion: string): number | null {
  if (!setting || setting.supportConsentVersion !== consentVersion || !(Number(setting.supportAgreementRevision) > 0)) return null;
  return setting.platformFeeBasisPoints === 1000 || setting.platformFeeBasisPoints === 1500 ? setting.platformFeeBasisPoints : null;
}

/** 前の契約の条件（設定での同意）が要るか：前の契約の体験に、同意が足りないとサーバーが言っているとき。 */
export function legacyConsentNeeded(products: readonly SalesPlanProduct[]): boolean {
  return products.some((product) => product.salesPlan === null && product.blockers.some((code) => (LEGACY_CONSENT_BLOCKERS as readonly string[]).includes(code)));
}
