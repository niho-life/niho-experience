import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { supportPayoutJobIdentity } from "./support-payout-job-auth";

const settings = {
  enabled: true,
  siteUrl: "https://travel-stg.niho.life",
  platformStripeKey: "rk_test_synthetic",
  stripeMode: "test" as const,
  audience: "https://travel-stg.niho.life/internal/experience-support-payouts/v1/run",
  serviceAccountEmail: "experience-jobs-stg@niho-app-stg.iam.gserviceaccount.com",
};

describe("support payout job identity", () => {
  it("sets the canonical audience for the staging payout job", () => {
    expect(supportPayoutJobIdentity(settings)).toEqual({
      audience: "https://travel-stg.niho.life/internal/experience-support-payouts/v1/run",
      serviceAccountEmail: settings.serviceAccountEmail,
    });
  });
  it("requires the job switch, matching canonical origin/mode/key, configured audience and service account", () => {
    expect(supportPayoutJobIdentity({ ...settings, enabled: false })).toBeNull();
    expect(supportPayoutJobIdentity({ ...settings, siteUrl: "https://travel.niho.life" })).toBeNull();
    expect(supportPayoutJobIdentity({ ...settings, platformStripeKey: "sk_live_synthetic" })).toBeNull();
    expect(supportPayoutJobIdentity({ ...settings, audience: "https://travel-stg.niho.life/wrong" })).toBeNull();
    expect(supportPayoutJobIdentity({ ...settings, serviceAccountEmail: "operator@niho.life" })).toBeNull();
  });

  it("uses the production canonical origin, live mode and the same fixed path", () => {
    const production = {
      ...settings,
      siteUrl: "https://travel.niho.life",
      platformStripeKey: "rk_live_synthetic",
      stripeMode: "live" as const,
      audience: "https://travel.niho.life/internal/experience-support-payouts/v1/run",
      serviceAccountEmail: "experience-jobs@niho-app-prd.iam.gserviceaccount.com",
    };
    expect(supportPayoutJobIdentity(production)).toEqual({
      audience: production.audience,
      serviceAccountEmail: production.serviceAccountEmail,
    });
    expect(supportPayoutJobIdentity({ ...production, platformStripeKey: "sk_test_synthetic" })).toBeNull();
    expect(supportPayoutJobIdentity({ ...production, stripeMode: "test" })).toBeNull();
  });
});
