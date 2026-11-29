import { salesKindOf } from "@niho-experience/experience-store";
import type { PlatformAccountSummary } from "@niho-experience/experience-payments";

type PlatformSeller = {
  /** Sales-plan revisions call this field `stripeAccountRef`; booking snapshots use the longer name. */
  readonly stripeAccountRef?: string | null;
  readonly stripeConnectAccountRef?: string | null;
  readonly chargeMode?: "PLATFORM" | "CONNECT_DIRECT" | null;
  /** Sales-plan revisions call this field `plan`; booking snapshots call it `salesPlan`. */
  readonly plan?: "MANAGED_20" | "SUPPORTED_15" | "INDEPENDENT_10" | "NIHO_SUPPORT_15" | null;
  readonly salesPlan?: "MANAGED_20" | "SUPPORTED_15" | "INDEPENDENT_10" | "NIHO_SUPPORT_15" | null;
  readonly sellerParty?: "NIHO" | "PROVIDER" | null;
  readonly feeBasisPoints?: number | null;
};

type PlatformCheckoutReadinessInput = {
  readonly account: PlatformAccountSummary;
  readonly seller: PlatformSeller;
  readonly nihoSupportSalesEnabled: boolean;
  readonly nihoSupportPlatformAccountId: string;
  readonly platformStripeKey: string;
};

/**
 * The single readiness rule used before opening NIHO-platform bookings and before issuing Checkout.
 *
 * Stripe sandbox can complete a payment for the configured platform even when `charges_enabled` reflects
 * live-mode readiness. That exception belongs only to NIHO_SUPPORT_15 with a Stripe test key. Legacy platform
 * plans, Direct charges, a different account, a live key, or incomplete JP/JPY details keep the ordinary
 * `charges_enabled` requirement.
 */
export function platformAccountAcceptsCheckout(input: PlatformCheckoutReadinessInput): boolean {
  const { account, seller } = input;
  if (!account.detailsSubmitted || account.country !== "JP" || account.defaultCurrency !== "JPY") return false;
  if (account.chargesEnabled) return true;
  return input.nihoSupportSalesEnabled
    && /^(?:sk|rk)_test_[a-zA-Z0-9_]+$/.test(input.platformStripeKey)
    && input.nihoSupportPlatformAccountId.length > 0
    && account.id === input.nihoSupportPlatformAccountId
    && (seller.stripeConnectAccountRef ?? seller.stripeAccountRef) === input.nihoSupportPlatformAccountId
    && salesKindOf({ ...seller, salesPlan: seller.salesPlan ?? seller.plan }) === "NIHO_SUPPORT_15";
}
