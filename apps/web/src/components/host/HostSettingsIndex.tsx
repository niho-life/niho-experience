"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { HostProviderRole } from "@/lib/host/providers";
import { hostSettingsIndexGroups, hostSettingsSectionFromHash } from "@/lib/host/settings-navigation";
import { HostStandaloneTranslateSetting } from "./HostStandaloneTranslateSetting";
import { HostIcon } from "./HostIcon";

export function HostSettingsIndex({ providerId, role, articlesEnabled, standaloneTranslation }: {
  providerId: string;
  role: HostProviderRole | null;
  articlesEnabled: boolean;
  standaloneTranslation: { status: "live"; enabled: boolean } | { status: "unavailable" | "error" | "forbidden" } | null;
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
      {role === "OWNER" && standaloneTranslation ? (
        <section aria-labelledby="settings-index-advanced" className="md:grid md:grid-cols-[168px_minmax(0,1fr)] md:gap-4">
          <h2 id="settings-advanced" className="pb-2 pt-3 text-sm font-extrabold text-ink-soft">応用設定</h2>
          <div className="border-y border-line">
            {standaloneTranslation.status === "live" ? (
              <HostStandaloneTranslateSetting providerId={providerId} initialEnabled={standaloneTranslation.enabled} />
            ) : (
              <p role="alert" className="px-2 py-4 text-sm text-danger">応用設定を読み込めませんでした。時間をおいて、もう一度お試しください。</p>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}
