import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { hostPageContext } from "@/host/data";
import { hostInitialPath } from "@/host/landing";
import { ownerHasPublishedExperience } from "@/host/landing-server";
import { resolveCalendarContext } from "@/lib/experience/calendar-actor";
import { withProvider } from "@/lib/host/routes";

export const metadata: Metadata = { title: "ホスト" };
type SearchParams = Record<string, string | string[] | undefined>;

/** Compatibility entrance for sign-in, invitations, PWA launch, pushes and old bookmarks. */
export default async function HostHomeRedirect({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const context = await hostPageContext(query);
  if (!context) return null;
  const calendar = await resolveCalendarContext({ providerId: query.providerId });
  if (calendar?.choice?.kind === "OPERATOR") redirect(withProvider(hostInitialPath({ kind: "OPERATOR" }), calendar.choice.id));
  const { provider, linkProviderId } = context;
  if (!provider) redirect(withProvider(hostInitialPath({ kind: "NONE" }), linkProviderId));
  const published = provider.memberRole === "OWNER" ? await ownerHasPublishedExperience(provider) : null;
  redirect(withProvider(hostInitialPath({ kind: "MEMBER", role: provider.memberRole, hasPublishedExperience: published }), linkProviderId));
}
