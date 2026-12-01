import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { hostIntroPath } from "@/lib/host/intro-path";
import { HostLaunchScreen } from "@/components/host/HostLaunchScreen";
import { HOST_HOME_PATH } from "@/lib/host/routes";
import { config } from "@/lib/config";
import { returningHostLoginPath } from "@/lib/host/returning-host";
import { readHostSession, requireHostConsole } from "@/lib/host/server";
import { sessionUsableInApp } from "@/lib/host/session";

export const metadata: Metadata = { title: { absolute: "NIHO Travel ホスト" } };

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The launch page lives outside the console frame and never refreshes a session. The manifest's
 * `?source=pwa` start keeps the installed app's existing behavior; a direct browser visit can show
 * the current NIHO account and its account-switch action (#632).
 */
export default async function HostLaunchPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  requireHostConsole();
  const query = await searchParams;
  const pwaStart = query.source === "pwa";
  const accountSwitchEnabled = config.hostAccountsEnabled && config.hostNihoLoginEnabled && config.nihoLoginPromptEnabled;
  const session = await readHostSession();
  if (session && pwaStart && sessionUsableInApp(session)) redirect(HOST_HOME_PATH);
  // Keep the normal browser's existing fast path until NIHO can honor select_account.
  if (session && !pwaStart && !accountSwitchEnabled) redirect(HOST_HOME_PATH);
  // The PWA keeps its automatic return. In a browser with account choice enabled, show both login routes instead.
  if (!session && (pwaStart || !accountSwitchEnabled)) {
    const autoLogin = await returningHostLoginPath();
    if (autoLogin) redirect(autoLogin);
  }
  return (
    <HostLaunchScreen
      hasSession={session !== null}
      accountName={session?.displayName ?? null}
      accountIconUrl={session?.iconUrl ?? null}
      accountSwitchEnabled={accountSwitchEnabled && !pwaStart}
      pwaStart={pwaStart}
      emailLogin={config.hostAccountsEnabled}
      nihoLogin={config.hostNihoLoginEnabled}
      introPath={hostIntroPath()}
      selfRegistration={config.hostSelfRegistrationEnabled && config.hostNihoLoginEnabled}
    />
  );
}
