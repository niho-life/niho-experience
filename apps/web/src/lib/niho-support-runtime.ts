import { NIHO_SUPPORT_TERMS_VERSION } from "./sales-terms";

export type NihoSupportStripeMode = "test" | "live";

export const NIHO_SUPPORT_STAGING_ORIGIN = "https://travel-stg.niho.life";
export const NIHO_SUPPORT_PRODUCTION_ORIGIN = "https://travel.niho.life";
export const NIHO_SUPPORT_PRODUCTION_SELLER_NAME = "パナソニックホールディングス株式会社";
export const NIHO_SUPPORT_PRODUCTION_SELLER_PAGE_URL = `${NIHO_SUPPORT_PRODUCTION_ORIGIN}/seller/niho-support`;
export const NIHO_SUPPORT_PRODUCTION_AGREEMENT_VERSION = NIHO_SUPPORT_TERMS_VERSION;
export const SUPPORT_PAYOUT_JOB_PATH = "/internal/experience-support-payouts/v1/run";

const STRIPE_KEY: Record<NihoSupportStripeMode, RegExp> = {
  test: /^(?:sk|rk)_test_[A-Za-z0-9_]+$/,
  live: /^(?:sk|rk)_live_[A-Za-z0-9_]+$/,
};

export function nihoSupportModeForOrigin(origin: string): NihoSupportStripeMode | null {
  if (origin === NIHO_SUPPORT_STAGING_ORIGIN) return "test";
  if (origin === NIHO_SUPPORT_PRODUCTION_ORIGIN) return "live";
  return null;
}

export function nihoSupportStripeKeyMatches(mode: NihoSupportStripeMode, key: string | undefined): boolean {
  return STRIPE_KEY[mode].test(key ?? "");
}

export function supportPayoutJobAudience(origin: string): string {
  return origin + SUPPORT_PAYOUT_JOB_PATH;
}
