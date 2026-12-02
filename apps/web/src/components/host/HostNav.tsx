"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { createContext, useContext, useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { hostBackLink, hostTopHeadingTitle, isHostNavActive, providerSwitchPath } from "@/host/nav";
import { selectProvider, type AddHostState, type HostConsoleChoice, type HostProviderRole } from "@/lib/host/providers";
import { HOST_ACCOUNT_PATH, HOST_ANALYTICS_PATH, HOST_CALENDAR_PATH, HOST_DAILY_NAV, HOST_HEADER_NAV, HOST_HOME_PATH, HOST_MENU_PATH, HOST_MESSAGES_PATH, HOST_NAV, HOST_REVIEWS_PATH, HOST_SALES_PATH, HOST_SETTINGS_PATH, HOST_TRANSLATE_PATH, withProvider } from "@/lib/host/routes";
import { writeEntryRoleAllowed } from "@/lib/write/entry";
import { HostIcon, type HostIconName } from "./HostIcon";
import { HostAddHost } from "./HostAddHost";
import { HostCalendarDialog } from "./HostCalendarDialog";
import { HOST_HEADING_ACTIONS_ID } from "./HostHeadingActions";
import { useHostBadges } from "./HostBadges";
import { useProviderId } from "./HostSelectedProvider";
import { InitialAvatar } from "./ui";

/** The sidebar (PC) and the bottom tabs (phones) share one name; only the one for the screen width is shown. */
export const NAV_LABEL = "ホストのメニュー";

export const NAV_ICONS: Record<(typeof HOST_NAV)[number]["href"] | typeof HOST_HOME_PATH | typeof HOST_MENU_PATH, HostIconName> = {
  "/host/home": "home",
  "/host/experiences": "experiences",
  "/host/calendar": "calendar",
  "/host/bookings": "bookings",
  [HOST_MESSAGES_PATH]: "messages",
  [HOST_ANALYTICS_PATH]: "analytics",
  "/host/sales": "sales",
  [HOST_REVIEWS_PATH]: "reviews",
  "/host/settings": "settings",
  [HOST_MENU_PATH]: "menu",
};

export type HostAddHostOption = { state: AddHostState; limit: number };

/** Tailwind needs to see each possible column class as a complete string. */
const TAB_COLUMNS: Readonly<Record<number, string>> = { 1: "grid-cols-1", 2: "grid-cols-2", 3: "grid-cols-3", 4: "grid-cols-4", 5: "grid-cols-5" };

export function hostNavForRole(role: HostProviderRole | null | undefined) {
  if (role === "OWNER") return HOST_NAV;
  return HOST_NAV.filter((item) => {
    if (item.href === HOST_SALES_PATH || item.href === HOST_REVIEWS_PATH) return false;
    if (item.href === HOST_MESSAGES_PATH) return role === "COHOST";
    return item.href !== "/host/bookings" || role !== "EDITOR";
  });
}

export function hostNavForChoice(choice: HostConsoleChoice | null | undefined) {
  if (choice?.kind === "OPERATOR") {
    // A product operator's screens (docs/product-operators.md): カレンダー, 予約 for the OTA bookings of their products and
    // 設定 for their own email address (#194). They never see provider messages.
    const screens = choice.screens ?? ["/host/calendar"];
    return HOST_NAV.filter((item) => item.href !== HOST_MESSAGES_PATH && item.href !== HOST_REVIEWS_PATH && (item.href === HOST_CALENDAR_PATH || screens.includes(item.href)));
  }
  return hostNavForRole(choice?.memberRole);
}

/** Phone tabs keep the desktop permission boundary, then add the non-provider-specific menu. */
export function hostDailyNavForChoice(choice: HostConsoleChoice | null | undefined) {
  const allowed = hostNavForChoice(choice);
  if (!choice) return [];
  return HOST_DAILY_NAV.filter((daily) => daily.href === HOST_MENU_PATH || allowed.some((item) => item.href === daily.href));
}

/** The PC header's centre row: the daily screens this choice may open, in the phone dock's order (no メニュー), then 分析. */
export function hostHeaderNavForChoice(choice: HostConsoleChoice | null | undefined) {
  if (!choice) return [];
  const allowed = hostNavForChoice(choice);
  return HOST_HEADER_NAV.filter((entry) => allowed.some((item) => item.href === entry.href));
}

/**
 * The header menu's 「このホスト」 group: 売上・レビュー・記事・設定, under the sidebar's role rules.
 * レビュー is left out while the server says the screen is not ready (準備中の入口は隠す).
 */
export function hostHeaderMenuForChoice(choice: HostConsoleChoice | null | undefined, options: { writePath?: string; reviewsUnavailable?: boolean; articleOnly?: boolean } = {}) {
  const items = hostNavForChoice(choice);
  const pick = (href: string) => items.find((item) => item.href === href);
  return {
    sales: pick(HOST_SALES_PATH),
    reviews: options.reviewsUnavailable ? undefined : pick(HOST_REVIEWS_PATH),
    settings: pick(HOST_SETTINGS_PATH),
    writer: hostWriterNavAllowed(choice, options.writePath, options.articleOnly),
  };
}

export function hostWriterNavAllowed(choice: HostConsoleChoice | null | undefined, writePath?: string, articleOnly = false) {
  return Boolean(writePath) && (choice?.kind === "MEMBER" && writeEntryRoleAllowed(choice.memberRole) || articleOnly);
}


/** Fired when a header/sidebar menu opens, so the other one closes. */
const MENU_OPENED_EVENT = "host-menu-opened";

/**
 * Both sidebar menus close on an outside press, on Escape, and when the other opens.
 */
export function useDetailsMenu(): { menu: RefObject<HTMLDetailsElement | null>; close: () => void } {
  const menu = useRef<HTMLDetailsElement>(null);
  const close = useCallback(() => menu.current?.removeAttribute("open"), []);
  useEffect(() => {
    const details = menu.current;
    const onToggle = () => {
      if (details?.open) document.dispatchEvent(new CustomEvent(MENU_OPENED_EVENT, { detail: details }));
    };
    const closeFromOther = (event: Event) => {
      if (details?.open && (event as CustomEvent<unknown>).detail !== details) close();
    };
    const closeFromOutside = (event: PointerEvent) => {
      if (details?.open && event.target instanceof Node && !details.contains(event.target)) close();
    };
    const closeFromKeyboard = (event: KeyboardEvent) => {
      if (details?.open && event.key === "Escape") {
        event.preventDefault();
        close();
        details.querySelector("summary")?.focus();
      }
    };
    details?.addEventListener("toggle", onToggle);
    document.addEventListener(MENU_OPENED_EVENT, closeFromOther);
    document.addEventListener("pointerdown", closeFromOutside);
    document.addEventListener("keydown", closeFromKeyboard);
    return () => {
      details?.removeEventListener("toggle", onToggle);
      document.removeEventListener(MENU_OPENED_EVENT, closeFromOther);
      document.removeEventListener("pointerdown", closeFromOutside);
      document.removeEventListener("keydown", closeFromKeyboard);
    };
  }, [close]);
  return { menu, close };
}

/**
 * The host switch (#964): each host is a link to the same section with `?providerId=`, opened as a new page (not a client
 * navigation): the proxy keeps the choice in the cookie and opens the section without it, so the whole console (header
 * included) is drawn again for that host.
 */
export function ProviderLinks({ providers, currentId, onPick, basePath }: { providers: readonly HostConsoleChoice[]; currentId: string; onPick: () => void; basePath?: string }) {
  const pathname = usePathname();
  // A page under a section (one experience) may not exist for the other provider: switch to the section itself.
  const base = basePath ?? providerSwitchPath(pathname);
  return (
    <ul className="flex flex-col gap-0.5">
      {providers.map((provider) => {
        const selected = provider.id === currentId;
        const allowedHere = base === HOST_MENU_PATH || hostNavForChoice(provider).some((item) => isHostNavActive(base, item.href));
        const target = allowedHere ? base : provider.kind === "OPERATOR" ? "/host/calendar" : provider.memberRole === "EDITOR" ? "/host/experiences" : "/host/bookings";
        return (
          <li key={provider.id}>
            <a
              href={withProvider(target, provider.id)}
              aria-current={selected ? "true" : undefined}
              onClick={onPick}
              className={`flex min-h-11 items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 ${selected ? "bg-sand" : "hover:bg-sand"}`}
            >
              <InitialAvatar name={provider.displayName} />
              <span className="text-label min-w-0 flex-1 ">
                <span className="block truncate text-label ">{provider.displayName}</span>
              </span>
              {selected ? <HostIcon name="check" className="size-4 text-ink" /> : null}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

const ConsoleChoices = createContext<readonly HostConsoleChoice[]>([]);

export const HostConsoleChoices = ConsoleChoices.Provider;

/** The hosts this person can open: what a screen that cannot tell which host it is for offers to pick from (#868). Empty outside the console. */
export function useHostConsoleChoices(): readonly HostConsoleChoice[] {
  return useContext(ConsoleChoices);
}

function ProviderSwitchSheet({ provider, providers, anchor, onClose, addHost }: {
  provider: HostConsoleChoice;
  providers: readonly HostConsoleChoice[];
  anchor: HTMLElement;
  onClose: () => void;
  addHost?: HostAddHostOption;
}) {
  return <HostCalendarDialog title="ホストを切り替える" anchor={anchor} positionBesideAnchor={false} onClose={onClose}>
    <ProviderLinks providers={providers} currentId={provider.id} onPick={onClose} />
    {addHost ? <HostAddHost {...addHost} /> : null}
  </HostCalendarDialog>;
}

/** The 34px host mark shares the switch sheet with メニュー. */
export function CompactProviderMenu() {
  const providers = useContext(ConsoleChoices);
  const providerId = useProviderId();
  const { provider } = selectProvider(providers, providerId);
  const [anchor, setAnchor] = useState<HTMLElement>();
  if (!provider || providers.length < 2) return null;
  return <>
    <button type="button" aria-label={`${provider.displayName}（ホストを切り替える）`} aria-haspopup="dialog"
      aria-expanded={Boolean(anchor)} onClick={(event) => setAnchor(event.currentTarget)} className="grid size-11 shrink-0 place-items-center rounded-full">
      <InitialAvatar name={provider.displayName} className="size-[34px] text-action-sm" />
    </button>
    {anchor ? <ProviderSwitchSheet provider={provider} providers={providers} anchor={anchor} onClose={() => setAnchor(undefined)} /> : null}
  </>;
}

/** Menu heading and its provider switch, with the page's own h1 reserved for メニュー. */
export function HostMenuProviderHeading({ providerId, addHost }: { providerId: string; addHost?: HostAddHostOption }) {
  const providers = useContext(ConsoleChoices);
  const { provider } = selectProvider(providers, providerId);
  const [anchor, setAnchor] = useState<HTMLElement>();
  if (!provider) return null;
  const avatar = <InitialAvatar name={provider.displayName} className="size-[46px] shrink-0 text-label" />;
  const name = <span className="min-w-0 truncate text-title  ">{provider.displayName}</span>;
  if (providers.length < 2 && addHost?.state !== "available") return <div className="flex min-w-0 items-center gap-3">{avatar}{name}</div>;
  // PC switches the host here too (the sidebar's switcher is gone with the header, #837).
  return <div className="relative flex min-w-0 items-center gap-3">
    {avatar}
    <button type="button" aria-haspopup="dialog" aria-expanded={Boolean(anchor)}
      onClick={(event) => setAnchor(event.currentTarget)} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 text-left before:absolute before:inset-0">
      {name}<span className="sr-only">（ホストを切り替える）</span><HostIcon name="chevronDown" className="size-5" />
    </button>
    {anchor ? <ProviderSwitchSheet provider={provider} providers={providers} anchor={anchor} addHost={addHost} onClose={() => setAnchor(undefined)} /> : null}
  </div>;
}

function useCompactHeading(selector: string | null, page: string) {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    if (!selector) return;
    const position = document.querySelector(selector);
    if (!position || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(([entry]) => {
      setCompact(Boolean(entry && entry.boundingClientRect.bottom <= (entry.rootBounds?.top ?? 56)));
    }, { rootMargin: "-56px 0px 0px" });
    observer.observe(position);
    return () => observer.disconnect();
  }, [selector, page]);
  return compact;
}

const HEADING_ROW = "sticky top-0 z-30 h-14 shrink-0 border-b bg-canvas";
const COMPACT_TITLE = "mr-auto truncate text-heading   motion-safe:transition-opacity";

export function HostTopHeading() {
  const pathname = usePathname();
  const search = useSearchParams();
  const title = hostTopHeadingTitle(pathname, search);
  const visible = title !== null;
  const compact = useCompactHeading(visible ? "[data-host-page-title]" : null, pathname);
  if (!visible) return null;
  return <header className={`${HEADING_ROW} md:hidden ${compact ? "border-line" : "border-transparent"}`}>
    <div className="flex h-14 items-center gap-2 px-4 min-[361px]:px-6">
      <span aria-hidden="true" className={`${COMPACT_TITLE} ${compact ? "opacity-100" : "opacity-0"}`}>{title}</span>
      <div id={HOST_HEADING_ACTIONS_ID} className="flex shrink-0 items-center gap-2 empty:hidden" />
      <CompactProviderMenu />
    </div>
  </header>;
}

/** Back bar for top-level screens that moved under メニュー, and 通訳 under 予約. */
export function HostAutomaticBackHeader() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  if (![HOST_SALES_PATH, HOST_SETTINGS_PATH, HOST_ACCOUNT_PATH, HOST_TRANSLATE_PATH].includes(pathname)) return null;
  const back = hostBackLink(pathname, searchParams);
  if (!back) return null;
  return <header className="sticky top-0 z-30 h-14 border-b border-line bg-canvas md:hidden"><div className="flex h-14 items-center px-4"><Link href={back.href} aria-label={`${back.label}へ戻る`} className="grid size-11 place-items-center rounded-full hover:bg-sand"><HostIcon name="chevronLeft" outline className="size-[22px]" /></Link><span className="ml-1 text-heading ">{pathname === HOST_TRANSLATE_PATH ? "対面通訳" : pathname === HOST_SALES_PATH ? "売上" : pathname === HOST_SETTINGS_PATH ? "設定" : "アカウント"}</span></div></header>;
}

/** Phones: the role-appropriate sections and menu. */
export function HostTabBar({ providers }: { providers: readonly HostConsoleChoice[] }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const providerId = useProviderId();
  const { provider: current } = selectProvider(providers, providerId);
  const badges = useHostBadges();
  if (hostBackLink(pathname, searchParams)) return null;
  if (!current) return null;
  const attention = (href: string) => href === "/host/bookings" ? badges?.bookings.attention === true : href === HOST_MESSAGES_PATH ? badges?.messages.attention === true : href === HOST_MENU_PATH ? badges?.menu.attention === true : false;
  return (
    <>
      {/* Keeps the end of the page clear of the fixed bar. */}
      <div aria-hidden="true" className="h-[var(--host-tabbar)] md:hidden" />
      <nav aria-label={NAV_LABEL} className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-canvas px-1 pb-[max(14px,env(safe-area-inset-bottom))] md:hidden">
        <ul className={`grid ${TAB_COLUMNS[hostDailyNavForChoice(current).length] ?? "grid-cols-5"}`}>
          {hostDailyNavForChoice(current).map((item) => {
            const active = isHostNavActive(pathname, item.href);
            const hasAttention = attention(item.href);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  aria-label={hasAttention ? `${item.label}、未対応あり` : item.label}
                  className={["text-nav", (`flex h-14 flex-col items-center justify-center gap-[3px] rounded-[10px]   whitespace-nowrap ${active ? " text-moss" : " text-muted hover:text-ink"}`)].filter(Boolean).join(" ")}
                >
                  <span className="relative"><HostIcon name={NAV_ICONS[item.href]} outline className={`size-[22px] ${active ? "[stroke-width:2]" : "[stroke-width:1.5]"}`} />{hasAttention ? <span aria-hidden="true" className="absolute -top-1 -right-1 size-[9px] rounded-full bg-moss ring-2 ring-canvas" /> : null}</span>
                  <span>{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
