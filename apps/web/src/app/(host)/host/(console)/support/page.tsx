import { redirect } from "next/navigation";
import { HostSupportSettings } from "@/components/host/HostSupportSettings";
import { HostExperienceSupportSettings } from "@/components/host/HostExperienceSupportSettings";
import { HostSettingsFrame } from "@/components/host/HostSettingsFrame";
import { HOST_SETTINGS_PATH, withProvider } from "@/lib/host/routes";
import { hostSettingsSectionPath } from "@/lib/host/settings-navigation";
import { loadHostProviders } from "@/lib/host/server";
import { isHostSupportSettingsEnabled, isHostSupportSettingsPreview } from "@/lib/host/support-settings-server";

type SearchParams = Promise<{ hostKind?: string | string[]; hostId?: string | string[] }>;

export default async function HostSupportPage({ searchParams }: { searchParams: SearchParams }) {
  const query = await searchParams;
  const malformedQuery = Array.isArray(query.hostKind) || Array.isArray(query.hostId);
  if (!malformedQuery && query.hostKind === "EXPERIENCE_PROVIDER" && typeof query.hostId === "string") {
    const identity = await loadHostProviders();
    const provider = identity.status === "ok" ? identity.providers.find((item) => item.id === query.hostId) : undefined;
    // The terms and the fee are the OWNER's: another role is taken to 設定 (its list has no such entry) rather than to a screen it cannot use (#868).
    if (provider && provider.memberRole !== "OWNER") redirect(withProvider(HOST_SETTINGS_PATH, provider.id));
    const targetList = isHostSupportSettingsEnabled() || isHostSupportSettingsPreview();
    // NIHOサポート is 売り方 now (#940): a host's own old link (bookmarks, notices) lands there, where the agreement sits folded while it still has an
    // earlier-contract sale. Where the office's list of 支援設定's targets is open (staff, the preview), that list keeps its own screen, unchanged.
    if (provider && !targetList) redirect(hostSettingsSectionPath(provider.id, "sales"));
    const settings = <HostExperienceSupportSettings key={query.hostId} providerId={query.hostId} displayName={provider?.displayName ?? query.hostId} framed={Boolean(provider)} targetList={targetList} />;
    // A host this person belongs to sits in the two-pane 設定; an unknown id keeps the screen alone (the list would have no host to name).
    return provider ? <HostSettingsFrame providerId={provider.id} providerName={provider.displayName} role={provider.memberRole} current="sales">{settings}</HostSettingsFrame> : settings;
  }
  const enabled = isHostSupportSettingsEnabled() || isHostSupportSettingsPreview();
  // Without a host named, this is the list of 支援設定's targets, which an account environment does not open: it would only say 準備中, so 設定 is where this goes (#868).
  if (!enabled) redirect(HOST_SETTINGS_PATH);
  return <HostSupportSettings
    key={JSON.stringify([query.hostKind, query.hostId])}
    enabled={enabled}
    requestedKind={typeof query.hostKind === "string" ? query.hostKind : undefined}
    requestedId={typeof query.hostId === "string" ? query.hostId : undefined}
    malformedQuery={malformedQuery}
  />;
}
