"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { HOST_CHOSEN_PROVIDER_API_PATH } from "@/lib/host/routes";

const SelectedProvider = createContext<string | null>(null);
const SaySelectedProvider = createContext<(providerId: string | null) => void>(() => undefined);

/**
 * The host the console's frame (header, dock, menus) shows (#964). It starts as the layout's, and each page says again, as it is
 * drawn, which host it is for (`HostShownHost`, from withShownHost): a client navigation draws the page but not the layout, so the
 * frame follows the page it is around, also after another tab chose another host. Never in the page's URL.
 */
export function HostFrameHost({ initial, children }: { initial: string | null; children: ReactNode }) {
  const [shown, setShown] = useState({ initial, providerId: initial });
  // The layout drawn again (a refresh) starts from its own choice.
  if (shown.initial !== initial) setShown({ initial, providerId: initial });
  const say = useCallback((providerId: string | null) => setShown((current) => current.providerId === providerId ? current : { ...current, providerId }), []);
  return <SaySelectedProvider.Provider value={say}><SelectedProvider.Provider value={shown.initial !== initial ? initial : shown.providerId}>{children}</SelectedProvider.Provider></SaySelectedProvider.Provider>;
}

/** What a console page says, as it is drawn: the host it is for. Draws nothing. */
export function HostShownHost({ providerId }: { providerId: string | null }) {
  const say = useContext(SaySelectedProvider);
  useEffect(() => say(providerId), [say, providerId]);
  return null;
}

/**
 * After a link, the host this page opened is written back as the chosen one (#964): the server checks it again and keeps it, also as
 * the one chosen before (what a later link to a host this person cannot open falls back to). Draws nothing; a failure changes nothing.
 */
export function HostChoiceWriteBack({ providerId }: { providerId: string }) {
  useEffect(() => {
    void fetch(HOST_CHOSEN_PROVIDER_API_PATH, {
      method: "POST", credentials: "same-origin", keepalive: true, cache: "no-store",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ providerId }),
    }).catch(() => undefined);
  }, [providerId]);
  return null;
}

/**
 * The host the console's frame shows. Null outside the console (the `/write` header names its own host).
 * Links to the console's pages do not carry it; a host API call names the host its screen shows (the page passes it down).
 */
export function useProviderId(): string | null {
  return useContext(SelectedProvider);
}
