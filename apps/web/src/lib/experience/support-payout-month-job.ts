import { randomUUID } from "node:crypto";
import { previousClosedPayoutMonth, StoreConflictError, type SupportPayoutStatements } from "@niho-experience/experience-store";
import { supportPayoutSchedule } from "./support-payout-calendar";

const JOB_ACTOR = { nihoUserId: "scheduler:experience-support-payouts" };
const PAGE_SIZE = 20;

interface MonthlyPayoutJobDependencies {
  readonly statements: Pick<SupportPayoutStatements, "listProvidersForMonth" | "calculate" | "createSendCommand" | "listEarlierSendIds">;
  readonly payoutAccountEligible: (providerId: string) => Promise<boolean>;
  readonly transfer: (commandId: string) => Promise<{ readonly kind: string }>;
  readonly payout: (commandId: string, options: { readonly create: boolean }) => Promise<{ readonly kind: string }>;
}

export async function runSupportPayoutMonth(deps: MonthlyPayoutJobDependencies, now: Date = new Date()) {
  const month = previousClosedPayoutMonth(now);
  const schedule = supportPayoutSchedule(month);
  if (!schedule) return { kind: "calendar_required" as const };
  const today = new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const counts = { inspected: 0, attention: 0, waiting: 0, transferred: 0, payoutsSubmitted: 0, olderReconciled: 0, pastDue: 0, errors: 0 };
  let cursor: string | null = null;
  do {
    const page = await deps.statements.listProvidersForMonth(month, { cursor, limit: PAGE_SIZE, now });
    for (const provider of page.items) {
      counts.inspected += 1;
      try {
        const statement = provider.statement?.status === "COMMANDED"
          ? provider.statement
          : await deps.statements.calculate(provider.providerId, month, now);
        if (statement.status === "NOTHING_TO_PAY") continue;
        if (statement.status === "NEEDS_ATTENTION") {
          counts.attention += 1;
          continue;
        }
        if (today < schedule.transferFrom) {
          counts.waiting += 1;
          continue;
        }
        if (statement.status === "READY" && !await deps.payoutAccountEligible(provider.providerId)) {
          counts.attention += 1;
          continue;
        }
        const { command } = await deps.statements.createSendCommand(JOB_ACTOR, provider.providerId, month, {
          commandId: randomUUID(), expectedVersion: statement.version,
        }, now);
        const transfer = await deps.transfer(command.id);
        if (transfer.kind !== "transferred" && transfer.kind !== "complete") {
          if (transfer.kind === "waiting" || transfer.kind === "busy") counts.waiting += 1;
          else counts.attention += 1;
          continue;
        }
        if (transfer.kind === "transferred") counts.transferred += 1;
        const payout = await deps.payout(command.id, { create: today >= schedule.payoutFrom });
        if (payout.kind === "submitted") counts.payoutsSubmitted += 1;
        if (payout.kind === "waiting") counts.waiting += 1;
        if (!["confirmed", "observed", "submitted", "waiting", "busy"].includes(payout.kind)) counts.attention += 1;
        if (today > schedule.bankTargetOn && payout.kind !== "confirmed") counts.pastDue += 1;
      } catch (error) {
        if (error instanceof StoreConflictError) counts.attention += 1;
        else counts.errors += 1;
      }
    }
    cursor = page.nextCursor;
  } while (cursor);
  let after: string | null = null;
  for (;;) {
    const ids = await deps.statements.listEarlierSendIds(month, after, now);
    for (const id of ids) {
      try {
        // Every earlier command has already reached its target date. The bank runner can start a Payout only from a confirmed
        // Transfer with no Payout claim; an existing or uncertain Payout always takes its read-only reconciliation path.
        const payout = await deps.payout(id, { create: true });
        if (payout.kind === "submitted") counts.payoutsSubmitted += 1;
        if (payout.kind === "observed" || payout.kind === "confirmed") counts.olderReconciled += 1;
        if (payout.kind === "waiting" || payout.kind === "in_flight" || payout.kind === "busy") counts.waiting += 1;
        if (payout.kind !== "confirmed") counts.pastDue += 1;
        if (payout.kind === "review" || payout.kind === "review_required") counts.attention += 1;
      } catch (error) {
        if (error instanceof StoreConflictError) counts.attention += 1;
        else counts.errors += 1;
      }
    }
    if (ids.length < PAGE_SIZE) break;
    after = ids.at(-1)!;
  }
  return { kind: "ran" as const, month, ...counts };
}
