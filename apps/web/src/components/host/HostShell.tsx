import type { ReactNode } from "react";
import type { AddHostState, HostConsoleChoice } from "@/lib/host/providers";
import { HostAutomaticBackHeader, HostConsoleChoices, HostSidebar, HostTabBar, HostTopHeading } from "./HostNav";
import { HostBadgesProvider } from "./HostBadges";
import type { HostAccount } from "./ui";

/** Desktop sidebar and role-based mobile dock for the signed-in host console. */
export function HostShell({ account, providers, nihoAppUrl, writePath, preview, pwaEnabled, addHost, children }: { account: HostAccount; providers: readonly HostConsoleChoice[]; nihoAppUrl: string; writePath: string; preview: boolean; pwaEnabled: boolean; addHost: { state: AddHostState; limit: number }; children: ReactNode }) {
  return (
    <HostConsoleChoices value={providers}>
      <HostBadgesProvider providers={providers} pwaEnabled={pwaEnabled}>
        <div className="flex flex-1 flex-col text-[0.875rem] leading-[1.6] [--host-tabbar:calc(57px_+_max(14px,env(safe-area-inset-bottom)))] md:grid md:grid-cols-[232px_minmax(0,1fr)] [&:has([data-host-messages-workspace])>header]:border-r-0">
          <HostSidebar account={account} providers={providers} nihoAppUrl={nihoAppUrl} writePath={writePath} addHost={addHost} />
          <div className="flex min-w-0 flex-1 flex-col">
            <HostTopHeading />
            <HostAutomaticBackHeader />
            <main id="main" className="flex-1">{children}</main>
            {preview ? (
              <p role="note" className="mx-auto w-full max-w-[1040px] px-4 pb-4 text-xs leading-snug text-muted md:px-9">
                プレビュー（合成データ）· 体験・予約・売上・口座は架空で、保存されません
              </p>
            ) : null}
            <HostTabBar providers={providers} />
          </div>
        </div>
      </HostBadgesProvider>
    </HostConsoleChoices>
  );
}
