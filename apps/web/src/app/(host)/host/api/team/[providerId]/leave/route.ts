import { StoreConflictError } from "@niho-experience/experience-store";
import { nativeTeamFailure, nativeTeamMutationAllowed, openNativeTeam } from "@/lib/host/team-server";
import { noStoreJson } from "@/lib/host/server";

type Context = { params: Promise<{ providerId: string }> };

/**
 * The signed-in member leaves this host (#942). No body: who leaves is the session, never a field. A second press answers
 * `ALREADY_LEFT`. An OWNER cannot leave (409 `owner`): the screen offers closing instead.
 */
export async function POST(request: Request, context: Context) {
  if (!nativeTeamMutationAllowed(request)) return noStoreJson({ error: "forbidden" }, 403);
  if (new URL(request.url).search) return noStoreJson({ error: "invalid_request" }, 400);
  const { providerId } = await context.params;
  const opened = await openNativeTeam(providerId);
  if ("response" in opened) return opened.response;
  try {
    return noStoreJson(await opened.repository.leave({ providerId: opened.providerId, hostAccountId: opened.hostAccountId }));
  } catch (error) {
    if (error instanceof StoreConflictError) return noStoreJson({ error: "owner" }, 409);
    return nativeTeamFailure(error);
  }
}
