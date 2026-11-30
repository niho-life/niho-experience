import { describe, expect, it } from "vitest";
import { beginSellerCommand, pendingSellerCommandAfter, sellerCommandOutcome } from "./seller-disclosure-command";

const disclosure = {
  version: 1,
  method: "NATIVE",
  sellerKind: "PERSON",
  sellerDisplayName: "Synthetic Legal Seller",
  representativeName: null,
  publicAddress: "Synthetic public address",
  publicPhone: "046-000-0000",
  publicEmail: "public@example.test",
  externalUrl: null,
  consentVersion: "seller-public-disclosure-v1",
  consentedAtUtc: "2026-11-05T00:00:00.000Z",
  withdrawnAtUtc: null,
};
const input = {
  method: "NATIVE" as const, sellerKind: "PERSON" as const, sellerDisplayName: disclosure.sellerDisplayName,
  representativeName: null, publicAddress: disclosure.publicAddress, publicPhone: disclosure.publicPhone,
  publicEmail: disclosure.publicEmail, consentVersion: disclosure.consentVersion, accepted: true as const,
};

describe("seller disclosure client command", () => {
  it("reuses the exact command id and wire payload after an unknown result", () => {
    const first = beginSellerCommand(null, { expectedVersion: null, disclosure: input }, () => "11111111-1111-4111-8111-111111111111");
    const retry = beginSellerCommand(first.command, { expectedVersion: null, disclosure: { ...input, publicAddress: "Changed address" } }, () => "22222222-2222-4222-8222-222222222222");
    expect(first.created).toBe(true);
    expect(retry.created).toBe(false);
    expect(retry.command).toBe(first.command);
    expect(retry.command.serializedBody).toBe(first.command.serializedBody);
    expect(retry.command.serializedBody).toContain("11111111-1111-4111-8111-111111111111");
    expect(retry.command.serializedBody).not.toContain("Changed address");
  });

  it("requires a NATIVE row to confirm a save", () => {
    const old = { ...disclosure, method: "EXTERNAL", representativeName: null, publicAddress: null, publicPhone: null, publicEmail: null, externalUrl: "https://seller.example.test/legal" };
    expect(sellerCommandOutcome(200, { disclosure: old })).toEqual({ kind: "UNKNOWN" });
  });

  it("keeps malformed HTTP 200 results unresolved", () => {
    const pending = beginSellerCommand(null, { expectedVersion: null, disclosure: input }, () => "11111111-1111-4111-8111-111111111111").command;
    const incomplete = sellerCommandOutcome(200, {});
    expect(incomplete).toEqual({ kind: "UNKNOWN" });
    expect(pendingSellerCommandAfter(pending, incomplete)).toBe(pending);
    expect(sellerCommandOutcome(200, { disclosure: { ...disclosure, method: "UNKNOWN" } })).toEqual({ kind: "UNKNOWN" });
    expect(sellerCommandOutcome(200, { disclosure })).toEqual({ kind: "CONFIRMED", disclosure });
  });
});
