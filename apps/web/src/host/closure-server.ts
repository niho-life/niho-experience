import "server-only";
import { GoogleCalendarError, revokeGoogleToken } from "@niho-experience/google-calendar";
import type { ProviderClosureBlocker } from "@niho-experience/experience-store";
import { googleRuntimeConfig } from "@/lib/experience/google-connection";
import { openGoogleRefreshToken } from "@/lib/experience/google-token-crypto";
import { providerClosureRepository } from "@/lib/experience/store-server";
import { logExperienceReadFailure } from "@/lib/experience/store-error-logging";
import { isHostMock } from "@/lib/host/server";
import type { HostClosureView } from "./closure";

/** The mock preview's kitchen host: things still open, so the screen shows the list and its links; the other hosts have none left. Synthetic. */
const PREVIEW_BLOCKERS: readonly ProviderClosureBlocker[] = [
  { kind: "UPCOMING_BOOKINGS", count: 2 },
  { kind: "PAYOUTS", count: 1 },
  { kind: "QUEUED", count: 1 },
];

/**
 * What stands in the way of closing `providerId`, for its OWNER (#942). Read on the server only (it reads money states). Null while the
 * Experience host accounts are off (a NIHO-login session has no `hst_` to check). A failed read is "error": the screen says it could not
 * check, which reads as "not yet", never as "nothing left".
 */
export async function loadClosureView(providerId: string, hostAccountId: string | null): Promise<HostClosureView | null> {
  if (isHostMock()) return { status: "live", blockers: providerId === "sample-provider-kitchen" ? PREVIEW_BLOCKERS : [] };
  const repository = providerClosureRepository();
  if (!repository || !hostAccountId) return null;
  try {
    const check = await repository.closureBlockers({ providerId, hostAccountId });
    return { status: "live", blockers: check.blockers };
  } catch (error) {
    logExperienceReadFailure("host_closure_check", error);
    return { status: "error" };
  }
}

/**
 * After a close committed (#942): ends at Google the grant whose rows the close deleted. Best effort: a failure is logged by its kind only
 * (never the token or the host) and changes nothing, since the host is closed and Experience no longer holds the token.
 */
export async function revokeClosedHostGoogle(providerId: string, sealed: string | null): Promise<void> {
  if (sealed === null) return;
  const runtime = googleRuntimeConfig();
  try {
    if (!runtime) throw new Error("Google is not configured");
    await revokeGoogleToken(runtime.google, openGoogleRefreshToken(runtime.key, providerId, sealed));
  } catch (error) {
    const reason = error instanceof GoogleCalendarError ? error.reason : "UNAVAILABLE";
    const status = error instanceof GoogleCalendarError && error.status !== undefined ? { status: error.status } : {};
    console.error(JSON.stringify({ event: "host_closure_google_revoke_failed", reason, ...status }));
  }
}
