import type { Metadata } from "next";
import { HostSellerDisclosureForm } from "@/components/host/HostSellerDisclosureForm";
import { HostSettingsBackLink } from "@/components/host/HostSettingsBackLink";
import { HostPageBody } from "@/components/host/ui";
import { HostProviderRequiredNotice } from "@/components/host/HostProviderRequired";
import { hostPageContext } from "@/host/data";
import { screenProviderId } from "@/lib/host/api-path";

export const metadata: Metadata = { title: "販売者表示" };

export default async function HostSellerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await hostPageContext(await searchParams);
  if (!context) return null;
  const providerId = screenProviderId(context);
  return <HostPageBody>
    <HostSettingsBackLink providerId={providerId ?? undefined} />
    <h1 className="text-title">販売者表示</h1>
    <p className="mt-2 text-body text-muted">入力した内容は、そのまま体験ページの「特定商取引法に基づく表記」に公開されます。</p>
    {context.providerNotFound ? <div className="mt-6"><HostProviderRequiredNotice /></div> : <HostSellerDisclosureForm key={providerId ?? "none"} providerId={providerId} />}
  </HostPageBody>;
}
