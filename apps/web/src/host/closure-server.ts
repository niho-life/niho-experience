import "server-only";
import type { ProviderClosureBlocker } from "@niho-experience/experience-store";
import { providerClosureRepository } from "@/lib/experience/store-server";
import { logExperienceReadFailure } from "@/lib/experience/store-error-logging";
import { isHostMock } from "@/lib/host/server";
import type { HostClosureView } from "./closure";

/** The mock preview's host: two things still open, so the screen shows the list and its links. Synthetic. */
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
  if (isHostMock()) return { status: "live", blockers: PREVIEW_BLOCKERS };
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
