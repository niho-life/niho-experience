"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { StandaloneTranslationSettingsLoad } from "@/host/standalone-translation-settings-server";
import type { HostProviderRole } from "@/lib/host/providers";
import { hostSettingsIndexGroups, hostSettingsSectionFromHash } from "@/lib/host/settings-navigation";
import { HostIcon } from "./HostIcon";
import { StatusPill } from "./ui";

export function HostSettingsIndex({ providerId, role, articlesEnabled, standaloneTranslation, membersEnabled = true, supportEntry }: {
  providerId: string;
  role: HostProviderRole | null;
  articlesEnabled: boolean;
  standaloneTranslation: StandaloneTranslationSettingsLoad | null;
  membersEnabled?: boolean;
  /** `false`: the server's facts say this host has no earlier-contract sale, so NIHOサポート is not offered (#891 10). */
  supportEntry?: boolean;
}) {
  const router = useRouter();
  const groups = hostSettingsIndexGroups({ providerId, role, articlesEnabled, standaloneTranslation, membersEnabled, ...(supportEntry === undefined ? {} : { supportEntry }) });

  useEffect(() => {
    const section = hostSettingsSectionFromHash(window.location.hash);
    if (!section) return;
    const url = new URL(window.location.href);
    url.searchParams.set("section", section);
    router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
  }, [router]);

  return (
    <div className="grid gap-6">
      {groups.map((group) => (
        <section key={group.label} aria-labelledby={`settings-index-${group.label}`}>
          <h2 id={`settings-index-${group.label}`} className="mb-2.5 text-section  text-ink">{group.label}</h2>
          <ul className="grid gap-2.5 md:grid-cols-3">
            {group.items.map((item) => (
              <li key={item.label}>
                <Link href={item.href} className="grid h-full min-h-[64px] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl border border-line px-3 py-3 hover:bg-sand md:min-h-[108px] md:grid-cols-[minmax(0,1fr)_auto] md:content-start md:items-start md:gap-y-2 md:px-4">
                  <HostIcon name={item.icon} outline className="size-6 text-moss" />
                  <span className="min-w-0 md:col-span-2 md:row-start-2">
                    <span className="text-action block ">{item.label}</span>
                    <span className="block text-action-sm  text-muted">{item.description}</span>
                  </span>
                  <span className="flex items-center justify-end gap-1 md:col-start-2 md:row-start-1">
                    {item.status ? <StatusPill status={item.status} /> : null}
                    <HostIcon name="chevronRight" outline className="size-4 text-muted md:hidden" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
