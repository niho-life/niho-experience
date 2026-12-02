import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { hostPageContext } from "@/host/data";
import { hostInitialPath } from "@/host/landing";
import { ownerHasPublishedExperience } from "@/host/landing-server";
import { resolveCalendarContext } from "@/lib/experience/calendar-actor";

export const metadata: Metadata = { title: "ホスト" };
type SearchParams = Record<string, string | string[] | undefined>;

/** Compatibility entrance for sign-in, invitations, PWA launch, pushes and old bookmarks. */
export default async function HostHomeRedirect({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const context = await hostPageContext(query);
  if (!context) return null;
  const calendar = await resolveCalendarContext({ providerId: query.providerId });
  // The host stays chosen (#964): the first screen opens for it without naming it.
  if (calendar?.choice?.kind === "OPERATOR") redirect(hostInitialPath({ kind: "OPERATOR" }));
  const { provider } = context;
  if (!provider) redirect(hostInitialPath({ kind: "NONE" }));
  const published = provider.memberRole === "OWNER" ? await ownerHasPublishedExperience(provider) : null;
  redirect(hostInitialPath({ kind: "MEMBER", role: provider.memberRole, hasPublishedExperience: published }));
}
