import { describe, expect, it } from "vitest";
import { platformAccountAcceptsCheckout } from "./platform-checkout-readiness";

const ACCOUNT = "acct_PlatformSample1";
const seller = {
  stripeConnectAccountRef: ACCOUNT,
  chargeMode: "PLATFORM" as const,
  salesPlan: "NIHO_SUPPORT_15" as const,
  sellerParty: "NIHO" as const,
  feeBasisPoints: 1500,
};
const account = { id: ACCOUNT, chargesEnabled: false, detailsSubmitted: true, country: "JP", defaultCurrency: "JPY" };

function accepts(over: Record<string, unknown> = {}): boolean {
  return platformAccountAcceptsCheckout({
    account, seller, nihoSupportSalesEnabled: true, nihoSupportPlatformAccountId: ACCOUNT,
    platformStripeKey: "sk_test_synthetic", ...over,
  });
}

describe("platformAccountAcceptsCheckout", () => {
  it("accepts charges-enabled verified platform accounts for existing plans", () => {
    expect(accepts({
      account: { ...account, chargesEnabled: true }, nihoSupportSalesEnabled: false,
      seller: { ...seller, salesPlan: "MANAGED_20", feeBasisPoints: 2000 }, platformStripeKey: "sk_live_synthetic",
    })).toBe(true);
  });

  it("admits the charges-disabled sandbox only for the exact staged NIHO support plan and account", () => {
    expect(accepts()).toBe(true);
    for (const override of [
      { nihoSupportSalesEnabled: false },
      { platformStripeKey: "sk_live_synthetic" },
      { nihoSupportPlatformAccountId: "acct_OtherPlatform1" },
      { account: { ...account, id: "acct_OtherPlatform1" } },
      { seller: { ...seller, stripeConnectAccountRef: "acct_OtherPlatform1" } },
      { seller: { ...seller, salesPlan: "MANAGED_20", feeBasisPoints: 2000 } },
      { seller: { ...seller, salesPlan: "SUPPORTED_15", sellerParty: "PROVIDER" } },
      { seller: { ...seller, chargeMode: "CONNECT_DIRECT" } },
    ]) expect(accepts(override)).toBe(false);
  });

  it("never bypasses submitted JP/JPY identity checks", () => {
    for (const changed of [
      { detailsSubmitted: false }, { country: "US" }, { defaultCurrency: "USD" },
    ]) expect(accepts({ account: { ...account, ...changed } })).toBe(false);
  });
});
