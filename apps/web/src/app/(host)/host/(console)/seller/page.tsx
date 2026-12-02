import type { Metadata } from "next";
import { HostSellerDisclosureForm } from "@/components/host/HostSellerDisclosureForm";
import { HostSettingsFrame } from "@/components/host/HostSettingsFrame";
import { HostSettingsBackLink } from "@/components/host/HostSettingsBackLink";
import { HostPageBody, PageHead } from "@/components/host/ui";
import { HostProviderRequiredNotice } from "@/components/host/HostProviderRequired";
import { hostPageContext } from "@/host/data";
import { screenProviderId } from "@/lib/host/api-path";
import { withShownHost } from "@/host/shown-host";

export const metadata: Metadata = { title: "販売者表示" };

async function HostSellerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await hostPageContext(await searchParams);
  if (!context) return null;
  const providerId = screenProviderId(context);
  const { provider, providerNotFound } = context;
  const framed = Boolean(provider) && !providerNotFound;
  const body = <HostPageBody width="form">
    {framed ? null : <HostSettingsBackLink />}
    <PageHead title="販売者表示" />
    {providerNotFound ? <div className="mt-6"><HostProviderRequiredNotice /></div> : <HostSellerDisclosureForm
      key={providerId ?? "none"}
      providerId={providerId}
      listingName={provider?.displayName ?? null}
      intro={<p className="text-body text-muted">入力した内容は、そのまま体験ページの「特定商取引法に基づく表記」に公開されます。</p>}
    />}
  </HostPageBody>;
  // The left list names a host; without one (a person with none, or a host that could not be opened) the screen stands alone as before.
  return provider && framed
    ? <HostSettingsFrame providerName={provider.displayName} role={provider.memberRole} current="seller">{body}</HostSettingsFrame>
    : body;
}

// The frame takes its host from the page it is around (#964).
export default withShownHost(HostSellerPage);
