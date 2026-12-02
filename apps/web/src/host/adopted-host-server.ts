import "server-only";
import { cache } from "react";

/**
 * The host a console page actually opened (#964), as the helpers it opens it with report it, last one wins: `hostPageContext` (the
 * member host it shows) and then, on the screens a product operator has, `resolveCalendarContext` (the operator's host it switches to).
 * The frame (header, dock, menus) is drawn with it (withShownHost), so it never names another host than the screen below it: a member
 * screen reached with an operator's host chosen shows the member host, and its frame says so. One record per request.
 */
const adopted = cache((): { id: string | null | undefined } => ({ id: undefined }));

export function adoptHost(providerId: string | null): void {
  adopted().id = providerId;
}

/** The host the page opened; undefined when it opened none through those helpers (the frame then shows the chosen host). */
export function adoptedHost(): string | null | undefined {
  return adopted().id;
}
