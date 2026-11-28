import type { HostSupportPayoutMonth, SupportPayoutException, SupportPayoutStatement, SupportPayoutStatus, SupportTransferStatus } from "@niho-experience/experience-store";

const EXCEPTION_LABELS: Record<SupportPayoutException, string> = {
  NO_PAYOUT_ACCOUNT: "売上受取口座が未設定です",
  PAYOUT_ACCOUNT_NOT_READY: "売上受取口座の確認が完了していません",
  PAYMENT_REVIEW: "決済を確認中です",
  REFUND_IN_PROGRESS: "返金を処理中です",
  REFUND_FAILED: "返金の確認が必要です",
  DISPUTE_OPEN: "異議申立てを確認中です",
  AMOUNT_MISMATCH: "金額の照合が必要です",
  NO_CAPTURED_PAYMENT: "支払記録の照合が必要です",
  OCCURRENCE_IN_PROGRESS: "開催終了を待っています",
  TRANSFER_RESULT_UNKNOWN: "Stripe Transfer の結果を照合中です",
};

const TRANSFER_LABELS: Record<SupportTransferStatus, string> = {
  PENDING: "Stripe Transfer 準備中",
  SUBMITTING: "Stripe Transfer 処理中",
  TRANSFERRED: "Stripe Transfer 済み",
  FAILED: "Stripe Transfer 要確認",
  RESULT_UNKNOWN: "Stripe Transfer 照合中",
};

const PAYOUT_LABELS: Record<SupportPayoutStatus, string> = {
  SUBMITTING: "銀行送金を処理中",
  RESULT_UNKNOWN: "銀行送金を照合中",
  PENDING: "銀行入金の手続き待ち",
  IN_TRANSIT: "銀行へ入金中",
  PAID: "Stripe送金完了（銀行着金未確認）",
  FAILED: "銀行入金 要確認",
  CANCELED: "銀行入金 取消",
};

export const supportPayoutExceptionLabel = (exception: SupportPayoutException): string => EXCEPTION_LABELS[exception];

export const supportYen = (amount: number): string => `${amount.toLocaleString("ja-JP")}円（JPY）`;

export const supportMonthLabel = (month: string): string => {
  const [year, value] = month.split("-");
  return `${Number(year)}年${Number(value)}月`;
};

export interface SupportPayoutPresentation {
  readonly monthLabel: string;
  readonly dueLabel: string;
  readonly statusLabel: string;
  readonly transferLabel: string;
  readonly bankLabel: string;
  readonly attention: readonly string[];
}

/** Host/Admin share the same words. A Stripe Transfer is deliberately never presented as a bank arrival. */
export function supportPayoutPresentation(month: SupportPayoutStatement & { readonly transfer?: HostSupportPayoutMonth["transfer"] }): SupportPayoutPresentation {
  const transfer = month.transfer ?? null;
  const bankFailed = transfer?.payoutStatus === "FAILED" || transfer?.payoutStatus === "CANCELED";
  const attention = month.exceptions.map(supportPayoutExceptionLabel);
  if (month.drift.length > 0) attention.push(`確定後に返金・異議申立て等の変更があります（自動相殺しません）：予約 ${month.drift.join("、")}`);
  const statusLabel = month.drift.length > 0 ? "確定後の変更あり"
    : month.status === "NEEDS_ATTENTION" ? "要確認"
    : month.status === "NOTHING_TO_PAY" ? "支払なし"
    : month.status === "READY" ? "支払準備前"
    : bankFailed ? "銀行送金 要確認"
    : transfer?.payoutArrivedAtUtc ? "銀行着金確認済み"
    : "送金指示済み";
  return {
    monthLabel: supportMonthLabel(month.payoutMonth), dueLabel: `${month.dueOn}（15日支払期日）`, statusLabel,
    transferLabel: transfer ? TRANSFER_LABELS[transfer.status] : "Stripe Transfer 未実行",
    bankLabel: transfer?.payoutArrivedAtUtc && !bankFailed ? "銀行着金確認済み"
      : transfer?.payoutStatus ? PAYOUT_LABELS[transfer.payoutStatus] : "銀行入金 未記録",
    attention,
  };
}
