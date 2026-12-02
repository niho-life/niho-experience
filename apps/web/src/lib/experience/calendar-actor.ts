import "server-only";
import type { HostActor, ProductOperatorAssignment } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { nihoIdOrNull, selectProvider, toProviderChoice, type HostConsoleChoice, type HostProvider, type HostProviderRole } from "@/lib/host/providers";
import { HOST_BOOKINGS_PATH, HOST_CALENDAR_PATH, HOST_SETTINGS_PATH } from "@/lib/host/routes";
import { cache } from "react";
import { chosenHost, type ChosenHostKind } from "@/lib/host/chosen-provider-server";
import { adoptHost } from "@/host/adopted-host-server";
import { loadHostProviders, noStoreJson, readHostSession } from "@/lib/host/server";
import { accessTokenUsable } from "@/lib/host/session";
import { productOperatorRepository } from "./store-server";

export type CalendarActorResult =
  | { actor: HostActor; access: { kind: "MEMBER"; nihoRole: HostProviderRole | null } | { kind: "OPERATOR"; assignments: readonly ProductOperatorAssignment[] } }
  | { response: Response };

/** Fresh NIHO identity is mandatory; Experience grants only add product calendar scope. */
export async function calendarActor(providerId: unknown): Promise<CalendarActorResult> {
  const id = nihoIdOrNull(providerId);
  if (!id) return { response: noStoreJson({ error: "invalid_provider" }, 400) };
  const session = await readHostSession();
  if (!session) return { response: noStoreJson({ error: "unauthenticated" }, 401) };
  if (!accessTokenUsable(session, Date.now())) return { response: noStoreJson({ error: "session_refresh_required" }, 401) };
  const providers = await loadHostProviders();
  if (providers.status === "rejected" || providers.status === "refresh" || providers.status === "signed-out") return { response: noStoreJson({ error: "unauthenticated" }, 401) };
  if (providers.status !== "ok") return { response: noStoreJson({ error: "identity_unavailable" }, 503) };
  const provider = providers.providers.find((entry) => entry.id === id);
  if (provider && (provider.memberRole === "OWNER" || provider.memberRole === "EDITOR" || provider.memberRole === "COHOST")) {
    const currentIdentity = providers.actorId;
    if (!currentIdentity || provider.actorId !== currentIdentity) return { response: noStoreJson({ error: "identity_unavailable" }, 503) };
    return {
      actor: { providerId: id, actorId: currentIdentity, calendarRoleCeiling: provider.memberRole === "OWNER" ? "OWNER" : "EDITOR" },
      access: { kind: "MEMBER", nihoRole: provider.memberRole },
    };
  }
  const identity = providers.actorId;
  if (!identity) return { response: noStoreJson({ error: "identity_unavailable" }, 503) };
  const repository = productOperatorRepository();
  const assignments = repository ? (await repository.listAssignments(identity)).filter((entry) => entry.providerId === id) : [];
  if (assignments.length) return { actor: { providerId: id, actorId: identity, calendarScope: "OPERATOR" }, access: { kind: "OPERATOR", assignments } };
  return { response: noStoreJson({ error: repository ? "forbidden" : "calendar_not_configured" }, repository ? 403 : 503) };
}

export interface CalendarPageContext {
  readonly choices: readonly HostConsoleChoice[];
  readonly choice: HostConsoleChoice | null;
  readonly providerNotFound: boolean;
}

/** How this person may open a console choice, for the host this browser chose (#964, chosenHost). */
export function choiceKindOf(choices: readonly HostConsoleChoice[]): (id: string) => ChosenHostKind {
  return (id) => {
    const choice = choices.find((entry) => entry.id === id);
    return choice ? (choice.kind === "OPERATOR" ? "OPERATOR" : "MEMBER") : null;
  };
}

const calendarContext = cache(async (named: string | null, useChosen: boolean): Promise<CalendarPageContext | null> => {
  const session = await readHostSession();
  if (!session || !accessTokenUsable(session, Date.now())) return null;
  const load = await loadHostProviders();
  if (load.status !== "ok") return null;
  const identity = load.actorId;
  const repository = productOperatorRepository();
  const assignments = identity && repository ? await repository.listAssignments(identity) : [];
  const choices = calendarConsoleChoices(load.providers, assignments);
  if (named !== null) {
    const requested = nihoIdOrNull(named);
    const selected = selectProvider(choices, requested);
    return { choices, choice: selected.provider, providerNotFound: !requested || selected.requestedMissing };
  }
  // A page: the host this browser chose (#964) when it is one of these choices, else the first, as every other console screen.
  // (A product's entry, `?experience=`, does not guess a host: the screen that links here names its own.)
  const host = useChosen ? await chosenHost(choiceKindOf(choices)) : null;
  return { choices, choice: selectProvider(choices, host?.id ?? null).provider, providerNotFound: host?.askedMissing ?? false };
});

/**
 * The console choice a page opens: the one the request names (`providerId`), else, on a page, the one this browser chose (#964). A host
 * API passes `{ chosen: false }` and names its host. Shared within a request (the page and the frame ask the same).
 */
export async function resolveCalendarContext(query: Record<string, string | string[] | undefined>, options: { readonly chosen?: boolean } = {}): Promise<CalendarPageContext | null> {
  const context = await calendarContext(typeof query.providerId === "string" ? query.providerId : null, options.chosen !== false);
  // The page opens this choice (an operator's host on the screens they have): the frame follows it (withShownHost).
  if (context && options.chosen !== false) adoptHost(context.choice?.id ?? null);
  return context;
}

/** The page selector and HostShell must use the same product authority projection. */
export function calendarConsoleChoices(providers: readonly HostProvider[], assignments: readonly ProductOperatorAssignment[]): readonly HostConsoleChoice[] {
  const assignedIds = new Set(assignments.map((item) => item.providerId));
  const members = providers.filter((provider) => provider.memberRole === "OWNER" || provider.memberRole === "EDITOR" || !assignedIds.has(provider.id)).map(toProviderChoice);
  const memberIds = new Set(members.map((choice) => choice.id));
  // カレンダー, 予約 for the OTA bookings of their products while they are shown (#194 PR B), and 設定 for the operator's own
  // email address while this site emails hosts (#194).
  const screens = [HOST_CALENDAR_PATH, ...(config.otaGuestDetailsEnabled ? [HOST_BOOKINGS_PATH] : []), ...(config.hostMailEnabled ? [HOST_SETTINGS_PATH] : [])];
  const operators: HostConsoleChoice[] = [...new Map(assignments.filter((item) => !memberIds.has(item.providerId)).map((item) => [item.providerId, {
    kind: "OPERATOR" as const, id: item.providerId, displayName: item.sellerDisplayName, memberRole: null, screens,
  }])).values()];
  return [...members, ...operators];
}
