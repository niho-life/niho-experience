"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

export const HOST_HEADING_ACTIONS_ID = "host-heading-actions";

function subscribe(callback: () => void) {
  const media = window.matchMedia("(max-width: 767px)");
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

export function HostHeadingActions({ children }: { children: ReactNode }) {
  const mobile = useSyncExternalStore(subscribe, () => window.matchMedia("(max-width: 767px)").matches, () => false);
  const target = mobile ? document.getElementById(HOST_HEADING_ACTIONS_ID) : null;
  if (target) return createPortal(children, target);
  return <div className="flex min-w-0 items-center gap-2">{children}</div>;
}
