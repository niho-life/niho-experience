import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  retrieveSupportPayoutAccountStatus, submitSupportPayoutTransfer, SupportPayoutCreationUnknownError,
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
  metadata, reversed: false, amount_reversed: 0, created: CREATED, ...over,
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
  });
});
