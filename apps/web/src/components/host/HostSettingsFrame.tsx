import Link from "next/link";
import type { ReactNode } from "react";
import { config } from "@/lib/config";
import type { HostProviderRole } from "@/lib/host/providers";
import { HOST_ACCOUNT_PATH, HOST_SETTINGS_PATH, withProvider } from "@/lib/host/routes";
import { hostSettingsFrameGroups, type HostSettingsFrameKey } from "@/lib/host/settings-frame";
import { HostIcon } from "./HostIcon";
import { HostSettingsBackLink } from "./HostSettingsBackLink";
import { HostSubHeader } from "./HostSubHeader";

/** A row of the left list (the same 48px row as the header menu's): the chosen one is a filled surface and `aria-current="page"`. */
const ITEM = "flex min-h-12 w-full items-center gap-4 rounded-2xl px-4 text-left text-label text-ink hover:bg-sand aria-[current=page]:bg-sand";

export interface HostSettingsFrameProps {
  providerId: string;
  providerName: string;
  role: HostProviderRole | null;
  /** The item this screen is, or null for the overview and the old all-in-one view. */
  current: HostSettingsFrameKey | null;
  /** The overview names 設定 as the page's `<h1>`; every other screen has its own `<h1>` in the right pane. */
  heading?: "h1" | "p";
  /**
   * The one way back below `lg`: `"header"` is the sticky "‹ 設定" header (phones) plus the same link on tablets, for screens that have none of their
   * own (プロフィール・販売者表示・メンバー・NIHOサポート); `"link"` is only the link, for `/host/settings?section=…`, where the shell already draws its own
   * sticky header (to メニュー); `false` for the overview (the top) and 同時通訳の画面 (the shell leads back to 予約).
   */
  back?: "header" | "link" | false;
  children: ReactNode;
}

/**
 * 設定 in two panes (#844, host-airy-v1 Settings.html). From `lg` (1024px): the list on the left (400px: the title, whose host it is,
 * the groups) and the screen on the right, each scrolling by itself under the header so both titles stay in view on a low window.
 * Below `lg` the left list is not drawn: the overview's cards lead to a screen and one back header leads out of it.
 * The left list is made from the same groups as the overview (`hostSettingsFrameGroups`), so what a role sees does not change, and
 * its links are plain links: the global leave guard (HostLeaveGuard) asks before any of them leaves unsaved or unconfirmed work.
 */
export async function HostSettingsFrame({ providerId, providerName, role, current, heading = "p", back = "header", children }: HostSettingsFrameProps) {
  const { translateRoomsEnabled } = await import("@/lib/host/translate-rooms-server");
  const { readHostSession } = await import("@/lib/host/server");
  const { hostTeamMode } = await import("@/lib/host/team-mode-server");
  // メンバー is listed only where members can be managed here at all (the screen would otherwise only say it is not available, #868).
  const session = await readHostSession().catch(() => null);
  // NIHOサポート is listed for a host on the earlier contract only; where the server's facts cannot be read, it stays listed (#891 10).
  const { loadHostSalesContext } = await import("@/host/sales-context-server");
  const salesContext = role === "OWNER" ? await loadHostSalesContext(providerId) : null;
  const groups = hostSettingsFrameGroups({
    ...(salesContext ? { supportEntry: salesContext.legacySupportContract } : {}),
    providerId,
    role,
    articlesEnabled: config.hostArticleLinksEnabled || config.nihoWriterEnabled,
    translationEntry: role === "OWNER" && translateRoomsEnabled(),
    ...(session ? { membersEnabled: hostTeamMode(session) !== "off" } : {}),
  });
  const title = heading === "h1" ? <h1 className="text-title">設定</h1> : <p className="text-title">設定</p>;
  const overview = withProvider(HOST_SETTINGS_PATH, providerId);
  return (
    <div data-host-settings-frame className="lg:grid lg:h-[calc(100dvh-var(--host-top,0px))] lg:grid-cols-[400px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
      <div data-host-settings-list className="hidden min-h-0 overflow-y-auto overscroll-contain border-r border-line lg:block">
        <div className="px-6 pt-12 pb-12">
          <div className="px-4">
            {title}
            <p className="mt-1 text-meta text-muted [overflow-wrap:anywhere]">{providerName} のメンバー全員に共通</p>
          </div>
          <nav aria-label="設定の項目" className="mt-8 grid gap-6">
            {groups.map((group) => (
              <div key={group.label} role="group" aria-labelledby={`settings-frame-${group.label}`}>
                <p id={`settings-frame-${group.label}`} className="px-4 pb-1 text-meta text-muted">{group.label}</p>
                <ul className="grid gap-0.5">
                  {group.items.map((item) => (
                    <li key={item.key}>
                      <Link href={item.href} aria-current={item.key === current ? "page" : undefined} className={ITEM}>
                        <HostIcon name={item.icon} outline className="size-[22px] shrink-0" />
                        <span className="min-w-0 flex-1">{item.label}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
          <p className="mt-8 border-t border-line px-4 pt-6 text-meta text-muted [overflow-wrap:anywhere]">
            通知の届け先やこの端末など、あなた個人の設定は「<Link href={withProvider(HOST_ACCOUNT_PATH, providerId)} className="text-ink underline underline-offset-4">アカウント</Link>」にあります。
          </p>
        </div>
      </div>
      <div data-host-settings-pane className="min-w-0 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain">
        {/* One way back below lg: phones get the sticky header (md:hidden itself), tablets the same link in the page. */}
        {back === "header" ? <HostSubHeader backHref={overview} backLabel="設定" title="" /> : null}
        {back ? <div className={`px-6 pt-4 md:px-10 md:pt-6 lg:hidden ${back === "header" ? "hidden md:block" : ""}`}><HostSettingsBackLink providerId={providerId} /></div> : null}
        {children}
      </div>
    </div>
  );
}
