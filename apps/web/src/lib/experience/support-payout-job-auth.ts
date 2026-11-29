import "server-only";
import type { GoogleServiceIdentitySettings } from "@/lib/google-service-identity";
import {
  nihoSupportModeForOrigin,
  nihoSupportStripeKeyMatches,
  SUPPORT_PAYOUT_JOB_PATH,
  type NihoSupportStripeMode,
} from "@/lib/niho-support-runtime";

export { SUPPORT_PAYOUT_JOB_PATH } from "@/lib/niho-support-runtime";

export function supportPayoutJobIdentity(input: {
  readonly enabled: boolean;
  readonly siteUrl: string;
  readonly platformStripeKey: string | undefined;
  readonly stripeMode: NihoSupportStripeMode | null;
  readonly audience: string | undefined;
  readonly serviceAccountEmail: string | undefined;
}): GoogleServiceIdentitySettings | null {
  if (!input.enabled || !input.stripeMode) return null;
  const expectedMode = nihoSupportModeForOrigin(input.siteUrl);
  if (expectedMode !== input.stripeMode || !nihoSupportStripeKeyMatches(expectedMode, input.platformStripeKey ?? "")) return null;
  const audience = input.siteUrl + SUPPORT_PAYOUT_JOB_PATH;
  if (input.audience !== audience) return null;
  const serviceAccountEmail = input.serviceAccountEmail ?? "";
  if (!/^[a-z0-9][a-z0-9-]+@[a-z0-9][a-z0-9-]+\.iam\.gserviceaccount\.com$/.test(serviceAccountEmail)) return null;
  return { audience, serviceAccountEmail };
}
