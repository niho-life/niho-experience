import "server-only";
import { experiencePublicationRepository } from "@/lib/experience/store-server";
import { isHostMock } from "@/lib/host/server";
import type { HostProvider } from "@/lib/host/providers";
import { loadHostConsoleData } from "./data";

/** null means the read failed: OWNER then lands on 予約, the safe fallback required by #803. */
export async function ownerHasPublishedExperience(provider: HostProvider): Promise<boolean | null> {
  if (provider.memberRole !== "OWNER") return null;
  if (isHostMock()) {
    try {
      return (await loadHostConsoleData(provider)).experiences.some((experience) => experience.status === "live");
    } catch {
      return null;
    }
  }
  const repository = experiencePublicationRepository();
  if (!repository) return null;
  try {
    return (await repository.listProducts({ providerId: provider.id, actorId: provider.actorId, calendarRoleCeiling: "OWNER" })).some((product) => product.status === "PUBLISHED");
  } catch {
    return null;
  }
}
