import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  retrieveSupportPayoutAccountStatus, submitSupportBankPayout, submitSupportPayoutTransfer, SupportBankPayoutCreationUnknownError,
  SupportPayoutCreationUnknownError,
  type SupportPayoutStripeClient,
} from "../src/index.ts";

const COMMAND = "123e4567-e89b-42d3-a456-426614174001";
const STATEMENT = "123e4567-e89b-42d3-a456-426614174002";
const PROVIDER = "provider-support-a";
const MONTH = "2026-11-01";
const ACCOUNT = "acct_HostPayout0001";
const GROUP = `niho-experience-support-payout:${PROVIDER}:${MONTH}`;
const CREATED = 1_796_947_200;
const command = (over: Record<string, unknown> = {}) => ({
  id: COMMAND, statementId: STATEMENT, providerId: PROVIDER, payoutMonth: MONTH, amountYen: 8_500,
  destinationAccountRef: ACCOUNT, transferGroup: GROUP, idempotencyKey: `experience-support-payout:${COMMAND}`,
  createdAtUtc: "2026-12-10T00:00:00.000Z", ...over,
});
const metadata = {
  source: "niho-experience", purpose: "support_payout", provider_id: PROVIDER, payout_month: MONTH,
  statement_id: STATEMENT, command_id: COMMAND,
};
const transfer = (over: Record<string, unknown> = {}) => ({
  id: "tr_SupportPayout0001", amount: 8_500, currency: "jpy", destination: ACCOUNT, transfer_group: GROUP,
  metadata, reversed: false, amount_reversed: 0, created: CREATED, livemode: false, ...over,
});
const bankTransfer = (over: Record<string, unknown> = {}) => ({
  ...transfer(), livemode: false, source_transaction: null, destination_payment: "py_SupportPayout0001", source_type: "card", ...over,
});
const bankMetadata = { ...metadata, purpose: "support_bank_payout", transfer_id: "tr_SupportPayout0001" };
const payout = (over: Record<string, unknown> = {}) => ({
  id: "po_SupportPayout0001", amount: 8_500, currency: "jpy", livemode: false, automatic: false, method: "standard",
  type: "bank_account", source_type: "card", original_payout: null, reversed_by: null, status: "pending", arrival_date: CREATED + 86_400,
  failure_code: null, metadata: bankMetadata, ...over,
});
const payoutAccount = (over: Record<string, unknown> = {}) => ({
  id: ACCOUNT, type: "express", country: "JP", default_currency: "jpy", details_submitted: true, payouts_enabled: true, charges_enabled: false,
  capabilities: { transfers: "active" }, requirements: { currently_due: [], past_due: [], pending_verification: [], disabled_reason: null },
  controller: { losses: { payments: "application" }, fees: { payer: "application_express" }, requirement_collection: "stripe", stripe_dashboard: { type: "express" } },
  settings: { payouts: { schedule: { interval: "manual" } } }, metadata: { provider_id: PROVIDER, source: "niho-experience", purpose: "payout" }, ...over,
});

function client(over: { data?: unknown[]; hasMore?: boolean; available?: number; create?: () => Promise<unknown>; account?: unknown } = {}): SupportPayoutStripeClient {
  return {
    accounts: { retrieve: async () => over.account ?? { id: ACCOUNT } },
    balance: { retrieve: async () => ({ available: [{ amount: over.available ?? 20_000, currency: "jpy" }], pending: [] }) },
    transfers: {
      list: async () => ({ data: over.data ?? [], has_more: over.hasMore ?? false }),
      create: over.create ?? (async (input: Record<string, unknown>) => transfer(input)),
    },
  } as unknown as SupportPayoutStripeClient;
}

describe("support payout Transfer wrapper", () => {
  it("lists the exact group, checks platform available JPY, then creates without source_transaction", async () => {
    const calls: string[] = [];
    let params: Record<string, unknown> | undefined;
    let options: Record<string, unknown> | undefined;
    const stripe = client();
    stripe.transfers.list = (async (input: Record<string, unknown>) => { calls.push(`list:${String(input.transfer_group)}`); return { data: [], has_more: false }; }) as never;
    stripe.balance.retrieve = (async () => { calls.push("balance"); return { available: [{ amount: 8_500, currency: "jpy" }], pending: [] }; }) as never;
    stripe.transfers.create = (async (input: Record<string, unknown>, opts: Record<string, unknown>) => {
      calls.push("create"); params = input; options = opts; return transfer(input);
    }) as never;
    assert.deepEqual(await submitSupportPayoutTransfer({ command: command(), stripe, create: true }), {
      kind: "transferred", stripeTransferRef: "tr_SupportPayout0001", transferredAtUtc: new Date(CREATED * 1_000).toISOString(),
    });
    assert.deepEqual(calls, [`list:${GROUP}`, "balance", "create"]);
    assert.equal("source_transaction" in params!, false);
    assert.deepEqual(params, { amount: 8_500, currency: "jpy", destination: ACCOUNT, transfer_group: GROUP, metadata });
    assert.deepEqual(options, { idempotencyKey: `experience-support-payout:${COMMAND}` });
  });

  it("reconciles one exact immutable record and never reads balance or creates", async () => {
    let writes = 0;
    const stripe = client({ data: [transfer()] });
    stripe.balance.retrieve = (async () => { writes += 1; return {}; }) as never;
    stripe.transfers.create = (async () => { writes += 1; return {}; }) as never;
    assert.deepEqual(await submitSupportPayoutTransfer({ command: command(), stripe, create: false }), {
      kind: "already_transferred", stripeTransferRef: "tr_SupportPayout0001", transferredAtUtc: new Date(CREATED * 1_000).toISOString(),
    });
    assert.equal(writes, 0);
  });

  it("stops on a mismatch, a reversed amount, a different record, duplicates, or an incomplete page", async () => {
    const run = (data: unknown[], hasMore = false) => submitSupportPayoutTransfer({ command: command(), stripe: client({ data, hasMore }), create: true });
    assert.deepEqual(await run([transfer({ amount: 1 })]), { kind: "review_required", issueCode: "support_payout_transfer_mismatch" });
    assert.deepEqual(await run([transfer({ created: 1_700_000_000 })]), { kind: "review_required", issueCode: "support_payout_transfer_mismatch" });
    assert.deepEqual(await run([transfer({ amount_reversed: 1, reversed: true })]), { kind: "review_required", issueCode: "support_payout_transfer_mismatch" });
    assert.deepEqual(await run([transfer({ metadata: { source: "other" } })]), { kind: "review_required", issueCode: "support_payout_transfer_mismatch" });
    assert.deepEqual(await run([transfer({ transfer_group: "different" })]), { kind: "review_required", issueCode: "support_payout_transfer_list_mismatch" });
    assert.deepEqual(await run([transfer(), transfer({ id: "tr_SupportPayout0002" })]), { kind: "review_required", issueCode: "support_payout_duplicate_transfers" });
    assert.deepEqual(await run([transfer()], true), { kind: "review_required", issueCode: "support_payout_transfer_history_truncated" });
  });

  it("treats a definitive create-time balance shortage as unsent", async () => {
    for (const code of ["balance_insufficient", "insufficient_funds"]) {
      const stripe = client({ create: async () => {
        throw { type: "StripeInvalidRequestError", code, statusCode: 400 };
      } });
      assert.deepEqual(await submitSupportPayoutTransfer({ command: command(), stripe, create: true }), {
        kind: "not_created", reason: "available_balance_short",
      });
    }
  });

  it("does not attempt create when the platform's available JPY is short", async () => {
    let creates = 0;
    const stripe = client({ available: 8_499 });
    stripe.transfers.create = (async () => { creates += 1; return {}; }) as never;
    assert.deepEqual(await submitSupportPayoutTransfer({ command: command(), stripe, create: true }), { kind: "not_created", reason: "available_balance_short" });
    assert.equal(creates, 0);
  });

  it("keeps a definitive refusal separate from an unknown create result", async () => {
    const refuse = client({ create: async () => { throw Object.assign(new Error("refused"), { type: "StripeInvalidRequestError", code: "transfers_not_allowed" }); } });
    assert.deepEqual(await submitSupportPayoutTransfer({ command: command(), stripe: refuse, create: true }), {
      kind: "refused", issueCode: "support_payout_transfer_transfers_not_allowed",
    });
    const timeout = client({ create: async () => { throw Object.assign(new Error("timeout"), { type: "StripeConnectionError" }); } });
    await assert.rejects(submitSupportPayoutTransfer({ command: command(), stripe: timeout, create: true }), SupportPayoutCreationUnknownError);
  });

  it("refuses live or malformed keys before constructing a network client", async () => {
    await assert.rejects(submitSupportPayoutTransfer({ command: command(), platformStripeKey: "sk_live_never", create: false }), /test-mode/);
    await assert.rejects(retrieveSupportPayoutAccountStatus({ accountId: ACCOUNT, providerId: PROVIDER, platformStripeKey: "rk_live_never" }), /test-mode/);
    await assert.rejects(submitSupportPayoutTransfer({ command: command(), platformStripeKey: "sk_test_never", stripeMode: "live", create: false }), /live-mode/);
  });

  it("accepts live evidence only with an explicit live mode", async () => {
    const stripe = client({ data: [transfer({ livemode: true })] });
    assert.deepEqual(await submitSupportPayoutTransfer({ command: command(), stripe, stripeMode: "live", create: false }), {
      kind: "already_transferred", stripeTransferRef: "tr_SupportPayout0001", transferredAtUtc: new Date(CREATED * 1_000).toISOString(),
    });
    assert.deepEqual(await submitSupportPayoutTransfer({ command: command(), stripe, create: false }), {
      kind: "review_required", issueCode: "support_payout_transfer_mismatch",
    });
  });
});

function bankClient(over: {
  payouts?: unknown[];
  transfer?: Record<string, unknown>;
  balance?: () => Promise<unknown>;
  source?: () => Promise<unknown>;
  create?: () => Promise<unknown>;
  account?: Record<string, unknown>;
} = {}): SupportPayoutStripeClient {
  return {
    accounts: { retrieve: async () => payoutAccount(over.account) },
    transfers: { retrieve: async () => bankTransfer(over.transfer) },
    balance: { retrieve: over.balance ?? (async () => ({ available: [{ amount: 8_500, currency: "jpy" }], pending: [] })) },
    balanceTransactions: { list: over.source ?? (async () => ({ has_more: false, data: [{
      id: "txn_SupportPayout0001", type: "payment", amount: 8_500, net: 8_500, currency: "jpy", source: "py_SupportPayout0001", status: "available",
    }] })) },
    payouts: {
      list: async () => ({ has_more: false, data: over.payouts ?? [] }),
      retrieve: async (id: string) => {
        const found = over.payouts?.find((item) => typeof item === "object" && item !== null && (item as { id?: unknown }).id === id);
        return found ?? payout({ id });
      },
      create: over.create ?? (async () => payout()),
    },
  } as unknown as SupportPayoutStripeClient;
}

describe("support bank Payout wrapper", () => {
  it("matches live Transfer and Payout evidence only after explicit live opt-in", async () => {
    const stripe = bankClient({ transfer: { livemode: true }, payouts: [payout({ livemode: true })] });
    assert.deepEqual(await submitSupportBankPayout({
      command: command(), stripeTransferRef: "tr_SupportPayout0001", stripe, stripeMode: "live", create: false, now: new Date("2026-12-10T00:10:00.000Z"),
    }), { kind: "observed", observation: {
      payoutRef: "po_SupportPayout0001", status: "PENDING", expectedArrivalAtUtc: new Date((CREATED + 86_400) * 1_000).toISOString(),
      failureCode: null, observedAtUtc: "2026-12-10T00:10:00.000Z",
    }, adopted: true });
  });

  it("uses the requested capabilities of a Stripe-hosted transfers-only account", async () => {
    const account = { charges_enabled: true };
    const stripe = bankClient({ account });
    const eligibility = await retrieveSupportPayoutAccountStatus({
      accountId: ACCOUNT, providerId: PROVIDER, stripe, requireManualBankPayout: true,
    });
    assert.equal(eligibility.kind, "read");
    assert.equal(eligibility.payoutReady, true);
    const input = { command: command(), stripeTransferRef: "tr_SupportPayout0001", create: false } as const;
    assert.deepEqual(await submitSupportBankPayout({ ...input, stripe }), { kind: "ready" });

    for (const paymentCapability of ["card_payments", "jcb_payments"]) {
      const acceptsPayments = bankClient({
        account: { ...account, capabilities: { transfers: "active", [paymentCapability]: "active" } },
      });
      assert.deepEqual(await submitSupportBankPayout({ ...input, stripe: acceptsPayments }), {
        kind: "review_required", issueCode: "support_bank_payout_account_incompatible",
      });
    }
  });

  it("retries the safe balance read while the Transfer credit is pending and never creates", async () => {
    let reads = 0;
    let creates = 0;
    const stripe = bankClient({
      balance: async () => { reads += 1; return { available: [], pending: [{ amount: 8_500, currency: "jpy" }] }; },
      source: async () => ({ has_more: false, data: [{
        id: "txn_SupportPayout0001", type: "payment", amount: 8_500, net: 8_500, currency: "jpy", source: "py_SupportPayout0001", status: "pending",
      }] }),
      create: async () => { creates += 1; return payout(); },
    });
    assert.deepEqual(await submitSupportBankPayout({ command: command(), stripeTransferRef: "tr_SupportPayout0001", stripe, create: true }), {
      kind: "waiting", reason: "balance_pending",
    });
    assert.equal(reads, 2);
    assert.equal(creates, 0);
  });

  it("rejects duplicate, mismatched, and reversed identities using retrieve", async () => {
    const duplicate = bankClient({ payouts: [payout(), payout({ id: "po_SupportPayout0002" })] });
    assert.deepEqual(await submitSupportBankPayout({ command: command(), stripeTransferRef: "tr_SupportPayout0001", stripe: duplicate, create: false }), {
      kind: "review_required", issueCode: "support_bank_payout_duplicate",
    });
    const reversed = bankClient({ transfer: { reversed: true, amount_reversed: 8_500 } });
    assert.deepEqual(await submitSupportBankPayout({ command: command(), stripeTransferRef: "tr_SupportPayout0001", stripe: reversed, create: false }), {
      kind: "review_required", issueCode: "support_bank_payout_transfer_mismatch",
    });
    const mismatch = bankClient({ payouts: [payout()] });
    mismatch.payouts.retrieve = (async () => payout({ reversed_by: "po_SupportPayoutReverse" })) as never;
    assert.deepEqual(await submitSupportBankPayout({ command: command(), stripeTransferRef: "tr_SupportPayout0001", stripe: mismatch, create: false }), {
      kind: "review_required", issueCode: "support_bank_payout_mismatch",
    });
  });

  it("uses the command idempotency key and never translates an uncertain create into a retryable answer", async () => {
    let options: Record<string, unknown> | undefined;
    const stripe = bankClient({ create: async () => { throw Object.assign(new Error("timeout"), { type: "StripeConnectionError" }); } });
    stripe.payouts.create = (async (_params: unknown, request: Record<string, unknown>) => { options = request; throw Object.assign(new Error("timeout"), { type: "StripeConnectionError" }); }) as never;
    await assert.rejects(
      submitSupportBankPayout({ command: command(), stripeTransferRef: "tr_SupportPayout0001", stripe, create: true }),
      SupportBankPayoutCreationUnknownError,
    );
    assert.equal(options?.idempotencyKey, `experience-support-bank-payout:${COMMAND}`);
  });
});
