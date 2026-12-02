import type { Metadata } from "next";
import type { ReactNode } from "react";
import { HostProfileWorkspace } from "@/components/host/HostProfileWorkspace";
import { HostProviderRequiredNotice } from "@/components/host/HostProviderRequired";
import { HostSettingsBackLink } from "@/components/host/HostSettingsBackLink";
import { HostSettingsFrame } from "@/components/host/HostSettingsFrame";
import { HostPageBody, PageHead } from "@/components/host/ui";
import { hostPageContext } from "@/host/data";
import { config } from "@/lib/config";
import { providerHostBioRepository } from "@/lib/experience/store-server";
import { withShownHost } from "@/host/shown-host";

export const metadata: Metadata = { title: "プロフィール" };

async function HostProfilePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await hostPageContext(await searchParams);
  if (!context) return null;
  const { provider, providerNotFound } = context;
  const live = config.experienceHostPublicationApiEnabled && config.apiMode === "http";

  const titled = (body: ReactNode) => <>
    <PageHead title="プロフィール" />
    {body}
  </>;

  async function profile() {
    if (!provider || providerNotFound) return titled(<HostProviderRequiredNotice />);
    const isMember = provider.memberRole === "OWNER" || provider.memberRole === "COHOST";
    if (!isMember && provider.memberRole !== "EDITOR") return titled(<p className="text-muted">プロフィールを表示できません。</p>);
    const overview = live
      ? await providerHostBioRepository()?.getConsoleOverview({ providerId: provider.id, actorId: provider.actorId }).catch(() => null)
      : null;
    if (live && !overview) return titled(<p role="alert">プロフィールを読み込めませんでした。再読み込みしてください。</p>);

    const kind = overview?.kind ?? (provider.kind === "INDIVIDUAL" ? "PERSON" : provider.kind === "BUSINESS" || provider.kind === "SPOT" ? "BUSINESS" : null);
    return <HostProfileWorkspace key={`${provider.id}:${provider.memberRole}`} providerId={provider.id}
      name={overview?.displayName ?? provider.displayName} nameEn={overview?.displayNameEn ?? null} kind={kind} reviewStatus={provider.reviewStatus ?? undefined}
      initialBio={{ bioJa: overview?.state.bioJa ?? (config.apiMode === "mock" ? provider.bio ?? "" : ""), bioEn: overview?.state.englishConfirmed ? overview.state.bioEn ?? "" : "" }}
      editable={provider.memberRole === "OWNER"} live={live && isMember} mediaReadable={live} />;
  }
  // The only change to this page for 設定's two panes (#844): the left list around the screen, which names a host, so none without one.
  const body = await profile();
  if (!provider || providerNotFound) return <HostPageBody><HostSettingsBackLink />{body}</HostPageBody>;
  return <HostSettingsFrame providerName={provider.displayName} role={provider.memberRole} current="profile"><HostPageBody width="form">{body}</HostPageBody></HostSettingsFrame>;
}

// The frame takes its host from the page it is around (#964).
export default withShownHost(HostProfilePage);
