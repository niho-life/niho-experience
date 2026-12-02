"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

/** Where each console tab says which host it was drawn for (#964): only the id, and nothing is kept (no storage). */
export const HOST_SHOWN_PROVIDER_CHANNEL = "niho-host-shown-provider";

/**
 * Another tab may choose another host (#964): the cookie then names it, but this tab's frame (header, dock, menus) was drawn
 * with the host it shows, and a client navigation does not draw the frame again. This tab keeps working on its own host (its
 * screens name it to the API), and once it moves to another page (which the server draws for the cookie's host) the frame is
 * drawn again for that host, so the header always names the host of the page below it.
 *
 * Each tab says, as its frame is drawn, which host that is; the last word heard from another tab is the cookie's host.
 */
export function HostChosenProviderSync({ providerId }: { providerId: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const shown = useRef(providerId);
  const heard = useRef<string | null>(null);
  const moved = useRef(false);

  useEffect(() => {
    shown.current = providerId;
    heard.current = null;
    if (!providerId || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(HOST_SHOWN_PROVIDER_CHANNEL);
    channel.onmessage = (event: MessageEvent<unknown>) => {
      const id = typeof event.data === "object" && event.data !== null ? (event.data as { providerId?: unknown }).providerId : null;
      if (typeof id === "string") heard.current = id;
    };
    channel.postMessage({ providerId });
    return () => channel.close();
  }, [providerId]);

  useEffect(() => {
    // The first render is this frame's own page; only a later page (a client navigation) can be for another host.
    if (!moved.current) { moved.current = true; return; }
    if (shown.current && heard.current && heard.current !== shown.current) {
      heard.current = null;
      router.refresh();
    }
  }, [pathname, search, router]);

  return null;
}
