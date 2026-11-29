import "server-only";
import { retrieveSupportPayoutAccountStatus } from "@niho-experience/experience-payments";
import { config } from "@/lib/config";
import { verifyGoogleServiceIdentity } from "@/lib/google-service-identity";
import { connectAccounts, supportPayoutStatements } from "./store-server";
import { supportPayoutJobIdentity } from "./support-payout-job-auth";
import { runSupportPayoutMonth } from "./support-payout-month-job";
import { runSupportBankPayout, runSupportPayoutTransfer, type SupportPayoutDeps } from "./support-payouts";

function internalJson(body: unknown, status = 200): Response {
  return Response.json(body, {
    status, headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow" },
  });
}

export async function supportPayoutJobResponse(request: Pick<Request, "headers">): Promise<Response> {
  const key = process.env.EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY;
  const stripeMode = config.nihoSupportStripeMode;
  const settings = supportPayoutJobIdentity({
    enabled: config.nihoSupportPayoutJobEnabled,
    siteUrl: new URL(config.siteUrl).origin,
    platformStripeKey: key,
    stripeMode,
    audience: config.nihoSupportPayoutJobAudience,
    serviceAccountEmail: config.nihoSupportPayoutJobServiceAccountEmail,
  });
  if (!settings || !key || !stripeMode) return internalJson({ error: "not_found" }, 404);
  const identity = await verifyGoogleServiceIdentity(request, settings);
  if (!identity.ok) return identity.kind === "outage"
    ? internalJson({ error: "identity_verification_unavailable" }, 503)
    : internalJson({ error: "invalid_identity" }, 401);
  const statements = supportPayoutStatements();
  const accounts = connectAccounts();
  if (!statements || !accounts) return internalJson({ error: "unavailable" }, 503);
  const deps: SupportPayoutDeps = {
    statements, connectAccounts: accounts, nihoSupportSalesEnabled: true, siteOrigin: config.siteUrl, platformStripeKey: key,
    stripeMode,
  };
  try {
    const result = await runSupportPayoutMonth({
      statements,
      async payoutAccountEligible(providerId) {
        const current = await accounts.currentPayout(providerId);
        const accountId = current?.account.stripeAccountRef;
        if (!accountId) return false;
        const eligibility = await retrieveSupportPayoutAccountStatus({
          accountId, providerId, platformStripeKey: key, stripeMode, requireManualBankPayout: true,
        });
        return eligibility.kind === "read" && eligibility.payoutReady;
      },
      transfer: (commandId) => runSupportPayoutTransfer(commandId, deps),
      async payout(commandId, options) {
        const before = await statements.readSend(commandId);
        if (!options.create && before.transfer.payoutStatus === null
          && before.transfer.status !== "SUBMITTING" && before.transfer.status !== "RESULT_UNKNOWN") return { kind: "waiting" };
        const outcome = await runSupportBankPayout(commandId, deps, options);
        if (outcome.kind !== "recorded") return outcome;
        if (outcome.status === "FAILED" || outcome.status === "CANCELED") return { kind: "review" };
        if (before.transfer.payoutArrivedAtUtc !== null && outcome.status === "PAID") return { kind: "confirmed" };
        return { kind: before.transfer.payoutStatus === null ? "submitted" : "observed" };
      },
    });
    return internalJson(result, result.kind === "calendar_required" || result.errors > 0 ? 503 : 200);
  } catch {
    return internalJson({ error: "payout_job_unavailable" }, 503);
  }
}
