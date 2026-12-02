import type { ReactNode } from "react";
import type { AddHostState, HostConsoleChoice } from "@/lib/host/providers";
import { HostAutomaticBackHeader, HostConsoleChoices, HostTabBar, HostTopHeading } from "./HostNav";
import { HostSelectedProvider } from "./HostSelectedProvider";
import { HostChosenProviderSync } from "./HostChosenProviderSync";
import { HostHeader } from "./HostHeader";
import { HostBadgesProvider } from "./HostBadges";
import { HostTranslationProvider } from "./HostTranslationContext";
import type { HostAccount } from "./ui";

/** Desktop header (72px, `--host-top`) and role-based mobile dock for the signed-in host console. */
export function HostShell({ account, providers, providerId, nihoAppUrl, writePath, preview, pwaEnabled, addHost, reviewsUnavailable = false, translationAvailable = true, children }: { account: HostAccount; providers: readonly HostConsoleChoice[]; /** The host shown (#964): the console layout's choice. */ providerId: string | null; nihoAppUrl: string; writePath?: string; preview: boolean; pwaEnabled: boolean; addHost: { state: AddHostState; limit: number }; reviewsUnavailable?: boolean; translationAvailable?: boolean; children: ReactNode }) {
  return (
    <HostConsoleChoices value={providers}>
      <HostSelectedProvider value={providerId}>
      <HostChosenProviderSync providerId={providerId} />
      <HostBadgesProvider providers={providers} pwaEnabled={pwaEnabled}>
        <div className="flex flex-1 flex-col text-body  [--host-tabbar:calc(57px_+_max(14px,env(safe-area-inset-bottom)))] [--host-top:0px] md:[--host-top:72px]">
          <HostHeader account={account} providers={providers} nihoAppUrl={nihoAppUrl} writePath={writePath} addHost={addHost} reviewsUnavailable={reviewsUnavailable} />
          <div className="flex min-w-0 flex-1 flex-col">
            <HostTopHeading />
            <HostAutomaticBackHeader />
            <main id="main" className="flex-1"><HostTranslationProvider available={translationAvailable}>{children}</HostTranslationProvider></main>
            {preview ? (
              <p role="note" className="mx-auto w-full max-w-[1040px] px-4 pb-4 text-meta  text-muted md:px-9">
                プレビュー（合成データ）· 体験・予約・売上・口座は架空で、保存されません
              </p>
            ) : null}
            <HostTabBar providers={providers} />
          </div>
        </div>
      </HostBadgesProvider>
      </HostSelectedProvider>
    </HostConsoleChoices>
  );
}
