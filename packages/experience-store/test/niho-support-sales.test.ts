import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { platformSaleClosed } from "../src/guest-bookings.ts";
import { bookingThreadHandler } from "../src/guest-questions.ts";
import { validateNihoSupportSeller } from "../src/niho-support-sales.ts";
import { agentPlanSql, isNihoPlatformApprovalSale, nihoSupportPlanSql, nihoSupportSnapshotSql, salesKindOf } from "../src/sales-kind.ts";
import { StoreValidationError } from "../src/errors.ts";
import { buildSnapshots } from "../src/validation.ts";

/*
 * #507: the new NIHOサポート 15% (plan NIHO_SUPPORT_15) is none of the old plans. No database: the pure decisions only. Synthetic values.
 */

const SELLER = { legalName: "Synthetic NIHO Seller KK", disclosureUrl: "https://travel-stg.example.test/legal", sellerRef: "niho-support-seller-synthetic", platformAccountId: "acct_PlatformSynthetic1" };
const NIHO_SUPPORT = { chargeMode: "PLATFORM", salesPlan: "NIHO_SUPPORT_15", sellerParty: "NIHO", feeBasisPoints: 1500 } as const;

describe("sales kind of the NIHO support plan", () => {
  it("is its own kind, and every old combination keeps its kind", () => {
    assert.equal(salesKindOf(NIHO_SUPPORT), "NIHO_SUPPORT_15");
    assert.equal(salesKindOf({ chargeMode: "PLATFORM", salesPlan: "MANAGED_20", sellerParty: "NIHO", feeBasisPoints: 2000 }), "MANAGED_20");
    assert.equal(salesKindOf({ chargeMode: "PLATFORM", salesPlan: "MANAGED_20", feeBasisPoints: 2000 }), "MANAGED_20", "a booking from before sellerParty");
    assert.equal(salesKindOf({ chargeMode: "PLATFORM", salesPlan: "SUPPORTED_15", sellerParty: "PROVIDER", feeBasisPoints: 1500 }), "AGENT_15");
    assert.equal(salesKindOf({ chargeMode: "CONNECT_DIRECT", salesPlan: "SUPPORTED_15", feeBasisPoints: 1500 }), "DIRECT");
    assert.equal(salesKindOf({ chargeMode: "CONNECT_DIRECT", salesPlan: "INDEPENDENT_10", feeBasisPoints: 1000 }), "DIRECT");
    assert.equal(salesKindOf({}), "DIRECT");
  });

  it("is never read from a snapshot that lacks the seller, the rate or the plan, or that mixes the old plans' values (fail closed)", () => {
    assert.equal(salesKindOf({ ...NIHO_SUPPORT, sellerParty: undefined }), null, "no sellerParty");
    assert.equal(salesKindOf({ ...NIHO_SUPPORT, sellerParty: "PROVIDER" }), null, "the host as the seller is 代理受領's shape, not this plan's");
    assert.equal(salesKindOf({ ...NIHO_SUPPORT, feeBasisPoints: undefined }), null);
    assert.equal(salesKindOf({ ...NIHO_SUPPORT, feeBasisPoints: 2000 }), null);
    assert.equal(salesKindOf({ ...NIHO_SUPPORT, feeBasisPoints: 1000 }), null);
    // The old plans are not read as the new one either.
    assert.equal(salesKindOf({ chargeMode: "PLATFORM", salesPlan: "SUPPORTED_15", sellerParty: "NIHO", feeBasisPoints: 1500 }), null, "SUPPORTED_15 sold by NIHO is nothing that exists");
    assert.equal(salesKindOf({ chargeMode: "PLATFORM", salesPlan: "MANAGED_20", sellerParty: "NIHO", feeBasisPoints: 1500 }), null);
    assert.equal(salesKindOf({ chargeMode: "PLATFORM", feeBasisPoints: 1500, sellerParty: "NIHO" }), null, "no plan");
    assert.equal(salesKindOf(null), null);
  });

  it("shares approval only between NIHO's two platform sale kinds", () => {
    assert.equal(isNihoPlatformApprovalSale({ ...NIHO_SUPPORT, acceptanceMode: "APPROVAL" }), true);
    assert.equal(isNihoPlatformApprovalSale({ chargeMode: "PLATFORM", salesPlan: "MANAGED_20", sellerParty: "NIHO", feeBasisPoints: 2000, acceptanceMode: "APPROVAL" }), true);
    for (const value of [
      { ...NIHO_SUPPORT, acceptanceMode: "INSTANT" as const },
      { ...NIHO_SUPPORT, sellerParty: "PROVIDER" as const, acceptanceMode: "APPROVAL" as const },
      { chargeMode: "PLATFORM" as const, salesPlan: "SUPPORTED_15" as const, sellerParty: "PROVIDER" as const, feeBasisPoints: 1500, acceptanceMode: "APPROVAL" as const },
    ]) assert.equal(isNihoPlatformApprovalSale(value), false);
  });

  it("has SQL twins that name the same combination and no other", () => {
    const plan = nihoSupportPlanSql("plan");
    for (const part of ["plan.charge_mode='PLATFORM'", "plan.plan='NIHO_SUPPORT_15'", "plan.seller_party='NIHO'", "plan.fee_basis_points=1500"]) assert.match(plan, new RegExp(part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.doesNotMatch(plan, /SUPPORTED_15|MANAGED_20/);
    assert.doesNotMatch(agentPlanSql("plan"), /NIHO_SUPPORT_15/, "代理受領's SQL does not match the new plan");
    const snapshot = nihoSupportSnapshotSql("b.seller_snapshot");
    for (const part of ["'chargeMode'='PLATFORM'", "'salesPlan'='NIHO_SUPPORT_15'", "'sellerParty'='NIHO'", "'feeBasisPoints'='1500'"]) assert.ok(snapshot.includes(part), part);
  });
});

describe("who answers a booking's messages (migration 0102)", () => {
  it("is the office only for a booking whose own snapshot is NIHO support, whatever the product's plan is now", () => {
    assert.equal(bookingThreadHandler({ ...NIHO_SUPPORT, displayName: "x" }), "OFFICE");
    for (const snapshot of [
      { chargeMode: "PLATFORM", salesPlan: "MANAGED_20", sellerParty: "NIHO", feeBasisPoints: 2000 },
      { chargeMode: "PLATFORM", salesPlan: "SUPPORTED_15", sellerParty: "PROVIDER", feeBasisPoints: 1500 },
      { chargeMode: "CONNECT_DIRECT", salesPlan: "INDEPENDENT_10", feeBasisPoints: 1000 },
      { chargeMode: "CONNECT_DIRECT", salesPlan: "SUPPORTED_15", feeBasisPoints: 1500 },
      {}, null, undefined, "x", [],
      { ...NIHO_SUPPORT, sellerParty: "PROVIDER" }, { ...NIHO_SUPPORT, feeBasisPoints: 2000 }, { chargeMode: "PLATFORM", salesPlan: "NIHO_SUPPORT_15" },
    ]) assert.equal(bookingThreadHandler(snapshot), "HOST", JSON.stringify(snapshot));
  });
});

describe("the gate and the plans it replaces", () => {
  const managed = { chargeMode: "PLATFORM", salesPlan: "MANAGED_20", sellerParty: "NIHO", feeBasisPoints: 2000 } as const;
  const agent = { chargeMode: "PLATFORM", salesPlan: "SUPPORTED_15", sellerParty: "PROVIDER", feeBasisPoints: 1500 } as const;
  const direct15 = { chargeMode: "CONNECT_DIRECT", salesPlan: "SUPPORTED_15", feeBasisPoints: 1500 } as const;
  const independent = { chargeMode: "CONNECT_DIRECT", salesPlan: "INDEPENDENT_10", feeBasisPoints: 1000 } as const;

  it("opens the new plan only on an explicit true, whatever the other flags say", () => {
    assert.equal(platformSaleClosed(NIHO_SUPPORT, {}), true);
    assert.equal(platformSaleClosed(NIHO_SUPPORT, { nihoSupportSalesEnabled: false, managedSalesEnabled: true, agentSalesEnabled: true }), true);
    assert.equal(platformSaleClosed(NIHO_SUPPORT, { nihoSupportSalesEnabled: true }), false);
  });

  it("with the gate off, nothing about the old plans changes", () => {
    assert.equal(platformSaleClosed(managed, {}), false, "the 20% sale is closed only by an explicit false");
    assert.equal(platformSaleClosed(managed, { managedSalesEnabled: false }), true);
    assert.equal(platformSaleClosed(agent, {}), true);
    assert.equal(platformSaleClosed(agent, { agentSalesEnabled: true }), false);
    assert.equal(platformSaleClosed(direct15, {}, 1500), false);
    assert.equal(platformSaleClosed(independent, {}, 1000), false);
  });

  it("with the gate on, the 20% sale, 代理受領 and any Direct 15% take no new booking, and the independent 10% does", () => {
    const on = { nihoSupportSalesEnabled: true, managedSalesEnabled: true, agentSalesEnabled: true } as const;
    assert.equal(platformSaleClosed(managed, on), true);
    assert.equal(platformSaleClosed(agent, on), true);
    assert.equal(platformSaleClosed(direct15, on, 1500), true);
    // An old Direct sale with no plan revision has the rate only in its sale settings.
    assert.equal(platformSaleClosed({}, on, 1500), true);
    assert.equal(platformSaleClosed({}, on, 1000), false, "an old Direct 10% is not touched");
    assert.equal(platformSaleClosed(independent, on, 1000), false);
  });
});

describe("the seller of the plan comes from configuration and is checked", () => {
  it("accepts a complete seller", () => assert.deepEqual(validateNihoSupportSeller(SELLER), SELLER));

  it("refuses an empty or malformed name, page, reference or platform account, and a host's agent reference", () => {
    const refused = (over: Record<string, unknown>) => assert.throws(() => validateNihoSupportSeller({ ...SELLER, ...over } as never), StoreValidationError, JSON.stringify(over));
    refused({ legalName: "" });
    refused({ legalName: " padded " });
    refused({ legalName: "x".repeat(301) });
    refused({ legalName: "line\nbreak" });
    refused({ disclosureUrl: "http://insecure.example.test/legal" });
    refused({ disclosureUrl: "" });
    refused({ sellerRef: "" });
    refused({ sellerRef: `agt_${"a".repeat(32)}` });
    refused({ platformAccountId: "acct_x" });
    refused({ platformAccountId: "" });
  });
});

describe("a booking on the NIHO support plan", () => {
  const occurrence = { id: "occ-1", ruleId: "rule-1", timeZone: "Asia/Tokyo", localDate: "2026-12-20", localStartTime: "10:00", startUtc: "2026-12-20T01:00:00.000Z", endUtc: "2026-12-20T02:30:00.000Z", capacity: 6 } as never;
  const product = (over: Record<string, unknown> = {}) => ({
    providerId: "provider-niho-support", currency: "JPY", unitAmount: 10_000, cancellationTermsRef: "terms-1",
    sellerNihoAccountRef: SELLER.sellerRef, stripeConnectAccountRef: SELLER.platformAccountId, sellerDisplayName: SELLER.legalName,
    chargeMode: "PLATFORM" as const, salesPlan: "NIHO_SUPPORT_15" as const, salesPlanRevision: 1, feeBasisPoints: 1500 as const,
    sellerDisclosureUrl: SELLER.disclosureUrl, salesAgreementVersion: "niho-support-synthetic-v1", acceptanceMode: "INSTANT" as const, sellerParty: "NIHO" as const, ...over,
  });
  const guest = (over: Record<string, unknown> = {}) => ({
    breakdown: { adultCount: 1, childCount: 0, childUnitAmount: null },
    cancellationPolicy: "FREE_UNTIL_24H",
    bookingTerms: { minimumParticipants: 1, minimumChargeableParticipants: 1, minimumAttendance: null, maxPartySize: 6, cancellationPolicy: "FREE_UNTIL_24H", cancellationWindowMinutesBeforeStart: 1440, cancellationRefundBasisPoints: 10_000, bookingQuestions: [], bookingQuestionsFingerprint: "f", conditionsVersion: null },
    platformFee: { supportEnabled: true, basisPoints: 1500, supportConsentVersion: "niho-support-synthetic-v1", supportAgreementRevision: 1, salesPlan: "NIHO_SUPPORT_15", ...over },
  }) as never;

  it("fixes the seller, the rate and the plan in both snapshots, and reads as its own kind", () => {
    const { sellerSnapshot, pricingSnapshot } = buildSnapshots(occurrence, 1, "2026-11-29T00:00:00.000Z", product(), guest());
    assert.deepEqual([sellerSnapshot.chargeMode, sellerSnapshot.salesPlan, sellerSnapshot.sellerParty, sellerSnapshot.feeBasisPoints, sellerSnapshot.displayName, sellerSnapshot.nihoAccountRef, sellerSnapshot.stripeConnectAccountRef, sellerSnapshot.acceptanceMode],
      ["PLATFORM", "NIHO_SUPPORT_15", "NIHO", 1500, SELLER.legalName, SELLER.sellerRef, SELLER.platformAccountId, "INSTANT"]);
    assert.equal(salesKindOf(sellerSnapshot), "NIHO_SUPPORT_15");
    assert.equal(sellerSnapshot.payoutDelayDays, undefined, "no 代理受領 values");
    assert.equal(sellerSnapshot.receivingAgentName, undefined);
    // NIHO's 15% of the confirmed sale is a revenue share, 1,500 yen of 10,000: not a Stripe application fee (a PLATFORM charge has none).
    assert.deepEqual([pricingSnapshot.platformFee?.salesPlan, pricingSnapshot.platformFee?.basisPoints, pricingSnapshot.platformFee?.amount], ["NIHO_SUPPORT_15", 1500, 1500]);
  });

  it("refuses a fee snapshot that is not 15% with support on", () => {
    assert.throws(() => buildSnapshots(occurrence, 1, "2026-11-29T00:00:00.000Z", product(), guest({ basisPoints: 1000 })), StoreValidationError);
    assert.throws(() => buildSnapshots(occurrence, 1, "2026-11-29T00:00:00.000Z", product(), guest({ basisPoints: 2000 })), StoreValidationError);
    assert.throws(() => buildSnapshots(occurrence, 1, "2026-11-29T00:00:00.000Z", product(), guest({ supportEnabled: false })), StoreValidationError);
  });
});
