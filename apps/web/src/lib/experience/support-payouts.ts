import "server-only";
import {
  retrieveSupportPayoutAccountStatus, submitSupportBankPayout, submitSupportPayoutTransfer, SupportBankPayoutCreationUnknownError,
  SupportPayoutPreflightError, type SupportBankPayoutAnswer, type SupportPayoutTransferAnswer,
} from "@niho-experience/experience-payments";
import type { ExperienceConnectAccounts, SupportPayoutSendState, SupportPayoutStatements, SupportPayoutStatus } from "@niho-experience/experience-store";
import { nihoSupportModeForOrigin, nihoSupportStripeKeyMatches, type NihoSupportStripeMode } from "@/lib/niho-support-runtime";

export const SUPPORT_PAYOUT_RECONCILIATION_AGE_MS = 5 * 60 * 1000;

export interface SupportPayoutPayments {
  readonly retrieveAccountStatus: typeof retrieveSupportPayoutAccountStatus;
  readonly submitTransfer: typeof submitSupportPayoutTransfer;
  readonly submitBankPayout: typeof submitSupportBankPayout;
}

export interface SupportPayoutDeps {
  readonly statements: Pick<SupportPayoutStatements,
    "readSend" | "beginSend" | "recordTransfer" | "authorizeRetry" | "beginPayout" | "releasePayoutClaim" | "recordPayoutUnknown" | "recordPayoutObservation">;
  readonly connectAccounts: Pick<ExperienceConnectAccounts, "currentPayout" | "saveSnapshot">;
  /** The independent NIHO support sales gate. */
  readonly nihoSupportSalesEnabled: boolean;
  readonly siteOrigin: string;
  readonly platformStripeKey: string;
  /** Derived from the canonical site origin by resolve-config; never inferred from the key prefix here. */
  readonly stripeMode: NihoSupportStripeMode;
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

export type SupportBankPayoutRunResult =
  | { readonly kind: "disabled" | "busy" | "in_flight" }
  | { readonly kind: "waiting" | "review_required"; readonly issueCode: string }
  | { readonly kind: "recorded"; readonly status: Exclude<SupportPayoutStatus, "SUBMITTING" | "RESULT_UNKNOWN"> };

function payoutEntryEnabled(deps: SupportPayoutDeps): boolean {
  if (!deps.nihoSupportSalesEnabled) return false;
  let origin = "";
  try { origin = new URL(deps.siteOrigin).origin; } catch { /* rejected below */ }
  const expectedMode = nihoSupportModeForOrigin(origin);
  if (!expectedMode) throw new Error("Support payouts require a canonical NIHO Travel origin.");
  if (deps.stripeMode !== expectedMode) throw new Error("Support payouts require the Stripe mode of the canonical site.");
  if (!nihoSupportStripeKeyMatches(expectedMode, deps.platformStripeKey)) throw new Error("Support payouts require the configured Stripe mode.");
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
 * One explicit command execution for #745 part 1. The environment, explicit Stripe mode and key are checked before storage or Stripe is touched.
 */
export async function runSupportPayoutTransfer(
  commandId: string,
  deps: SupportPayoutDeps,
  retry?: SupportPayoutRetryAuthorization,
): Promise<SupportPayoutRunResult> {
  if (!payoutEntryEnabled(deps)) return { kind: "disabled" };
  const payments: SupportPayoutPayments = {
    retrieveAccountStatus: retrieveSupportPayoutAccountStatus,
    submitTransfer: submitSupportPayoutTransfer,
    submitBankPayout: submitSupportBankPayout,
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
    const reconciled = await payments.submitTransfer({ command: state.command, platformStripeKey: deps.platformStripeKey, stripeMode: deps.stripeMode, create: false });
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
      accountId: state.command.destinationAccountRef, providerId: state.command.providerId, platformStripeKey: deps.platformStripeKey, requireManualBankPayout: true,
      stripeMode: deps.stripeMode,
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
    answer = await payments.submitTransfer({ command: taken.command, platformStripeKey: deps.platformStripeKey, stripeMode: deps.stripeMode, create: true });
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

/**
 * One explicit command's bank Payout. Like part 1, this has no route or schedule. Old uncertain Transfers and Payouts are reconciled read-only
 * before refund drift is considered. A durable versioned claim precedes the only Payout create, and an uncertain create is never retried.
 */
export async function runSupportBankPayout(
  commandId: string, deps: SupportPayoutDeps, options: { readonly create: boolean } = { create: true },
): Promise<SupportBankPayoutRunResult> {
  if (!payoutEntryEnabled(deps)) return { kind: "disabled" };
  const payments: SupportPayoutPayments = {
    retrieveAccountStatus: retrieveSupportPayoutAccountStatus,
    submitTransfer: submitSupportPayoutTransfer,
    submitBankPayout: submitSupportBankPayout,
    ...deps.payments,
  };
  const now = () => deps.now?.() ?? new Date();
  let state = await deps.statements.readSend(commandId, now());

  // A prior Transfer invocation may have reached Stripe before its DB write failed. Reconcile it first; never let refund drift hide that money.
  if (state.transfer.status === "SUBMITTING" || state.transfer.status === "RESULT_UNKNOWN") {
    await runSupportPayoutTransfer(commandId, deps);
    state = await deps.statements.readSend(commandId, now());
  }
  if (state.transfer.status === "PENDING") return { kind: "waiting", issueCode: "support_bank_payout_transfer_not_sent" };
  if (state.transfer.status === "SUBMITTING" || state.transfer.status === "RESULT_UNKNOWN") return { kind: "in_flight" };
  if (state.transfer.status === "FAILED") return { kind: "review_required", issueCode: state.transfer.failureCode ?? "support_bank_payout_transfer_failed" };
  if (!state.transfer.stripeTransferRef) return { kind: "review_required", issueCode: "support_bank_payout_transfer_identity_missing" };

  const bankRead = (current: SupportPayoutSendState, create: boolean): Promise<SupportBankPayoutAnswer> => payments.submitBankPayout({
    command: current.command,
    stripeTransferRef: current.transfer.stripeTransferRef!,
    expectedPayoutRef: current.transfer.payoutRef,
    platformStripeKey: deps.platformStripeKey,
    stripeMode: deps.stripeMode,
    create,
    now: now(),
  });

  // Once claimed, every run is reconciliation only, including PAID: Stripe may later report FAILED for the same Payout.
  if (state.transfer.payoutStatus !== null) {
    let answer: SupportBankPayoutAnswer;
    try { answer = await bankRead(state, false); }
    catch (error) {
      if (error instanceof SupportPayoutPreflightError) return { kind: "waiting", issueCode: "support_bank_payout_read_failed" };
      throw error;
    }
    if (answer.kind === "observed") {
      const saved = await deps.statements.recordPayoutObservation(commandId, {
        expectedVersion: state.transfer.version, ...answer.observation,
      });
      if (saved.payoutStatus === "SUBMITTING" || saved.payoutStatus === "RESULT_UNKNOWN" || saved.payoutStatus === null) return { kind: "in_flight" };
      return { kind: "recorded", status: saved.payoutStatus };
    }
    if (answer.kind === "review_required" || answer.kind === "not_created") return { kind: "review_required", issueCode: answer.issueCode };
    if (answer.kind === "waiting") return { kind: "waiting", issueCode: "support_bank_payout_balance_pending" };
    // Absence/readiness after an uncertain create is evidence only for an operator; it never authorizes another create.
    return { kind: "in_flight" };
  }

  if (!options.create) return { kind: "waiting", issueCode: "support_bank_payout_before_submission" };
  if (!immutableFactsMatch(state)) return { kind: "review_required", issueCode: "support_bank_payout_settlement_drift" };
  const current = await deps.connectAccounts.currentPayout(state.command.providerId);
  const account = current?.account;
  if (!account || account.purpose !== "PAYOUT" || account.providerId !== state.command.providerId || account.retiredAtUtc !== null
    || account.stripeAccountRef !== state.command.destinationAccountRef) {
    return { kind: "review_required", issueCode: "support_bank_payout_account_changed" };
  }

  let preflight: SupportBankPayoutAnswer;
  try { preflight = await bankRead(state, false); }
  catch (error) {
    if (error instanceof SupportPayoutPreflightError) return { kind: "waiting", issueCode: "support_bank_payout_read_failed" };
    throw error;
  }
  if (preflight.kind === "observed") return { kind: "review_required", issueCode: "support_bank_payout_unclaimed_external_payout" };
  if (preflight.kind === "waiting") return { kind: "waiting", issueCode: "support_bank_payout_balance_pending" };
  if (preflight.kind === "review_required" || preflight.kind === "not_created") return { kind: "review_required", issueCode: preflight.issueCode };
  if (preflight.kind !== "ready") return { kind: "review_required", issueCode: "support_bank_payout_preflight_incomplete" };

  // Fence the DB facts and current account after the external reads, then take the one durable execution claim.
  const checkedVersion = state.transfer.version;
  state = await deps.statements.readSend(commandId, now());
  const currentAgain = await deps.connectAccounts.currentPayout(state.command.providerId);
  if (state.transfer.status !== "TRANSFERRED" || state.transfer.payoutStatus !== null || state.transfer.version !== checkedVersion || !immutableFactsMatch(state)
    || currentAgain?.account.id !== account.id || currentAgain.account.stripeAccountRef !== state.command.destinationAccountRef
    || currentAgain.account.retiredAtUtc !== null) return { kind: "busy" };
  const claimed = await deps.statements.beginPayout(commandId, checkedVersion);
  if (!claimed) return { kind: "busy" };
  state = { ...state, transfer: claimed };

  let answer: SupportBankPayoutAnswer;
  try {
    answer = await bankRead(state, true);
  } catch (error) {
    if (error instanceof SupportPayoutPreflightError) {
      await deps.statements.releasePayoutClaim(commandId, claimed.version);
      return { kind: "waiting", issueCode: "support_bank_payout_read_failed" };
    }
    if (error instanceof SupportBankPayoutCreationUnknownError) {
      await deps.statements.recordPayoutUnknown(commandId, claimed.version);
      return { kind: "in_flight" };
    }
    throw error;
  }
  if (answer.kind === "observed") {
    // Do not translate a persistence failure into UNKNOWN: Stripe's outcome is known, while the durable claim deliberately remains SUBMITTING for reconciliation.
    const saved = await deps.statements.recordPayoutObservation(commandId, { expectedVersion: claimed.version, ...answer.observation });
    if (saved.payoutStatus === "SUBMITTING" || saved.payoutStatus === "RESULT_UNKNOWN" || saved.payoutStatus === null) return { kind: "in_flight" };
    return { kind: "recorded", status: saved.payoutStatus };
  }
  if (answer.kind === "waiting" || answer.kind === "not_created") {
    await deps.statements.releasePayoutClaim(commandId, claimed.version);
    return answer.kind === "waiting"
      ? { kind: "waiting", issueCode: "support_bank_payout_balance_pending" }
      : { kind: "review_required", issueCode: answer.issueCode };
  }
  if (answer.kind === "review_required") return { kind: "review_required", issueCode: answer.issueCode };
  return { kind: "review_required", issueCode: "support_bank_payout_create_incomplete" };
}
