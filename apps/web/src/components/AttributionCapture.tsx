"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { captureBookingAttribution, doNotTrackSignal } from "@/lib/booking-attribution";

/** Captures only allowlisted UTM values in volatile memory while the visitor navigates. */
export function AttributionCapture({ enabled }: { enabled: boolean }) {
  const pathname = usePathname();

  useEffect(() => {
    // DNT に加えて GPC も見る（#945）：どちらかがオンなら、utm も共有リンクの印も残さない。
    if (enabled) captureBookingAttribution(window.location.search, doNotTrackSignal(navigator));
  }, [enabled, pathname]);

  return null;
}
