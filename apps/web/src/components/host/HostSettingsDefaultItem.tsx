"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { hostSettingsDefaultItemApplies } from "@/lib/host/settings-frame";

const WIDE = "(min-width: 1024px)";

/**
 * From `lg` the overview has nothing of its own to show, so it moves on to the first item that reads nothing from outside (#844).
 * `replace`, so Back returns to where the host came from; the query (the host) is in `href`. Draws nothing: without JavaScript, or
 * below `lg`, the page is what it was.
 */
export function HostSettingsDefaultItem({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => {
    if (hostSettingsDefaultItemApplies({ wide: window.matchMedia(WIDE).matches, hash: window.location.hash })) router.replace(href, { scroll: false });
  }, [href, router]);
  return null;
}
