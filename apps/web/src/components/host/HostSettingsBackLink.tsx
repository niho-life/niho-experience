"use client";

import Link from "next/link";
import { HOST_SETTINGS_PATH } from "@/lib/host/routes";
import { HostIcon } from "./HostIcon";

/** Back to the overview of 設定, for the host the console shows (it stays chosen, #964). */
export function HostSettingsBackLink({ desktopOnly = false }: { desktopOnly?: boolean }) {
  return <Link href={HOST_SETTINGS_PATH} className={["text-action-sm", (`${desktopOnly ? "hidden md:inline-flex" : "inline-flex"} mb-2 min-h-11 items-center gap-1   text-muted hover:text-ink`)].filter(Boolean).join(" ")}>
    <HostIcon name="chevronLeft" outline className="size-4" />設定へ戻る
  </Link>;
}
