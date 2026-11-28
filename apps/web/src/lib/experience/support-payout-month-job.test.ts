import { describe, expect, it, vi } from "vitest";
import type { SupportPayoutStatements } from "@niho-experience/experience-store";
import { runSupportPayoutMonth } from "./support-payout-month-job";

function setup() {
  const month = "2026-07-01";
  const statements = {
    listProvidersForMonth: vi.fn(async (_month: string, { cursor }: { cursor: string | null }) => cursor
      ? { nextCursor: null, items: [{ providerId: "host-b", statement: { status: "COMMANDED" as const, version: 2 } }] }
      : { nextCursor: "host-a", items: [{ providerId: "host-a", statement: null }] }),
    listEarlierSendIds: vi.fn(async () => [] as string[]),
    calculate: vi.fn(async () => ({ status: "READY" as const, version: 1 })),
    createSendCommand: vi.fn(async (_actor: unknown, providerId: string) => ({ command: { id: "command-" + providerId } })),
  };
  const transfer = vi.fn(async (id: string) => ({ kind: id === "command-host-a" ? "transferred" : "complete" }));
  const payout = vi.fn(async (_id: string, { create }: { create: boolean }) => ({ kind: create ? "submitted" : "waiting" }));
  const payoutAccountEligible = vi.fn(async () => true);
  return {
    run: (time: string) => runSupportPayoutMonth({
      statements: statements as unknown as SupportPayoutStatements, transfer, payout, payoutAccountEligible,
    }, new Date(time)),
    month, statements, transfer, payout, payoutAccountEligible,
  };
}

describe("monthly support payout job", () => {
  it("processes both hosts in the JST month and separates the Transfer and payout start dates", async () => {
    const s = setup();
    const result = await s.run("2026-08-05T15:00:00.000Z");
    expect(result).toMatchObject({ kind: "ran", month: s.month, inspected: 2, transferred: 1, payoutsSubmitted: 0 });
    expect(s.statements.listProvidersForMonth).toHaveBeenLastCalledWith(s.month, expect.objectContaining({ cursor: "host-a" }));
    expect(s.statements.calculate).toHaveBeenCalledTimes(1);
    expect(s.payout).toHaveBeenCalledWith("command-host-a", { create: false });
    await expect(s.run("2026-08-06T15:00:00.000Z")).resolves.toMatchObject({ inspected: 2, payoutsSubmitted: 2 });
    expect(s.payout).toHaveBeenLastCalledWith("command-host-b", { create: true });
  });

  it("continues earlier bank payouts without making a new Stripe Transfer", async () => {
    const s = setup();
    s.statements.listEarlierSendIds.mockResolvedValueOnce(["earlier-command"]);
    await expect(s.run("2026-08-06T15:00:00.000Z")).resolves.toMatchObject({ payoutsSubmitted: 3, pastDue: 1 });
    expect(s.payout).toHaveBeenLastCalledWith("earlier-command", { create: true });
    expect(s.transfer).not.toHaveBeenCalledWith("earlier-command");
  });

  it("holds a new statement if the receiving account is ineligible and still handles the other host", async () => {
    const s = setup();
    s.payoutAccountEligible.mockResolvedValueOnce(false);
    await expect(s.run("2026-08-06T15:00:00.000Z")).resolves.toMatchObject({ inspected: 2, attention: 1, payoutsSubmitted: 1 });
    expect(s.statements.createSendCommand).toHaveBeenCalledTimes(1);
    expect(s.transfer).toHaveBeenCalledWith("command-host-b");
  });
});
