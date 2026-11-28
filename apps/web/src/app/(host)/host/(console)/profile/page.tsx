import type { Metadata } from "next";
import { HostProfileWorkspace } from "@/components/host/HostProfileWorkspace";
import { HostProviderRequiredNotice } from "@/components/host/HostProviderRequired";
import { HostProviderMediaForm } from "@/components/host/HostProviderMediaForm";
import { HostSettingsBackLink } from "@/components/host/HostSettingsBackLink";
import { HostPageBody, PageHead } from "@/components/host/ui";
import { hostPageContext } from "@/host/data";
import { config } from "@/lib/config";
import { memberProfileRepository, providerHostBioRepository } from "@/lib/experience/store-server";

export const metadata: Metadata = { title: "プロフィール" };

export default async function HostProfilePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await hostPageContext(await searchParams);
  if (!context) return null;
  const { provider, providerNotFound } = context;
  const live = config.experienceHostPublicationApiEnabled && config.apiMode === "http";
  const editable = provider?.memberRole === "OWNER" && !providerNotFound && live;

  async function profile() {
    if (!provider || providerNotFound) return <HostProviderRequiredNotice />;
    const isMember = provider.memberRole === "OWNER" || provider.memberRole === "COHOST";
    if (!isMember && provider.memberRole !== "EDITOR") return <p className="text-ink-soft">プロフィールを表示できません。</p>;
    const overview = live && isMember
      ? await providerHostBioRepository()?.getConsoleOverview({ providerId: provider.id, nihoUserId: provider.nihoUserId }).catch(() => null)
      : null;
    if (live && isMember && !overview) return <p role="alert">プロフィールを読み込めませんでした。再読み込みしてください。</p>;

    const kind = overview?.kind ?? (provider.kind === "INDIVIDUAL" ? "PERSON" : provider.kind === "BUSINESS" || provider.kind === "SPOT" ? "BUSINESS" : null);
    const summaries = live && isMember && kind !== "PERSON"
      ? await memberProfileRepository()?.listOtherMemberSummaries({ providerId: provider.id, memberId: provider.nihoUserId }).catch(() => null) ?? null
      : null;
    return <HostProfileWorkspace key={`${provider.id}:${provider.memberRole}:${kind}`} providerId={provider.id}
      name={overview?.displayName ?? provider.displayName} kind={kind} reviewStatus={provider.reviewStatus ?? undefined}
      initialBio={{ bioJa: overview?.state.bioJa ?? (config.apiMode === "mock" ? provider.bio ?? "" : ""), bioEn: overview?.state.englishConfirmed ? overview.state.bioEn ?? "" : "" }}
      editable={provider.memberRole === "OWNER"} live={live && isMember} summaries={summaries} />;
  }

  return <HostPageBody>
    <HostSettingsBackLink providerId={providerNotFound ? undefined : provider?.id} />
    <PageHead title="プロフィール" />
    <p className="-mt-1.5 mb-5 text-ink-soft">旅行者に見せる紹介です。体験ページの「ホスト」の欄に出ます。</p>
    {await profile()}
    {editable && provider ? <HostProviderMediaForm key={`media-${provider.id}`} providerId={provider.id} providerKind={provider.kind} /> : null}
  </HostPageBody>;
}
