import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { productOperatorRepository } from "@/lib/experience/store-server";
import { HOST_PROVIDER_COOKIE } from "./chosen-provider";
import { nihoIdOrNull } from "./providers";

/** The host this browser last chose (#964, chosen-provider.ts), as the cookie says: a well-formed id only. Whether it may be opened is the caller's. */
export const readChosenProviderId = cache(async (): Promise<string | null> => nihoIdOrNull((await cookies()).get(HOST_PROVIDER_COOKIE)?.value));

/**
 * The chosen host when this person may open it in the console: one of their hosts (`providers`), or a host whose products they
 * run (a product operator's assignment). Anything else (a host they left, another account's choice on this browser) is ignored,
 * and the page opens the default host as if nothing were chosen. The cookie is a preference, never the permission.
 */
export async function chosenConsoleProviderId(load: { readonly providers: readonly { readonly id: string }[]; readonly actorId?: string | null }): Promise<string | null> {
  const chosen = await readChosenProviderId();
  if (!chosen) return null;
  if (load.providers.some((provider) => provider.id === chosen)) return chosen;
  const repository = load.actorId ? productOperatorRepository() : null;
  if (!repository || !load.actorId) return null;
  try { return (await repository.listAssignments(load.actorId)).some((assignment) => assignment.providerId === chosen) ? chosen : null; }
  catch { return null; }
}
