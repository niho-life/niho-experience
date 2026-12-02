"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** A page the browser restored from its back/forward cache: drawn as it was, perhaps for a host chosen since in another tab. */
export function restoredFromBackForwardCache(event: Pick<PageTransitionEvent, "persisted">): boolean {
  return event.persisted;
}

/**
 * The console's pages say which host they are for as they are drawn (HostShownHost), so the frame follows them (#964). A page the
 * browser brings back from its back/forward cache is not drawn again: it is asked for again here, for the host chosen now, frame and all.
 */
export function HostChosenProviderSync() {
  const router = useRouter();
  useEffect(() => {
    const shown = (event: PageTransitionEvent) => { if (restoredFromBackForwardCache(event)) router.refresh(); };
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, [router]);
  return null;
}
