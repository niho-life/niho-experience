import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { HostStandaloneTranslate } from "@/components/host/HostStandaloneTranslate";
import { HostSettingsFrame } from "@/components/host/HostSettingsFrame";
import { HostPageBody, PageHead } from "@/components/host/ui";
import { hostPageContext } from "@/host/data";
import { loadStandaloneTranslationSetting } from "@/host/standalone-translation-settings-server";
import { translateRoomsEnabled } from "@/lib/host/translate-rooms-server";
import { HOST_SETTINGS_PATH, withProvider } from "@/lib/host/routes";

export const metadata: Metadata = { title: "対面通訳" };
type SearchParams = Record<string, string | string[] | undefined>;

export default async function HostStandaloneTranslatePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const context = await hostPageContext(await searchParams);
  if (!context) return null;
  if (!translateRoomsEnabled() || context.providerNotFound || context.provider?.memberRole !== "OWNER") notFound();
  const provider = context.provider;
  const setting = await loadStandaloneTranslationSetting(provider);
  if (setting.status !== "live" || !setting.enabled) redirect(`${withProvider(HOST_SETTINGS_PATH, provider.id)}#settings-advanced`);
  // The shell draws the way back to 予約 above this screen on phones, so the frame adds none (`back={false}`).
  return (
    <HostSettingsFrame providerId={provider.id} providerName={provider.displayName} role={provider.memberRole} current="translation" back={false}>
      <HostPageBody>
        <PageHead title="対面通訳" />
        <HostStandaloneTranslate key={provider.id} providerId={provider.id} providerName={provider.displayName} />
      </HostPageBody>
    </HostSettingsFrame>
  );
}
