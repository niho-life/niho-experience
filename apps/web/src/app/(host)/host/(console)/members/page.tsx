import type { Metadata } from "next";
import { HostOperatingTeamPanel } from "@/components/host/HostOperatingTeamPanel";
import { HostProviderRequiredNotice } from "@/components/host/HostProviderRequired";
import { HostRegisterPrompt } from "@/components/host/HostRegisterPrompt";
import { HostSettingsFrame } from "@/components/host/HostSettingsFrame";
import { HostPageBody } from "@/components/host/ui";
import { hostPageContext } from "@/host/data";
import { config } from "@/lib/config";
import { accountLabel } from "@/lib/host/account-display";
import { hostAccountDisplay } from "@/lib/host/account-display-server";
import { hostTeamMode } from "@/lib/host/team-mode-server";
import { withShownHost } from "@/host/shown-host";

export const metadata: Metadata = { title: "メンバー" };

type SearchParams = Record<string, string | string[] | undefined>;

/** メンバー: who runs this provider with the OWNER (it was 設定 › チーム). The panel decides what each role sees. */
async function HostMembersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const context = await hostPageContext(await searchParams);
  if (!context) return null;
  const { session, provider, providerNotFound } = context;
  if (providerNotFound) return <HostPageBody><HostProviderRequiredNotice /></HostPageBody>;
  if (!provider) return <HostRegisterPrompt title="メンバー" />;
  const account = await hostAccountDisplay(session);
  return (
    <HostSettingsFrame providerName={provider.displayName} role={provider.memberRole} current="members">
      <HostPageBody width="form">
        {/* Keyed by provider and role: switching the provider starts from that provider's own team, never from the other one's
            candidate, typed address or ended state. */}
        <HostOperatingTeamPanel key={`${provider.id}:${provider.memberRole ?? "none"}`} providerId={provider.id} providerName={provider.displayName} role={provider.memberRole} mode={hostTeamMode(session)} invitationsEnabled={config.hostTeamInvitationsEnabled} self={{ id: provider.actorId, label: accountLabel(account) }} singleMember={provider.singleMember} />
      </HostPageBody>
    </HostSettingsFrame>
  );
}

// The frame takes its host from the page it is around (#964).
export default withShownHost(HostMembersPage);
