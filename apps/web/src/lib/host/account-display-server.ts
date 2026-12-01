import "server-only";
import { cache } from "react";
import { StoreAccessDeniedError, StoreNotFoundError } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { memberProfileRepository } from "@/lib/experience/store-server";
import { loadHostProviders } from "./server";
import { ownProfileDisplay, resolveAccountDisplay, sessionHasNameAndPhoto, type HostAccountDisplay, type OwnProfileDisplay } from "./account-display";
import type { HostSession } from "./session";

/** At most this many of the person's hosts are read for their own profile, so a long list of hosts cannot slow every screen. */
const PROFILE_READ_LIMIT = 3;

type SessionDisplayFields = Pick<HostSession, "displayName" | "iconUrl">;
type ProviderRef = { readonly id: string; readonly actorId: string };

/**
 * The name and photo of the signed-in person for this request (#859), from the session first and, only when it lacks either, from
 * the person's own profile at their hosts in the order of the list (the same on every screen, whichever host is open). A read that
 * fails leaves the session's value: a screen always opens, with the neutral 「NIHO アカウント」 at worst.
 */
export async function resolveHostAccountDisplay(session: SessionDisplayFields, providers: readonly ProviderRef[]): Promise<HostAccountDisplay> {
  if (sessionHasNameAndPhoto(session)) return resolveAccountDisplay(session);
  const profiles = await readOwnProfiles(providers);
  return resolveAccountDisplay(session, profiles);
}

async function readOwnProfiles(providers: readonly ProviderRef[]): Promise<OwnProfileDisplay[]> {
  if (!config.experienceHostPublicationApiEnabled || providers.length === 0) return [];
  const repository = memberProfileRepository();
  if (!repository) return [];
  const read = providers.slice(0, PROFILE_READ_LIMIT).map(async (provider): Promise<OwnProfileDisplay> => {
    try {
      // The person's own profile at this host (`actorId` is their own id there): never another member's.
      const state = await repository.get({ providerId: provider.id, memberId: provider.actorId });
      return ownProfileDisplay(provider.id, state.draft);
    } catch (error) {
      // Not a member there, no profile yet, or the store is busy: this host adds nothing. The class only is logged, never a value.
      if (!(error instanceof StoreAccessDeniedError) && !(error instanceof StoreNotFoundError)) {
        console.error(`[host-account-display] own profile not read: ${error instanceof Error ? error.name : "unknown error"}`);
      }
      return { name: null, photoUrl: null };
    }
  });
  return Promise.all(read);
}

/**
 * The console's one read per request: the layout's header and the page share it (the session and the provider list are the
 * request's cached ones). A person with no host, or whose providers could not be listed, has only the session's own values.
 */
export const hostAccountDisplay = cache(async (session: SessionDisplayFields): Promise<HostAccountDisplay> => {
  if (sessionHasNameAndPhoto(session)) return resolveAccountDisplay(session);
  let providers: readonly ProviderRef[] = [];
  try {
    const load = await loadHostProviders();
    if (load.status === "ok") providers = load.providers;
  } catch { /* the session's own values */ }
  return resolveHostAccountDisplay(session, providers);
});
