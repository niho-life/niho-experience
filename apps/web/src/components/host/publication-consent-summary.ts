import { travelerCancellationText, type PublicationTermsForm } from "./publication-terms";
import { INDEPENDENT_RATE, NIHO_SUPPORT_RATE } from "@/lib/sales-plan-facts";

/*
 * 「同意して始める」（予約の受付を始める・受付中の変更の公開）の確認に出す、同意する内容の要約（#891）：売り方の名前・料率・取消条件と、規約へのリンク。
 * 何に同意するかを、ボタンを押す前に見せる。規約と同意の文面は変えない（リンクで本文へ）。純粋な関数なので、何を言うかを単体で確かめられる。
 */

export interface ConsentSummary {
  readonly lines: readonly string[];
  readonly termsHref: string;
}

const PLAN: Readonly<Record<string, { name: string; terms: string; feeIncludesPayment: boolean }>> = {
  NIHO_SUPPORT_15: { name: `NIHOサポート ${NIHO_SUPPORT_RATE}`, terms: "/host/terms/sales/niho-support", feeIncludesPayment: true },
  INDEPENDENT_10: { name: `独立販売 ${INDEPENDENT_RATE}`, terms: "/host/terms/sales/independent", feeIncludesPayment: true },
};

export function consentSummary(input: {
  readonly plan: { readonly plan?: string; readonly feeBasisPoints?: number } | null;
  readonly terms: Pick<PublicationTermsForm, "cancellationPolicy" | "cancellationWindowValue" | "cancellationWindowUnit" | "cancellationRefundPercent">;
}): ConsentSummary {
  const known = input.plan?.plan ? PLAN[input.plan.plan] : undefined;
  const lines: string[] = [];
  if (known) lines.push(`売り方：${known.name}`);
  const rate = input.plan?.feeBasisPoints;
  if (typeof rate === "number") lines.push(`料率：${(rate / 100).toLocaleString("ja-JP")}%${known?.feeIncludesPayment ? "（決済手数料こみ）" : ""}`);
  const cancellation = travelerCancellationText(input.terms, "ja");
  if (cancellation) lines.push(`取消条件：${cancellation}`);
  return { lines, termsHref: known?.terms ?? "/host/terms" };
}
