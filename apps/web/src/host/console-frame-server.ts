import "server-only";
import { cache } from "react";
import type { ProductOperatorAssignment } from "@niho-experience/experience-store";
import { calendarConsoleChoices, choiceKindOf } from "@/lib/experience/calendar-actor";
import { productOperatorRepository } from "@/lib/experience/store-server";
import { chosenHost } from "@/lib/host/chosen-provider-server";
import { selectProvider, type HostConsoleChoice } from "@/lib/host/providers";
import { isHostMock, loadHostProviders, type ProvidersLoad } from "@/lib/host/server";

export interface ConsoleChoices {
  readonly load: Extract<ProvidersLoad, { status: "ok" }>;
  readonly assignments: readonly ProductOperatorAssignment[];
  /** False when the product assignments could not be read (the frame then shows only this person's own hosts). */
  readonly assignmentsAvailable: boolean;
  readonly choices: readonly HostConsoleChoice[];
}

/** The hosts the console's frame offers (its own hosts, then the hosts whose products this person runs). Shared within a request. */
export const consoleChoices = cache(async (): Promise<ConsoleChoices | null> => {
  const load = await loadHostProviders();
  if (load.status !== "ok") return null;
  let assignments: readonly ProductOperatorAssignment[] = [];
  let assignmentsAvailable = true;
  if (!isHostMock()) {
    const repository = productOperatorRepository();
    if (!repository) assignmentsAvailable = false;
    else {
      try { assignments = await repository.listAssignments(load.actorId); }
      catch { assignmentsAvailable = false; }
    }
  }
  return { load, assignments, assignmentsAvailable, choices: calendarConsoleChoices(load.providers, assignments) };
});

/**
 * The host the console's frame (header, dock, menus) shows (#964): the one this browser chose when this person may open it, else
 * the first. The layout draws the frame with it, and each page says it again as it is drawn (withShownHost), so a page reached by a
 * client navigation after another tab chose another host has the frame of its own host. Shared within a request.
 */
export const consoleShownHostId = cache(async (): Promise<string | null> => {
  const console = await consoleChoices();
  if (!console) return null;
  const host = await chosenHost(choiceKindOf(console.choices));
  return selectProvider(console.choices, host.id).provider?.id ?? null;
});
