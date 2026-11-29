import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { SupportBankPayoutCreationUnknownError, SupportPayoutCreationUnknownError } from "@niho-experience/experience-payments";
import { runSupportBankPayout, runSupportPayoutTransfer, type SupportPayoutDeps } from "./support-payouts";

const COMMAND = "123e4567-e89b-42d3-a456-426614174001";
const STATEMENT = "123e4567-e89b-42d3-a456-426614174002";
const ACCOUNT_ROW = "123e4567-e89b-42d3-a456-426614174003";
const PROVIDER = "provider-support-a";
const MONTH = "2026-11-01";
const ACCOUNT = "acct_HostPayout0001";
const NOW = new Date("2026-12-10T00:10:00.000Z");

function setup(over: { status?: string; updatedAtUtc?: string; submit?: () => Promise<unknown>; enabled?: boolean; origin?: string; key?: string; mode?: "test" | "live" } = {}) {
  let status = over.status ?? "PENDING";
  let version = 1;
  const command = {
    id: COMMAND, statementId: STATEMENT, providerId: PROVIDER, payoutMonth: MONTH, amountYen: 8_500, destinationAccountRef: ACCOUNT,
    transferGroup: `niho-experience-support-payout:${PROVIDER}:${MONTH}`, idempotencyKey: `experience-support-payout:${COMMAND}`,
    createdAtUtc: "2026-12-10T00:00:00.000Z",
  };
  const sendState = () => ({
    command,
    transfer: {
      commandId: COMMAND, status, attempts: status === "PENDING" ? 0 : 1, stripeTransferRef: null, failureCode: null,
      payoutRef: null, payoutStatus: null, payoutArrivedAtUtc: null, version,
      updatedAtUtc: over.updatedAtUtc ?? "2026-12-10T00:00:00.000Z",
    },
    statement: {
      id: STATEMENT, providerId: PROVIDER, payoutMonth: MONTH, dueOn: "2026-12-15", currency: "JPY" as const,
      status: "COMMANDED" as const, exceptions: [], version: 2, calculatedAtUtc: "2026-12-01T00:00:00.000Z",
      bookingCount: 1, capturedYen: 10_000, refundedYen: 0, lostDisputeYen: 0, confirmedYen: 10_000,
      nihoYen: 1_500, hostYen: 8_500, lines: [], drift: [] as string[],
    },
  });
  const statements = {
    readSend: vi.fn(async () => sendState()),
    beginSend: vi.fn(async () => {
      if (status !== "PENDING") return null;
      status = "SUBMITTING"; version += 1;
      return { command, transfer: sendState().transfer };
    }),
    recordTransfer: vi.fn(async (_id: string, outcome: { kind: string; expectedVersion?: number; failureCode?: string }) => {
      if (outcome.kind === "NOT_SENT") status = "PENDING";
      else if (outcome.kind === "UNKNOWN") status = "RESULT_UNKNOWN";
      else if (outcome.kind === "FAILED") status = "FAILED";
      else status = "TRANSFERRED";
      version += 1;
      return sendState().transfer;
    }),
    authorizeRetry: vi.fn(async (_id: string, input: { expectedVersion: number; idempotencyKey: string }) => {
      if (status !== "RESULT_UNKNOWN" || input.expectedVersion !== version || input.idempotencyKey !== command.idempotencyKey) throw new Error("conflict");
      status = "PENDING"; version += 1; return sendState().transfer;
    }),
  };
  const account = {
    id: ACCOUNT_ROW, providerId: PROVIDER, purpose: "PAYOUT", stripeAccountRef: ACCOUNT, creationParams: {}, createdByHostAccountId: "hst_sample",
    createdAtUtc: "2026-11-01T00:00:00.000Z", retiredAtUtc: null,
  };
  const connectAccounts = { currentPayout: vi.fn(async () => ({ account, snapshot: null })), saveSnapshot: vi.fn(async () => ({ saved: true, mailQueued: false })) };
  const payments = {
    retrieveAccountStatus: vi.fn(async () => ({
      kind: "read", state: "READY", payoutReady: true, detailsSubmitted: true, payoutsEnabled: true, transfersActive: true,
      requirementsHash: "a".repeat(64), mismatch: false,
    })),
    submitTransfer: vi.fn(over.submit ?? (async () => ({
      kind: "transferred", stripeTransferRef: "tr_SupportPayout0001", transferredAtUtc: "2026-12-10T00:00:00.000Z",
    }))),
  };
  const deps = {
    statements, connectAccounts, payments, nihoSupportSalesEnabled: over.enabled ?? true,
    siteOrigin: over.origin ?? "https://travel-stg.niho.life", platformStripeKey: over.key ?? "sk_test_synthetic",
    stripeMode: over.mode ?? "test",
    now: () => NOW,
  } as unknown as SupportPayoutDeps;
  return { deps, statements, connectAccounts, payments, state: () => ({ status, version }) };
}

describe("runSupportPayoutTransfer", () => {
  it("re-reads the account and immutable settlement, then records the Transfer", async () => {
    const s = setup();
    await expect(runSupportPayoutTransfer(COMMAND, s.deps)).resolves.toEqual({
      kind: "transferred", stripeTransferRef: "tr_SupportPayout0001", adopted: false,
    });
    expect(s.statements.readSend).toHaveBeenCalledTimes(2);
    expect(s.connectAccounts.currentPayout).toHaveBeenCalledTimes(2);
    expect(s.payments.retrieveAccountStatus).toHaveBeenCalledWith({
      accountId: ACCOUNT, providerId: PROVIDER, platformStripeKey: "sk_test_synthetic", stripeMode: "test", requireManualBankPayout: true,
    });
    expect(s.statements.beginSend).toHaveBeenCalledOnce();
    expect(s.statements.recordTransfer).toHaveBeenCalledWith(COMMAND, {
      kind: "TRANSFERRED", stripeTransferRef: "tr_SupportPayout0001", transferredAtUtc: "2026-12-10T00:00:00.000Z",
    });
  });

  it("lets only one concurrent runner take PENDING", async () => {
    const s = setup();
    const answers = await Promise.all([runSupportPayoutTransfer(COMMAND, s.deps), runSupportPayoutTransfer(COMMAND, s.deps)]);
    expect(answers.filter((answer) => answer.kind === "transferred")).toHaveLength(1);
    expect(s.payments.submitTransfer).toHaveBeenCalledTimes(1);
  });

  it("keeps create timeout unknown, a mismatch failed, and known no-create retryable as PENDING", async () => {
    const timeout = setup({ submit: async () => { throw new SupportPayoutCreationUnknownError(new Error("timeout")); } });
    await expect(runSupportPayoutTransfer(COMMAND, timeout.deps)).resolves.toEqual({ kind: "result_unknown" });
    expect(timeout.state().status).toBe("RESULT_UNKNOWN");
    expect(timeout.statements.recordTransfer).toHaveBeenCalledWith(COMMAND, { kind: "UNKNOWN" });

    const mismatch = setup({ submit: async () => ({ kind: "review_required", issueCode: "support_payout_transfer_mismatch" }) });
    await expect(runSupportPayoutTransfer(COMMAND, mismatch.deps)).resolves.toEqual({ kind: "failed", issueCode: "support_payout_transfer_mismatch" });
    expect(mismatch.state().status).toBe("FAILED");

    const short = setup({ submit: async () => ({ kind: "not_created", reason: "available_balance_short" }) });
    await expect(runSupportPayoutTransfer(COMMAND, short.deps)).resolves.toEqual({ kind: "waiting", issueCode: "support_payout_available_balance_short" });
    expect(short.state().status).toBe("PENDING");
    expect(short.statements.recordTransfer).toHaveBeenCalledWith(COMMAND, { kind: "NOT_SENT", expectedVersion: 2 });
  });

  it("old unknown is read-only on absence unless exact version and idempotency are explicitly authorized", async () => {
    const recent = setup({ status: "SUBMITTING", updatedAtUtc: "2026-12-10T00:09:00.000Z" });
    await expect(runSupportPayoutTransfer(COMMAND, recent.deps)).resolves.toEqual({ kind: "busy" });
    expect(recent.payments.submitTransfer).not.toHaveBeenCalled();

    const submitting = setup({ status: "SUBMITTING", submit: async () => ({ kind: "not_found" }) });
    await expect(runSupportPayoutTransfer(COMMAND, submitting.deps)).resolves.toEqual({ kind: "reconciled_absent" });
    expect(submitting.statements.authorizeRetry).not.toHaveBeenCalled();
    expect(submitting.statements.beginSend).not.toHaveBeenCalled();

    const absent = setup({ status: "RESULT_UNKNOWN", submit: async () => ({ kind: "not_found" }) });
    await expect(runSupportPayoutTransfer(COMMAND, absent.deps)).resolves.toEqual({ kind: "reconciled_absent" });
    expect(absent.statements.authorizeRetry).not.toHaveBeenCalled();
    expect(absent.statements.beginSend).not.toHaveBeenCalled();

    const wrong = setup({ status: "RESULT_UNKNOWN", submit: async () => ({ kind: "not_found" }) });
    await expect(runSupportPayoutTransfer(COMMAND, wrong.deps, {
      expectedVersion: 1, idempotencyKey: "experience-support-payout:wrong", confirmedNoTransfer: true,
    })).rejects.toThrow("conflict");
    expect(wrong.statements.beginSend).not.toHaveBeenCalled();

    const retry = setup({ status: "RESULT_UNKNOWN" });
    retry.payments.submitTransfer.mockResolvedValueOnce({ kind: "not_found" }).mockResolvedValueOnce({
      kind: "transferred", stripeTransferRef: "tr_SupportPayout0001", transferredAtUtc: "2026-12-10T00:00:00.000Z",
    });
    await expect(runSupportPayoutTransfer(COMMAND, retry.deps, {
      expectedVersion: 1, idempotencyKey: `experience-support-payout:${COMMAND}`, confirmedNoTransfer: true,
    })).resolves.toMatchObject({ kind: "transferred" });
    expect(retry.statements.authorizeRetry).toHaveBeenCalledOnce();
    expect(retry.payments.submitTransfer).toHaveBeenNthCalledWith(1, expect.objectContaining({ create: false }));
    expect(retry.payments.submitTransfer).toHaveBeenNthCalledWith(2, expect.objectContaining({ create: true }));
  });

  it("reconciles a Transfer after saving its result fails, including after a refund changes the statement", async () => {
    const s = setup();
    s.statements.recordTransfer.mockRejectedValueOnce(new Error("temporary store failure"));
    await expect(runSupportPayoutTransfer(COMMAND, s.deps)).rejects.toThrow("temporary store failure");
    expect(s.state().status).toBe("SUBMITTING");
    expect(s.statements.recordTransfer).toHaveBeenCalledTimes(1);
    const current = await s.statements.readSend();
    s.statements.readSend.mockResolvedValueOnce({
      ...current, statement: { ...current.statement, drift: ["booking-changed-after-stripe"] },
    });
    s.payments.submitTransfer.mockResolvedValueOnce({
      kind: "already_transferred", stripeTransferRef: "tr_SupportPayout0001", transferredAtUtc: "2026-12-10T00:00:00.000Z",
    });
    await expect(runSupportPayoutTransfer(COMMAND, s.deps)).resolves.toMatchObject({ kind: "transferred", adopted: true });
    expect(s.payments.submitTransfer).toHaveBeenLastCalledWith(expect.objectContaining({ create: false }));
    expect(s.statements.beginSend).toHaveBeenCalledTimes(1);
  });

  it("does not touch storage when disabled and rejects origin/mode/key mismatches before storage", async () => {
    const off = setup({ enabled: false });
    await expect(runSupportPayoutTransfer(COMMAND, off.deps)).resolves.toEqual({ kind: "disabled" });
    expect(off.statements.readSend).not.toHaveBeenCalled();
    await expect(runSupportPayoutTransfer(COMMAND, setup({ origin: "https://preview.example" }).deps)).rejects.toThrow("canonical");
    await expect(runSupportPayoutTransfer(COMMAND, setup({ origin: "https://travel.niho.life" }).deps)).rejects.toThrow("mode");
    await expect(runSupportPayoutTransfer(COMMAND, setup({ key: "sk_live_never" }).deps)).rejects.toThrow("configured Stripe mode");
  });

  it("passes explicit live mode through every production adapter call", async () => {
    const live = setup({ origin: "https://travel.niho.life", key: "sk_live_synthetic", mode: "live" });
    await expect(runSupportPayoutTransfer(COMMAND, live.deps)).resolves.toMatchObject({ kind: "transferred" });
    expect(live.payments.retrieveAccountStatus).toHaveBeenCalledWith(expect.objectContaining({ stripeMode: "live" }));
    expect(live.payments.submitTransfer).toHaveBeenCalledWith(expect.objectContaining({ stripeMode: "live", create: true }));
  });
});

function bankSetup(over: { payoutStatus?: string | null; payoutRef?: string | null; drift?: string[]; saveFails?: boolean } = {}) {
  let version = 4;
  let payoutStatus = over.payoutStatus ?? null;
  let payoutRef = over.payoutRef ?? (payoutStatus && !["SUBMITTING", "RESULT_UNKNOWN"].includes(payoutStatus) ? "po_SupportPayout0001" : null);
  const command = {
    id: COMMAND, statementId: STATEMENT, providerId: PROVIDER, payoutMonth: MONTH, amountYen: 8_500, destinationAccountRef: ACCOUNT,
    transferGroup: `niho-experience-support-payout:${PROVIDER}:${MONTH}`, idempotencyKey: `experience-support-payout:${COMMAND}`,
    createdAtUtc: "2026-12-10T00:00:00.000Z",
  };
  const transfer = () => ({
    commandId: COMMAND, status: "TRANSFERRED" as const, attempts: 1, stripeTransferRef: "tr_SupportPayout0001", failureCode: null,
    payoutRef, payoutStatus, payoutArrivedAtUtc: null, payoutIdempotencyKey: payoutStatus ? `experience-support-bank-payout:${COMMAND}` : null,
    payoutClaimedAtUtc: payoutStatus ? "2026-12-10T00:05:00.000Z" : null, payoutExpectedArrivalAtUtc: null,
    payoutStripePaidAtUtc: payoutStatus === "PAID" ? "2026-12-10T00:08:00.000Z" : null, payoutFailureCode: null,
    version, updatedAtUtc: "2026-12-10T00:05:00.000Z",
  });
  const send = () => ({
    command, transfer: transfer(), statement: {
      id: STATEMENT, providerId: PROVIDER, payoutMonth: MONTH, dueOn: "2026-12-15", currency: "JPY" as const, status: "COMMANDED" as const,
      exceptions: [], version: 2, calculatedAtUtc: "2026-12-01T00:00:00.000Z", bookingCount: 1, capturedYen: 10_000,
      refundedYen: 0, lostDisputeYen: 0, confirmedYen: 10_000, nihoYen: 1_500, hostYen: 8_500, lines: [], drift: over.drift ?? [],
    },
  });
  const statements = {
    readSend: vi.fn(async () => send()), beginSend: vi.fn(), recordTransfer: vi.fn(), authorizeRetry: vi.fn(),
    beginPayout: vi.fn(async (_id: string, expected: number) => {
      if (payoutStatus !== null || expected !== version) return null;
      payoutStatus = "SUBMITTING"; version += 1; return transfer();
    }),
    releasePayoutClaim: vi.fn(async () => { payoutStatus = null; payoutRef = null; version += 1; return transfer(); }),
    recordPayoutUnknown: vi.fn(async (_id: string, expected: number) => {
      if (expected !== version) throw new Error("stale");
      payoutStatus = "RESULT_UNKNOWN"; version += 1; return transfer();
    }),
    recordPayoutObservation: vi.fn(async (_id: string, observation: { expectedVersion: number; status: string; payoutRef: string }) => {
      if (over.saveFails) throw new Error("temporary bank store failure");
      if (observation.expectedVersion !== version) throw new Error("stale");
      payoutStatus = observation.status; payoutRef = observation.payoutRef; version += 1; return transfer();
    }),
  };
  const account = {
    id: ACCOUNT_ROW, providerId: PROVIDER, purpose: "PAYOUT", stripeAccountRef: ACCOUNT, creationParams: {}, createdByHostAccountId: "hst_sample",
    createdAtUtc: "2026-11-01T00:00:00.000Z", retiredAtUtc: null,
  };
  const submitBankPayout = vi.fn();
  const deps = {
    statements, connectAccounts: { currentPayout: vi.fn(async () => ({ account, snapshot: null })), saveSnapshot: vi.fn() },
    payments: { submitBankPayout, submitTransfer: vi.fn(), retrieveAccountStatus: vi.fn() }, nihoSupportSalesEnabled: true,
    siteOrigin: "https://travel-stg.niho.life", platformStripeKey: "sk_test_synthetic", stripeMode: "test", now: () => NOW,
  } as unknown as SupportPayoutDeps;
  return { deps, statements, submitBankPayout, state: () => ({ payoutStatus, payoutRef, version }) };
}

const BANK_OBSERVATION = {
  payoutRef: "po_SupportPayout0001", status: "PENDING" as const, expectedArrivalAtUtc: "2026-12-11T00:00:00.000Z",
  failureCode: null, observedAtUtc: "2026-12-10T00:10:00.000Z",
};

describe("runSupportBankPayout", () => {
  it("does not claim when the transferred credit is still pending or the read finds a duplicate", async () => {
    const pending = bankSetup();
    pending.submitBankPayout.mockResolvedValueOnce({ kind: "waiting", reason: "balance_pending" });
    await expect(runSupportBankPayout(COMMAND, pending.deps)).resolves.toEqual({ kind: "waiting", issueCode: "support_bank_payout_balance_pending" });
    expect(pending.statements.beginPayout).not.toHaveBeenCalled();

    const duplicate = bankSetup();
    duplicate.submitBankPayout.mockResolvedValueOnce({ kind: "review_required", issueCode: "support_bank_payout_duplicate" });
    await expect(runSupportBankPayout(COMMAND, duplicate.deps)).resolves.toEqual({ kind: "review_required", issueCode: "support_bank_payout_duplicate" });
    expect(duplicate.statements.beginPayout).not.toHaveBeenCalled();
  });

  it("leaves an unsubmitted bank payout untouched in a read-only run", async () => {
    const s = bankSetup();
    await expect(runSupportBankPayout(COMMAND, s.deps, { create: false }))
      .resolves.toEqual({ kind: "waiting", issueCode: "support_bank_payout_before_submission" });
    expect(s.submitBankPayout).not.toHaveBeenCalled();
    expect(s.statements.beginPayout).not.toHaveBeenCalled();
  });

  it("keeps an uncertain create in flight and never releases it for retry", async () => {
    const s = bankSetup();
    s.submitBankPayout.mockResolvedValueOnce({ kind: "ready" }).mockRejectedValueOnce(new SupportBankPayoutCreationUnknownError(new Error("timeout")));
    await expect(runSupportBankPayout(COMMAND, s.deps)).resolves.toEqual({ kind: "in_flight" });
    expect(s.state().payoutStatus).toBe("RESULT_UNKNOWN");
    expect(s.statements.recordPayoutUnknown).toHaveBeenCalledOnce();
    expect(s.statements.releasePayoutClaim).not.toHaveBeenCalled();
  });

  it("leaves the durable claim SUBMITTING when saving a known Stripe create result fails", async () => {
    const s = bankSetup({ saveFails: true });
    s.submitBankPayout.mockResolvedValueOnce({ kind: "ready" }).mockResolvedValueOnce({ kind: "observed", observation: BANK_OBSERVATION, adopted: false });
    await expect(runSupportBankPayout(COMMAND, s.deps)).rejects.toThrow("temporary bank store failure");
    expect(s.state().payoutStatus).toBe("SUBMITTING");
    expect(s.statements.recordPayoutUnknown).not.toHaveBeenCalled();
    expect(s.statements.releasePayoutClaim).not.toHaveBeenCalled();
  });

  it("records a fresh same-ID late failure after PAID with the observed version", async () => {
    const s = bankSetup({ payoutStatus: "PAID", payoutRef: "po_SupportPayout0001" });
    const expectedVersion = s.state().version;
    s.submitBankPayout.mockResolvedValueOnce({ kind: "observed", adopted: false, observation: {
      ...BANK_OBSERVATION, status: "FAILED", failureCode: "account_closed",
    } });
    await expect(runSupportBankPayout(COMMAND, s.deps)).resolves.toEqual({ kind: "recorded", status: "FAILED" });
    expect(s.statements.recordPayoutObservation).toHaveBeenCalledWith(COMMAND, expect.objectContaining({
      expectedVersion, payoutRef: "po_SupportPayout0001", status: "FAILED", failureCode: "account_closed",
    }));
  });
});
