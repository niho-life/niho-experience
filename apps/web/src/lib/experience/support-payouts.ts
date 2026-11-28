import "server-only";
import {
  retrieveSupportPayoutAccountStatus, submitSupportPayoutTransfer, SupportPayoutPreflightError, type SupportPayoutTransferAnswer,
} from "@niho-experience/experience-payments";
import type { ExperienceConnectAccounts, SupportPayoutSendState, SupportPayoutStatements } from "@niho-experience/experience-store";

const STAGING_ORIGIN = "https://travel-stg.niho.life";
const TEST_KEY = /^(?:sk|rk)_test_[A-Za-z0-9_]+$/;
export const SUPPORT_PAYOUT_RECONCILIATION_AGE_MS = 5 * 60 * 1000;

export interface SupportPayoutPayments {
  readonly retrieveAccountStatus: typeof retrieveSupportPayoutAccountStatus;
  readonly submitTransfer: typeof submitSupportPayoutTransfer;
}

export interface SupportPayoutDeps {
  readonly statements: Pick<SupportPayoutStatements, "readSend" | "beginSend" | "recordTransfer" | "authorizeRetry">;
  readonly connectAccounts: Pick<ExperienceConnectAccounts, "currentPayout" | "saveSnapshot">;
  /** The existing staging-only NIHO support sales gate. There is no scheduler/API entry in this slice. */
  readonly nihoSupportSalesEnabled: boolean;
  readonly siteOrigin: string;
  readonly platformStripeKey: string;
  readonly payments?: Partial<SupportPayoutPayments>;
  readonly now?: () => Date;
  readonly reconciliationAgeMs?: number;
}

export interface SupportPayoutRetryAuthorization {
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
  readonly confirmedNoTransfer: true;
}

export type SupportPayoutRunResult =
  | { readonly kind: "disabled" }
  | { readonly kind: "transferred"; readonly stripeTransferRef: string; readonly adopted: boolean }
  | { readonly kind: "complete" | "failed" | "busy" | "waiting" | "reconciled_absent"; readonly issueCode?: string }
  | { readonly kind: "result_unknown" };

function testOnlyEntryEnabled(deps: SupportPayoutDeps): boolean {
  if (!deps.nihoSupportSalesEnabled) return false;
  let origin = "";
  try { origin = new URL(deps.siteOrigin).origin; } catch { /* rejected below */ }
  if (origin !== STAGING_ORIGIN) throw new Error("Support payouts are allowed only on the staging site.");
  if (!TEST_KEY.test(deps.platformStripeKey)) throw new Error("Support payouts require a Stripe test-mode platform key.");
  return true;
}

function immutableFactsMatch(state: SupportPayoutSendState): boolean {
  const { command, statement, transfer } = state;
  return statement.id === command.statementId && statement.providerId === command.providerId && statement.payoutMonth === command.payoutMonth
    && statement.currency === "JPY" && statement.status === "COMMANDED" && statement.hostYen === command.amountYen && statement.drift.length === 0
    && transfer.commandId === command.id;
}

const oldEnough = (state: SupportPayoutSendState, now: Date, ageMs: number) => {
  const changed = Date.parse(state.transfer.updatedAtUtc);
  return Number.isFinite(changed) && now.getTime() - changed >= ageMs;
};

/**
 * One explicit command execution for #745 part 1. It is intentionally not wired to a route, scheduler or the general job drain. The staging gate
 * and test key are checked before storage or Stripe is touched.
 */
export async function runSupportPayoutTransfer(
  commandId: string,
  deps: SupportPayoutDeps,
  retry?: SupportPayoutRetryAuthorization,
): Promise<SupportPayoutRunResult> {
  if (!testOnlyEntryEnabled(deps)) return { kind: "disabled" };
  const payments: SupportPayoutPayments = {
    retrieveAccountStatus: retrieveSupportPayoutAccountStatus,
    submitTransfer: submitSupportPayoutTransfer,
    ...deps.payments,
  };
  const now = () => deps.now?.() ?? new Date();
  const reconciliationAgeMs = deps.reconciliationAgeMs ?? SUPPORT_PAYOUT_RECONCILIATION_AGE_MS;
  if (!Number.isSafeInteger(reconciliationAgeMs) || reconciliationAgeMs < 60_000) throw new Error("The support payout reconciliation age is invalid.");

  let state = await deps.statements.readSend(commandId, now());
  if (state.transfer.status === "TRANSFERRED") return { kind: "complete" };
  if (state.transfer.status === "FAILED") return { kind: "failed", ...(state.transfer.failureCode ? { issueCode: state.transfer.failureCode } : {}) };

  if (state.transfer.status === "SUBMITTING" || state.transfer.status === "RESULT_UNKNOWN") {
    if (!oldEnough(state, now(), reconciliationAgeMs)) return { kind: "busy" };
    const reconciled = await payments.submitTransfer({ command: state.command, platformStripeKey: deps.platformStripeKey, create: false });
    if (reconciled.kind === "transferred" || reconciled.kind === "already_transferred") {
      await deps.statements.recordTransfer(commandId, {
        kind: "TRANSFERRED", stripeTransferRef: reconciled.stripeTransferRef, transferredAtUtc: reconciled.transferredAtUtc,
      });
      return { kind: "transferred", stripeTransferRef: reconciled.stripeTransferRef, adopted: true };
    }
    if (reconciled.kind === "review_required") {
      await deps.statements.recordTransfer(commandId, { kind: "FAILED", failureCode: reconciled.issueCode });
      return { kind: "failed", issueCode: reconciled.issueCode };
    }
    if (reconciled.kind !== "not_found") return { kind: "failed", issueCode: "support_payout_reconciliation_invalid_answer" };
    if (state.transfer.status !== "RESULT_UNKNOWN" || retry === undefined) return { kind: "reconciled_absent" };
    if (!immutableFactsMatch(state)) return { kind: "failed", issueCode: "support_payout_settlement_drift" };
    await deps.statements.authorizeRetry(commandId, retry);
    state = await deps.statements.readSend(commandId, now());
    if (state.transfer.status !== "PENDING" || !immutableFactsMatch(state)) return { kind: "busy" };
  }

  if (state.transfer.status !== "PENDING") return { kind: "busy" };
  if (!immutableFactsMatch(state)) return { kind: "failed", issueCode: "support_payout_settlement_drift" };
  const current = await deps.connectAccounts.currentPayout(state.command.providerId);
  const account = current?.account;
  if (!account || account.purpose !== "PAYOUT" || account.providerId !== state.command.providerId || account.retiredAtUtc !== null
    || account.stripeAccountRef !== state.command.destinationAccountRef) {
    return { kind: "waiting", issueCode: "support_payout_account_changed" };
  }
  let accountStatus;
  try {
    accountStatus = await payments.retrieveAccountStatus({
      accountId: state.command.destinationAccountRef, providerId: state.command.providerId, platformStripeKey: deps.platformStripeKey,
    });
  } catch {
    return { kind: "waiting", issueCode: "support_payout_account_read_failed" };
  }
  if (accountStatus.kind === "unreachable" || !accountStatus.payoutReady) {
    return { kind: "waiting", issueCode: accountStatus.kind === "unreachable" ? "support_payout_account_unreachable" : "support_payout_account_not_ready" };
  }
  await deps.connectAccounts.saveSnapshot(account.id, {
    state: accountStatus.state, payoutReady: accountStatus.payoutReady, detailsSubmitted: accountStatus.detailsSubmitted,
    payoutsEnabled: accountStatus.payoutsEnabled, transfersActive: accountStatus.transfersActive,
    requirementsHash: accountStatus.requirementsHash, readAtUtc: now().toISOString(),
  });

  // Re-read after the external account check: a legacy runner or cutover may have moved the row/account/facts while Stripe was being read.
  const checkedVersion = state.transfer.version;
  state = await deps.statements.readSend(commandId, now());
  const currentAgain = await deps.connectAccounts.currentPayout(state.command.providerId);
  if (state.transfer.status !== "PENDING" || state.transfer.version !== checkedVersion || !immutableFactsMatch(state)
    || currentAgain?.account.id !== account.id || currentAgain.account.stripeAccountRef !== state.command.destinationAccountRef
    || currentAgain.account.retiredAtUtc !== null) return { kind: "busy" };

  const taken = await deps.statements.beginSend(commandId);
  if (!taken) return { kind: "busy" };
  let answer: SupportPayoutTransferAnswer;
  try {
    answer = await payments.submitTransfer({ command: taken.command, platformStripeKey: deps.platformStripeKey, create: true });
  } catch (error) {
    if (error instanceof SupportPayoutPreflightError) {
      await deps.statements.recordTransfer(commandId, { kind: "NOT_SENT", expectedVersion: taken.transfer.version });
      return { kind: "waiting", issueCode: "support_payout_stripe_preflight_failed" };
    }
    await deps.statements.recordTransfer(commandId, { kind: "UNKNOWN" });
    return { kind: "result_unknown" };
  }
  // Record Stripe's answer separately. If saving it fails, SUBMITTING remains
  // available for read-only reconciliation of the same Transfer.
  if (answer.kind === "transferred" || answer.kind === "already_transferred") {
    await deps.statements.recordTransfer(commandId, {
      kind: "TRANSFERRED", stripeTransferRef: answer.stripeTransferRef, transferredAtUtc: answer.transferredAtUtc,
    });
    return { kind: "transferred", stripeTransferRef: answer.stripeTransferRef, adopted: answer.kind === "already_transferred" };
  }
  if (answer.kind === "not_created") {
    await deps.statements.recordTransfer(commandId, { kind: "NOT_SENT", expectedVersion: taken.transfer.version });
    return { kind: "waiting", issueCode: `support_payout_${answer.reason}` };
  }
  const issueCode = answer.kind === "refused" || answer.kind === "review_required" ? answer.issueCode : "support_payout_unexpected_not_found";
  await deps.statements.recordTransfer(commandId, { kind: "FAILED", failureCode: issueCode });
  return { kind: "failed", issueCode };
}
