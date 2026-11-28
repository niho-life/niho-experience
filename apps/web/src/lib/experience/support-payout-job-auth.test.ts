import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { supportPayoutJobIdentity } from "./support-payout-job-auth";

const settings = {
  enabled: true,
  siteUrl: "https://travel-stg.niho.life",
  platformStripeKey: "rk_test_synthetic",
  serviceAccountEmail: "experience-jobs-stg@niho-app-stg.iam.gserviceaccount.com",
};

describe("support payout job identity", () => {
  it("sets a distinct audience for the staging payout job", () => {
    expect(supportPayoutJobIdentity(settings)).toEqual({
      audience: "https://travel-stg.niho.life/internal/experience-support-payouts/v1/run",
      serviceAccountEmail: settings.serviceAccountEmail,
    });
  });
  it("requires the job switch, exact staging origin, test key and service account", () => {
    expect(supportPayoutJobIdentity({ ...settings, enabled: false })).toBeNull();
    expect(supportPayoutJobIdentity({ ...settings, siteUrl: "https://travel.niho.life" })).toBeNull();
    expect(supportPayoutJobIdentity({ ...settings, platformStripeKey: "sk_live_synthetic" })).toBeNull();
    expect(supportPayoutJobIdentity({ ...settings, serviceAccountEmail: "operator@niho.life" })).toBeNull();
  });
});
