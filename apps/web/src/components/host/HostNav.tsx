"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { BrandWordmark } from "@niho/experience-presentation/v1";
import { createContext, useContext, useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { hostBackLink, hostTopHeadingTitle, isHostNavActive, providerSwitchPath } from "@/host/nav";
import { nihoIdOrNull, selectProvider, type AddHostState, type HostConsoleChoice, type HostProviderRole } from "@/lib/host/providers";
import { HOST_ACCOUNT_PATH, HOST_CALENDAR_PATH, HOST_CONTACT_HREF, HOST_DAILY_NAV, HOST_HOME_PATH, HOST_LOGOUT_PATH, HOST_MENU_PATH, HOST_MESSAGES_PATH, HOST_NAV, HOST_REVIEWS_PATH, HOST_SALES_PATH, HOST_SETTINGS_PATH, HOST_TRANSLATE_PATH, HOST_TRAVELER_SITE_PATH, withProvider } from "@/lib/host/routes";
import { HostIcon, type HostIconName } from "./HostIcon";
import { HostAddHost } from "./HostAddHost";
import { HostCalendarDialog } from "./HostCalendarDialog";
import { HOST_HEADING_ACTIONS_ID } from "./HostHeadingActions";
import { useHostBadges } from "./HostBadges";
import { AccountAvatar, InitialAvatar, type HostAccount } from "./ui";

/** The sidebar (PC) and the bottom tabs (phones) share one name; only the one for the screen width is shown. */
export const NAV_LABEL = "ホストのメニュー";

export const NAV_ICONS: Record<(typeof HOST_NAV)[number]["href"] | typeof HOST_HOME_PATH | typeof HOST_MENU_PATH, HostIconName> = {
  "/host/home": "home",
  "/host/experiences": "experiences",
  "/host/calendar": "calendar",
  "/host/bookings": "bookings",
  [HOST_MESSAGES_PATH]: "messages",
  "/host/sales": "sales",
  [HOST_REVIEWS_PATH]: "reviews",
  "/host/settings": "settings",
  [HOST_MENU_PATH]: "menu",
};

const MENU_LINK = "flex min-h-11 items-center gap-2 rounded-[10px] px-2.5 text-nav  text-muted hover:bg-sand hover:text-ink";
export type HostAddHostOption = { state: AddHostState; limit: number };
type HostNavItem = (typeof HOST_NAV)[number];

export interface HostChromeProps {
  account: HostAccount;
  providers: readonly HostConsoleChoice[];
  /** NIHO's own app (NEXT_PUBLIC_NIHO_WEB_ORIGIN). */
  nihoAppUrl: string;
  /** Same-origin writer path. */
  writePath?: string;
}

export interface HostWriterArticle {
  readonly id: string;
  readonly title: string;
  readonly status: "DRAFT" | "PUBLISHED" | "STOPPED" | "OPS_STOPPED";
  readonly statusLabel: string;
}

export interface HostWriterNavigation {
  readonly articles: readonly HostWriterArticle[];
  readonly activeArticleId?: string;
  readonly articlesAvailable?: boolean;
  readonly onNavigate?: (event: ReactMouseEvent<HTMLElement>) => void;
  readonly onNewArticle?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
}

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

/** The PC header's centre row: the daily screens this choice may open, in the phone dock's order (no メニュー). */
export function hostHeaderNavForChoice(choice: HostConsoleChoice | null | undefined) {
  if (!choice) return [];
  const allowed = hostNavForChoice(choice);
  return HOST_DAILY_NAV.filter((daily) => daily.href !== HOST_MENU_PATH && allowed.some((item) => item.href === daily.href));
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
  return Boolean(writePath) && (choice?.kind === "MEMBER" && choice.memberRole === "OWNER" || articleOnly);
}

/** The chosen provider lives in `?providerId=`; every console link carries it. */
export function useProviderId(): string | null {
  return nihoIdOrNull(useSearchParams().get("providerId"));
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
            <Link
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
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** The provider being managed and, when available, the list of providers and registration entry. */
function SidebarProviderSwitcher({ providers, providerIdOverride, basePath, addHost }: { providers: readonly HostConsoleChoice[]; providerIdOverride?: string; basePath?: string; addHost?: HostAddHostOption }) {
  const routeProviderId = useProviderId();
  const providerId = providerIdOverride ?? routeProviderId;
  const { menu, close } = useDetailsMenu();
  const { provider: current } = selectProvider(providers, providerId);
  if (!current) return null;
  const face = (
    <>
      <InitialAvatar name={current.displayName} />
      <span className="text-label min-w-0 flex-1 ">
        <span className="block truncate text-label ">{current.displayName}</span>
      </span>
    </>
  );
  const addHostHere = current.kind === "MEMBER" ? addHost : undefined;
  if (providers.length === 1 && addHostHere?.state !== "available") return <div className="mb-3.5 flex items-center gap-2.5 rounded-xl border border-line px-2.5 py-2">{face}</div>;
  return (
    <details ref={menu} className="group mb-3.5">
      <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-xl border border-line px-2.5 py-2 hover:bg-sand [&::-webkit-details-marker]:hidden">
        {face}
        <span className="sr-only">（ホストを切り替える）</span>
        <HostIcon name="chevronDown" className="size-4 text-muted group-open:rotate-180" />
      </summary>
      <div className="mt-1.5 rounded-xl border border-line p-1">
        <ProviderLinks providers={providers} currentId={current.id} onPick={close} basePath={basePath} />
        {addHostHere ? <HostAddHost {...addHostHere} /> : null}
      </div>
    </details>
  );
}

/**
 * The desktop sidebar groups the current provider's destinations above the travel site and account menu.
 */
export function HostSidebar({ account, providers, nihoAppUrl, writePath, writerNavigation, providerIdOverride, addHost }: HostChromeProps & { readonly writerNavigation?: HostWriterNavigation; readonly providerIdOverride?: string; addHost?: HostAddHostOption }) {
  const pathname = usePathname();
  const routeProviderId = useProviderId();
  const providerId = providerIdOverride ?? routeProviderId;
  const { provider: current } = selectProvider(providers, providerId);
  const writerAllowed = hostWriterNavAllowed(current, writePath, writerNavigation !== undefined && providers.length === 0);
  const writerActive = pathname === "/write" || pathname.startsWith("/write/");
  const items = hostNavForChoice(current);
  const dailyItems = items.filter((item) => HOST_DAILY_NAV.some((tab) => tab.href === item.href));
  const businessItems = items.filter((item) => item.href === HOST_SALES_PATH || item.href === HOST_REVIEWS_PATH);
  const settingsItem = items.find((item) => item.href === HOST_SETTINGS_PATH);
  const renderItem = (item: HostNavItem) => {
    const active = isHostNavActive(pathname, item.href);
    return (
      <li key={item.href}>
        <Link
          href={withProvider(item.href, providerId)}
          aria-current={active ? "page" : undefined}
          className={["text-action", (`flex h-10 items-center gap-2.5 rounded-[10px] px-2.5  ${active ? "bg-sand text-ink" : "text-muted hover:bg-sand/60 hover:text-ink"}`)].filter(Boolean).join(" ")}
        >
          <HostIcon name={NAV_ICONS[item.href]} className="size-[18px]" />
          <span>{item.label}</span>
        </Link>
      </li>
    );
  };
  const captureNavigation = (event: ReactMouseEvent<HTMLElement>) => {
    if (!(event.target instanceof Element)) return;
    const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
    if (anchor) {
      const href = anchor.getAttribute("href") ?? "";
      const sameTabInternal = anchor.target !== "_blank"
        && !anchor.hasAttribute("download")
        && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
        && href.startsWith("/") && !href.startsWith("//");
      if (!sameTabInternal) return;
    } else if (!event.target.closest("button[type='submit']")) {
      return;
    }
    writerNavigation?.onNavigate?.(event);
  };
  const writerItem = writerAllowed ? (
    <li>
      <div className={`flex h-10 items-center rounded-[10px] ${writerActive ? "bg-sand text-ink" : "text-muted hover:bg-sand/60 hover:text-ink"}`}>
        <Link href={writePath!} aria-current={writerActive && !writerNavigation?.activeArticleId ? "page" : undefined} className="text-action flex min-w-0 flex-1 items-center gap-2.5 px-2.5 ">
          <HostIcon name="article" className="size-[18px]" />
          <span>記事</span>
        </Link>
        {writerNavigation ? <button type="button" onClick={writerNavigation.onNewArticle} aria-label="新しい記事" className="grid size-9 place-items-center rounded-[9px] hover:bg-line"><HostIcon name="plus" className="size-4" /></button> : null}
      </div>
      {writerNavigation ? (
        writerNavigation.articles.length ? <><ul className="mt-1 flex flex-col gap-0.5 pl-7">
          {writerNavigation.articles.map((article) => {
            const active = article.id === writerNavigation.activeArticleId;
            const tone = article.status === "PUBLISHED" ? "bg-moss" : article.status === "DRAFT" ? "bg-muted" : "bg-danger";
            return <li key={article.id}><Link href={`/write/${encodeURIComponent(article.id)}`} aria-current={active ? "page" : undefined} className={["text-action-sm", (`flex min-h-9 items-start gap-2 rounded-[9px] px-2 py-2   ${active ? "bg-leaf-pale  text-ink" : " text-muted hover:bg-sand"}`)].filter(Boolean).join(" ")}><span aria-hidden="true" className={`mt-1 size-1.5 shrink-0 rounded-full ${tone}`} /><span className="min-w-0"><span className="block truncate">{article.title || "無題の記事"}</span><span className="text-action block  text-muted">{article.statusLabel}</span></span></Link></li>;
          })}
        </ul>{writerNavigation.articlesAvailable === false ? <p role="status" className="py-2 pl-9 text-meta text-danger">記事一覧を読み込めませんでした</p> : null}</> : writerNavigation.articlesAvailable === false ? <p role="status" className="py-2 pl-9 text-meta text-danger">記事一覧を読み込めませんでした</p> : <p className="py-2 pl-9 text-meta text-muted">まだ記事はありません</p>
      ) : null}
    </li>
  ) : null;
  return (
    <header onClickCapture={captureNavigation} className="sticky top-0 hidden h-dvh flex-col overflow-y-auto border-r border-line bg-canvas px-3 pt-[18px] pb-3.5 md:flex">
      <p className="px-2.5 pt-1 pb-4">
        <Link href={writerNavigation && providers.length === 0 ? writePath! : withProvider(current?.kind === "OPERATOR" ? HOST_CALENDAR_PATH : HOST_HOME_PATH, providerId)} className="flex min-w-0 items-center">
          <BrandWordmark size="compact" badge="host" />
        </Link>
      </p>
      {providers.length > 0 ? (
        <>
          <SidebarProviderSwitcher providers={providers} providerIdOverride={providerIdOverride} basePath={writerNavigation ? HOST_HOME_PATH : undefined} addHost={addHost} />
          <nav aria-label={NAV_LABEL}>
            <ul className="flex flex-col gap-0.5">{dailyItems.map(renderItem)}</ul>
            {businessItems.length || writerItem ? <ul className="mt-2 flex flex-col gap-0.5 border-t border-line pt-2">{businessItems.map(renderItem)}{writerItem}</ul> : null}
            {settingsItem ? <ul className="mt-2 border-t border-line pt-2">{renderItem(settingsItem)}</ul> : null}
          </nav>
        </>
      ) : null}
      {providers.length === 0 && writerItem ? <nav aria-label={NAV_LABEL}><ul>{writerItem}</ul></nav> : null}
      {/* The account menu opens above this whole foot (anchored here), so it never half-covers 体験サイトを見る. */}
      <div className="relative mt-auto pt-3">
        {current?.kind !== "OPERATOR" ? <a href={HOST_TRAVELER_SITE_PATH} className="text-action mb-2 flex h-10 items-center gap-2.5 rounded-[10px] px-2.5  text-muted hover:bg-sand/60 hover:text-ink">
          <HostIcon name="external" className="size-[18px]" />
          <span>体験サイトを見る</span>
        </a> : null}
        <AccountMenu account={account} nihoAppUrl={nihoAppUrl} providerId={providerId} />
      </div>
    </header>
  );
}

/** The desktop menu for the signed-in person. */
function AccountMenu({ account, nihoAppUrl, providerId }: { account: HostAccount; nihoAppUrl: string; providerId: string | null }) {
  const { menu, close } = useDetailsMenu();
  const pathname = usePathname();
  const name = account.displayName || "アカウント";
  return (
    <details ref={menu} className="group">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2.5 border-t border-line px-2.5 pt-3 [&::-webkit-details-marker]:hidden">
        <AccountAvatar account={account} className="size-[30px] text-meta" />
        <span className="min-w-0 flex-1 truncate text-left text-label  ">{name}</span>
        <HostIcon name="chevronDown" className="size-4 text-muted group-open:rotate-180" />
        <span className="sr-only">のアカウントメニュー</span>
      </summary>
      <div className="absolute bottom-[calc(100%+0.5rem)] left-0 z-30 w-[204px] rounded-2xl border border-line bg-canvas p-1.5 shadow-[var(--shadow-card)]">
        <div className="flex items-center gap-2.5 border-b border-line px-2.5 py-2.5">
          <AccountAvatar account={account} className="size-10 text-body" />
          <div className="min-w-0 flex-1">
            <p className="text-body truncate ">{name}</p>
            <p className="text-meta text-muted">NIHO アカウント</p>
          </div>
        </div>
        <Link href={withProvider(HOST_ACCOUNT_PATH, providerId)} onClick={close} aria-current={pathname === HOST_ACCOUNT_PATH ? "page" : undefined} className={MENU_LINK}>
          <span className="flex-1">アカウント</span>
          <HostIcon name="chevronRight" className="size-3.5" />
        </Link>
        <a href={nihoAppUrl} onClick={close} className={MENU_LINK}>
          <span className="flex-1">NIHO アプリ</span>
          <HostIcon name="external" className="size-3.5" />
        </a>
        <a href={HOST_CONTACT_HREF} onClick={close} className={MENU_LINK}>
          <span className="flex-1">ヘルプ・問い合わせ</span>
          <HostIcon name="external" className="size-3.5" />
        </a>
        <form method="post" action={HOST_LOGOUT_PATH} data-niho-navigation-form className="border-t border-line pt-1">
          <button type="submit" className={`${MENU_LINK} w-full`}>
            ログアウト
          </button>
        </form>
      </div>
    </details>
  );
}

const ConsoleChoices = createContext<readonly HostConsoleChoice[]>([]);

export const HostConsoleChoices = ConsoleChoices.Provider;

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
  const providerId = useProviderId();
  if (![HOST_SALES_PATH, HOST_SETTINGS_PATH, HOST_ACCOUNT_PATH, HOST_TRANSLATE_PATH].includes(pathname)) return null;
  const back = hostBackLink(pathname, searchParams);
  if (!back) return null;
  return <header className="sticky top-0 z-30 h-14 border-b border-line bg-canvas md:hidden"><div className="flex h-14 items-center px-4"><Link href={withProvider(back.href, providerId)} aria-label={`${back.label}へ戻る`} className="grid size-11 place-items-center rounded-full hover:bg-sand"><HostIcon name="chevronLeft" outline className="size-[22px]" /></Link><span className="ml-1 text-heading ">{pathname === HOST_TRANSLATE_PATH ? "対面通訳" : pathname === HOST_SALES_PATH ? "売上" : pathname === HOST_SETTINGS_PATH ? "設定" : "アカウント"}</span></div></header>;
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
                  href={withProvider(item.href, providerId)}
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
