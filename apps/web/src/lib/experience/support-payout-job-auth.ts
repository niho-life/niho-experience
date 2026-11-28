import "server-only";
import type { GoogleServiceIdentitySettings } from "@/lib/google-service-identity";

export const SUPPORT_PAYOUT_JOB_PATH = "/internal/experience-support-payouts/v1/run";
const STAGE_ORIGIN = "https://travel-stg.niho.life";

export function supportPayoutJobIdentity(input: {
  readonly enabled: boolean;
  readonly siteUrl: string;
  readonly platformStripeKey: string | undefined;
  readonly serviceAccountEmail: string | undefined;
}): GoogleServiceIdentitySettings | null {
  if (!input.enabled || input.siteUrl !== STAGE_ORIGIN) return null;
  if (!/^(?:sk|rk)_test_[A-Za-z0-9_]+$/.test(input.platformStripeKey ?? "")) return null;
  const serviceAccountEmail = input.serviceAccountEmail ?? "";
  if (!/^[a-z0-9][a-z0-9-]+@[a-z0-9][a-z0-9-]+\.iam\.gserviceaccount\.com$/.test(serviceAccountEmail)) return null;
  return { audience: STAGE_ORIGIN + SUPPORT_PAYOUT_JOB_PATH, serviceAccountEmail };
}
