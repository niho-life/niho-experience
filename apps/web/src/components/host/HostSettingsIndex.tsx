"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { HostProviderRole } from "@/lib/host/providers";
import { hostSettingsIndexGroups, hostSettingsSectionFromHash } from "@/lib/host/settings-navigation";
import { HostIcon } from "./HostIcon";

export function HostSettingsIndex({ providerId, role, articlesEnabled }: {
  providerId: string;
  role: HostProviderRole | null;
  articlesEnabled: boolean;
}) {
  const router = useRouter();
  const groups = hostSettingsIndexGroups({ providerId, role, articlesEnabled });

  useEffect(() => {
    const section = hostSettingsSectionFromHash(window.location.hash);
    if (!section) return;
    const url = new URL(window.location.href);
    url.searchParams.set("section", section);
    router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
  }, [router]);

  return (
    <div className="grid gap-3.5">
      {groups.map((group) => (
        <section key={group.label} aria-labelledby={`settings-index-${group.label}`} className="md:grid md:grid-cols-[168px_minmax(0,1fr)] md:gap-4">
          <h2 id={`settings-index-${group.label}`} className="pb-2 pt-3 text-sm font-extrabold text-ink-soft">{group.label}</h2>
          <ul className="divide-y divide-line border-y border-line">
            {group.items.map((item) => (
              <li key={item.label}>
                <Link href={item.href} className="flex min-h-[64px] items-center gap-3 px-2 py-3 hover:bg-sand">
                  <span className="min-w-0 flex-1">
                    <span className="block font-extrabold">{item.label}</span>
                    <span className="block text-[0.78125rem] leading-normal text-muted">{item.description}</span>
                  </span>
                  <HostIcon name="chevronRight" className="size-4 text-muted" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
