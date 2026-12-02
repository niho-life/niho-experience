import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { HOST_PROVIDER_ASKED_COOKIE, HOST_PROVIDER_ASKED_MALFORMED, HOST_PROVIDER_COOKIE, HOST_PROVIDER_COOKIES, HOST_PROVIDER_PREVIOUS_COOKIE, hostProviderCookieOptions } from "./chosen-provider";
import { nihoIdOrNull } from "./providers";

/** What this browser keeps about the chosen host (#964, chosen-provider.ts): well-formed ids only. Whether they may be opened is the caller's. */
export const readChosenCookies = cache(async (): Promise<{ readonly chosen: string | null; readonly previous: string | null; readonly asked: string | null }> => {
  const jar = await cookies();
  const asked = jar.get(HOST_PROVIDER_ASKED_COOKIE)?.value;
  return {
    chosen: nihoIdOrNull(jar.get(HOST_PROVIDER_COOKIE)?.value),
    previous: nihoIdOrNull(jar.get(HOST_PROVIDER_PREVIOUS_COOKIE)?.value),
    asked: asked === HOST_PROVIDER_ASKED_MALFORMED ? asked : nihoIdOrNull(asked),
  };
});

/** How this person may open a host in the console: one of their hosts, a host whose products they run, or not at all. */
export type ChosenHostKind = "MEMBER" | "OPERATOR" | null;

export interface ChosenHost {
  /** The host to open: the chosen one, else the one chosen before it, when this person may open it. Null: none, the first host opens. */
  readonly id: string | null;
  readonly kind: ChosenHostKind;
  /** A link just named a host this person cannot open (or a value that is not a host): the page says so, and shows `id` (or the first host). */
  readonly askedMissing: boolean;
  /** The chosen value names a host this person cannot open (a host they left, another account's choice on this browser): it was ignored. */
  readonly ignored: boolean;
}

/**
 * The host the console opens for this browser's choice. The cookie is a preference, never the permission: `kindOf` says whether this
 * person may open a host (it looks at their memberships, and at their product assignments only when needed).
 */
export async function chosenHost(kindOf: (id: string) => ChosenHostKind | Promise<ChosenHostKind>): Promise<ChosenHost> {
  const { chosen, previous, asked } = await readChosenCookies();
  const chosenKind = chosen ? await kindOf(chosen) : null;
  const previousKind = chosenKind === null && previous && previous !== chosen ? await kindOf(previous) : null;
  const id = chosenKind ? chosen : previousKind ? previous : null;
  return {
    id,
    kind: chosenKind ?? previousKind,
    askedMissing: asked === HOST_PROVIDER_ASKED_MALFORMED || (asked !== null && asked === chosen && chosenKind === null),
    ignored: chosen !== null && chosenKind === null,
  };
}

/**
 * The host to write back as the chosen one after a page opened `providerId` (#964), or null when the cookies already say it. A link
 * leaves only its ask (the chosen value, unchecked, and its mark); the page that opens a host then has it written back, checked, as the
 * chosen one and as the one before it. Nothing is written while nothing was ever chosen (the first host opens).
 */
export async function choiceToWriteBack(providerId: string | null): Promise<string | null> {
  if (!providerId) return null;
  const { chosen, previous, asked } = await readChosenCookies();
  if (asked === null && chosen === null) return null;
  return asked !== null || chosen !== providerId || previous !== providerId ? providerId : null;
}

/**
 * Empties the chosen host (a logout: nothing is chosen for whoever uses this browser next). Appended as headers, as clearSessionCookie
 * does: `response.cookies.set` would write its own list over the Set-Cookie headers appended before it.
 */
export function clearChosenHostCookies(response: NextResponse): void {
  const serialized = new NextResponse();
  for (const name of HOST_PROVIDER_COOKIES) serialized.cookies.set(name, "", hostProviderCookieOptions(0));
  for (const header of serialized.headers.getSetCookie()) response.headers.append("set-cookie", header);
}
