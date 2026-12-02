"use client";

import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { hostBadgesFrom, type HostBadges } from "@/host/badges";
import { hostApiPath } from "@/lib/host/api-path";
import { HOST_PUSH_MESSAGE } from "@/lib/host/display";
import { selectProvider, type HostConsoleChoice } from "@/lib/host/providers";
import { HostAppBadge } from "./HostAppWindow";
import { useProviderId } from "./HostSelectedProvider";

const HOST_BADGES_REFRESH_EVENT = "host-badges-refresh";
const Badges = createContext<HostBadges | null>(null);

export function refreshHostBadges(): void {
  window.dispatchEvent(new Event(HOST_BADGES_REFRESH_EVENT));
}

export function HostBadgesProvider({ providers, pwaEnabled, children }: { providers: readonly HostConsoleChoice[]; pwaEnabled: boolean; children: ReactNode }) {
  const pathname = usePathname();
  // The host the frame shows (#964); the badge call names it.
  const { provider } = selectProvider(providers, useProviderId());
  const providerId = provider?.kind === "MEMBER" ? provider.id : null;
  return <HostBadgeScope key={providerId} pathname={pathname} providerId={providerId} pwaEnabled={pwaEnabled}>{children}</HostBadgeScope>;
}

function HostBadgeScope({ pathname, providerId, pwaEnabled, children }: { pathname: string; providerId: string | null; pwaEnabled: boolean; children: ReactNode }) {
  const [badges, setBadges] = useState<HostBadges | null>(null);

  useEffect(() => {
    if (!providerId) return;
    let request: AbortController | undefined;
    const refresh = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const response = await fetch(hostApiPath("/host/api/badges", providerId), { cache: "no-store", signal: controller.signal });
        const badges = response.ok ? hostBadgesFrom(await response.json()) : null;
        if (!controller.signal.aborted) setBadges(badges);
      } catch {
        if (!controller.signal.aborted) setBadges(null);
      }
    };
    const visible = () => { if (document.visibilityState === "visible") void refresh(); };
    const pushed = (event: MessageEvent) => { if (event.data?.type === HOST_PUSH_MESSAGE) void refresh(); };
    void refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener(HOST_BADGES_REFRESH_EVENT, refresh);
    navigator.serviceWorker?.addEventListener("message", pushed);
    document.addEventListener("visibilitychange", visible);
    return () => {
      request?.abort();
      window.removeEventListener("focus", refresh);
      window.removeEventListener(HOST_BADGES_REFRESH_EVENT, refresh);
      navigator.serviceWorker?.removeEventListener("message", pushed);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [providerId, pathname]);

  return <Badges.Provider value={badges}>
    <HostAppBadge enabled={pwaEnabled} count={badges?.appBadgeCount ?? 0} />
    {children}
  </Badges.Provider>;
}

export function useHostBadges() {
  return useContext(Badges);
}

export function HostMenuReviewBadge() {
  const count = useHostBadges()?.menu.count;
  return count ? <span aria-label={`未返信 ${count}件`} className="ml-auto rounded-full bg-warn-pale px-2 py-0.5 text-caption  text-warn">{count}</span> : null;
}
