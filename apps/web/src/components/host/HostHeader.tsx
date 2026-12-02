"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type MouseEvent as ReactMouseEvent } from "react";
import { BrandWordmark } from "@niho/experience-presentation/v1";
import { isHostNavActive } from "@/host/nav";
import { accountLabel } from "@/lib/host/account-display";
import { selectProvider, type HostConsoleChoice } from "@/lib/host/providers";
import { HOST_ACCOUNT_PATH, HOST_CALENDAR_PATH, HOST_HOME_PATH, HOST_LOGOUT_PATH, HOST_MENU_PATH, HOST_MESSAGES_PATH, HOST_REVIEWS_PATH, HOST_SALES_PATH, HOST_SETTINGS_PATH, HOST_TRAVELER_SITE_PATH, withProvider } from "@/lib/host/routes";
import { HostAddHost } from "./HostAddHost";
import { useHostBadges, HostMenuReviewBadge } from "./HostBadges";
import { HostContactLink } from "./HostContactLink";
import { HostIcon, type HostIconName } from "./HostIcon";
import { hostHeaderMenuForChoice, hostHeaderNavForChoice, NAV_ICONS, NAV_LABEL, ProviderLinks, useDetailsMenu, type HostAddHostOption } from "./HostNav";
import { useProviderId } from "./HostSelectedProvider";
import { AccountAvatar, InitialAvatar, type HostAccount } from "./ui";

/** The header menu's rows (mock host-airy-v1 Menu.html): 48px (the whole menu fits a 671px window), a 22px icon, one label. */
const MENU_ROW = "flex min-h-12 w-full items-center gap-5 rounded-2xl px-4 text-left text-label text-ink hover:bg-sand aria-[current=page]:bg-sand";
const MENU_GROUP_LABEL = "px-4 pt-1 pb-0.5 text-meta text-muted";
const MENU_DIVIDER = "mx-4 my-2 border-0 border-t border-line";

export interface HostHeaderProps {
  account: HostAccount;
  providers: readonly HostConsoleChoice[];
  nihoAppUrl: string;
  writePath?: string;
  addHost?: HostAddHostOption;
  /** The server says レビュー is not ready (準備中): the entry is not shown at all. */
  reviewsUnavailable?: boolean;
    /** `/write` (#845): the host the page is about (an article's host); else the first host. */
  providerIdOverride?: string;
  /**
   * `/write` (#845, #964): the page is outside the console, which keeps its chosen host in a cookie `/write` does not see. The links
   * into the console name the host this header shows (`?providerId=`, which the console keeps chosen), so they open that host.
   */
  outsideConsole?: boolean;
  /** `/write` (#845): a person with no host who may write articles. 記事 joins the menu and the brand leads to `writePath`. */
  articleOnly?: boolean;
  /** `/write` (#845): sees every click inside the header before it acts, so an editor can ask before leaving unsaved input. */
  onClickCapture?: (event: ReactMouseEvent<HTMLElement>) => void;
}

/**
 * The PC header (md and up, 72px, #837): the brand on the left, the daily screens in the middle, the traveler site and the
 * host's menu on the right. Phones keep the dock; this stays out of the way below md.
 */
export function HostHeader({ account, providers, nihoAppUrl, writePath, addHost, reviewsUnavailable = false, providerIdOverride, outsideConsole = false, articleOnly = false, onClickCapture }: HostHeaderProps) {
  const pathname = usePathname();
  const routeProviderId = useProviderId();
  const providerId = providerIdOverride ?? routeProviderId;
  const badges = useHostBadges();
  const { provider: current } = selectProvider(providers, providerId);
  // Inside the console the host stays chosen without the URL (#964); only `/write` names it, the one this header shows, on the way back.
  const href = (path: string) => outsideConsole ? withProvider(path, current?.id) : path;
  const daily = hostHeaderNavForChoice(current);
  const writerOnly = articleOnly && !current && Boolean(writePath);
  const attention = (href: string) => href === "/host/bookings" ? badges?.bookings.attention === true : href === HOST_MESSAGES_PATH ? badges?.messages.attention === true : false;
  return (
    <header data-host-header onClickCapture={onClickCapture} className="sticky top-0 z-30 hidden h-[72px] shrink-0 border-b border-line bg-canvas md:block">
      <div className="mx-auto flex h-full items-center gap-6 px-6 xl:grid xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] xl:gap-10 xl:px-12">
        <Link href={writerOnly ? writePath! : href(current?.kind === "OPERATOR" ? HOST_CALENDAR_PATH : HOST_HOME_PATH)} className="flex shrink-0 items-center rounded-lg xl:justify-self-start">
          <BrandWordmark size="header" />
        </Link>
        {daily.length > 0 ? (
          <nav aria-label={NAV_LABEL} className="flex h-full flex-1 justify-center gap-6 xl:flex-none xl:gap-10">
            {daily.map((item) => {
              const active = isHostNavActive(pathname, item.href);
              const dot = attention(item.href);
              return (
                <Link
                  key={item.href}
                  href={href(item.href)}
                  aria-current={active ? "page" : undefined}
                  aria-label={dot ? `${item.label}、未対応あり` : undefined}
                  className={`relative flex h-full items-center whitespace-nowrap text-label hover:text-ink ${active ? "text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-ink" : "text-muted"}`}
                >
                  <span className="relative">
                    {item.label}
                    {dot ? <span aria-hidden="true" data-host-header-dot className="absolute -top-1 -right-3 size-2 rounded-full bg-moss" /> : null}
                  </span>
                </Link>
              );
            })}
          </nav>
        ) : <span className="flex-1" />}
        <div className="flex min-w-0 items-center justify-end gap-6 xl:justify-self-end">
          {current?.kind !== "OPERATOR" ? <a href={HOST_TRAVELER_SITE_PATH} className="hidden shrink-0 items-center text-label text-ink hover:underline lg:flex">体験サイトへ</a> : null}
          <HeaderMenu account={account} providers={providers} current={current} href={href} nihoAppUrl={nihoAppUrl} writePath={writePath} addHost={addHost} reviewsUnavailable={reviewsUnavailable} articleOnly={articleOnly} />
        </div>
      </div>
    </header>
  );
}

function MenuIcon({ name }: { name: HostIconName }) {
  return <HostIcon name={name} outline className="size-[22px] text-ink" />;
}

function HeaderMenu({ account, providers, current, href, nihoAppUrl, writePath, addHost, reviewsUnavailable, articleOnly }: {
  account: HostAccount;
  providers: readonly HostConsoleChoice[];
  current: HostConsoleChoice | null | undefined;
  /** A console page's link from this header (HostHeader's `href`). */
  href: (path: string) => string;
  nihoAppUrl: string;
  writePath?: string;
  addHost?: HostAddHostOption;
  reviewsUnavailable: boolean;
  articleOnly: boolean;
}) {
  const pathname = usePathname();
  const badges = useHostBadges();
  const { menu, close } = useDetailsMenu();
  const [switching, setSwitching] = useState(false);
  const accountName = accountLabel(account);
  const name = current?.displayName ?? accountName;
  const here = hostHeaderMenuForChoice(current, { writePath, reviewsUnavailable, articleOnly });
  const attention = badges?.menu.attention === true;
  const addHostHere = current?.kind === "MEMBER" ? addHost : undefined;
  const switchable = Boolean(current) && !(providers.length === 1 && addHostHere?.state !== "available");
  const pageAt = (path: string) => isHostNavActive(pathname, path) ? "page" as const : undefined;
  const writerActive = pathname === "/write" || pathname.startsWith("/write/");
  const hasHostItems = Boolean(here.sales || here.reviews || here.writer || here.settings);
  const face = current ? <InitialAvatar name={current.displayName} className="size-9 text-label" /> : <AccountAvatar account={account} className="size-9 text-label" />;
  return (
    <details ref={menu} className="group relative min-w-0" onToggle={(event) => { if (!event.currentTarget.open) setSwitching(false); }}>
      <summary
        className="flex min-h-12 min-w-0 cursor-pointer list-none items-center gap-3 rounded-full border border-line-strong py-1 pr-4 pl-1 hover:shadow-[0_2px_12px_rgb(28_28_26/0.12)] group-open:shadow-[0_2px_12px_rgb(28_28_26/0.12)] [&::-webkit-details-marker]:hidden"
      >
        <span className="relative shrink-0">
          {face}
          {attention ? <span aria-hidden="true" data-host-header-dot className="absolute top-0 -right-0.5 size-2 rounded-full bg-moss ring-2 ring-canvas" /> : null}
        </span>
        <span className="min-w-0 max-w-[7.5rem] truncate text-label lg:max-w-[10rem]">{name}</span>
        <span className="sr-only">のメニュー{attention ? "、未対応あり" : ""}</span>
        <HostIcon name="menu" outline className="size-[18px] shrink-0" />
      </summary>
      <div role="group" aria-label="ホストとアカウントのメニュー" className="absolute top-[calc(100%+12px)] right-0 z-40 max-h-[calc(100dvh-var(--host-top,72px)-24px)] w-[384px] max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-[28px] bg-canvas p-3 shadow-[0_12px_56px_rgb(28_28_26/0.18)]">
        {current ? (
          <>
            {switchable ? (
              <button type="button" aria-expanded={switching} onClick={() => setSwitching((value) => !value)} className="flex w-full items-center gap-4 rounded-[20px] px-4 py-3 text-left hover:bg-sand">
                <InitialAvatar name={current.displayName} className="size-14 text-heading" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-heading">{current.displayName}</span>
                  <span className="block text-meta text-muted">ホストを切り替える</span>
                </span>
                <HostIcon name={switching ? "chevronUp" : "chevronRight"} outline className="size-[18px]" />
              </button>
            ) : (
              <div className="flex w-full items-center gap-4 px-4 py-3">
                <InitialAvatar name={current.displayName} className="size-14 text-heading" />
                <span className="block min-w-0 flex-1 truncate text-heading">{current.displayName}</span>
              </div>
            )}
            {switchable && switching ? (
              <div className="mx-2 mb-1 rounded-2xl border border-line p-1">
                <ProviderLinks providers={providers} currentId={current.id} onPick={close} />
                {addHostHere ? <HostAddHost {...addHostHere} /> : null}
              </div>
            ) : null}
            {hasHostItems ? (
              <>
                <hr className={MENU_DIVIDER} />
                <div role="group" aria-label="このホスト">
                  {here.sales ? <Link href={href(HOST_SALES_PATH)} onClick={close} aria-current={pageAt(HOST_SALES_PATH)} className={MENU_ROW}><MenuIcon name={NAV_ICONS[HOST_SALES_PATH]} /><span className="flex-1">売上</span></Link> : null}
                  {here.reviews ? <Link href={href(HOST_REVIEWS_PATH)} onClick={close} aria-current={pageAt(HOST_REVIEWS_PATH)} className={MENU_ROW}><MenuIcon name={NAV_ICONS[HOST_REVIEWS_PATH]} /><span className="flex-1">レビュー</span><HostMenuReviewBadge /></Link> : null}
                  {here.writer ? <Link href={writePath!} onClick={close} aria-current={writerActive ? "page" : undefined} className={MENU_ROW}><MenuIcon name="article" /><span className="flex-1">記事</span></Link> : null}
                  {here.settings ? <Link href={href(HOST_SETTINGS_PATH)} onClick={close} aria-current={pageAt(HOST_SETTINGS_PATH)} className={MENU_ROW}><MenuIcon name={NAV_ICONS[HOST_SETTINGS_PATH]} /><span className="flex-1">設定</span></Link> : null}
                </div>
              </>
            ) : null}
          </>
        ) : (
          <>
            {/* No host yet: 体験のホストになる and NIHO サポート設定 live on メニュー. A writer without a host (/write, #845) keeps 記事. */}
            {here.writer ? <Link href={writePath!} onClick={close} aria-current={writerActive ? "page" : undefined} className={MENU_ROW}><MenuIcon name="article" /><span className="flex-1">記事</span></Link> : null}
            <Link href={HOST_MENU_PATH} onClick={close} className={MENU_ROW}><MenuIcon name="menu" /><span className="flex-1">ホストを始める・サポート設定</span></Link>
          </>
        )}
        {current?.kind !== "OPERATOR" ? <a href={HOST_TRAVELER_SITE_PATH} onClick={close} className={`${MENU_ROW} lg:hidden`}><MenuIcon name="external" /><span className="flex-1">体験サイトへ</span></a> : null}
        <hr className={MENU_DIVIDER} />
        <div role="group" aria-label="あなた">
          <p className={MENU_GROUP_LABEL}>あなた</p>
          <Link href={href(HOST_ACCOUNT_PATH)} onClick={close} aria-current={pathname === HOST_ACCOUNT_PATH ? "page" : undefined} className={MENU_ROW}>
            {/* A face reads at 32px; the negative margin keeps the label in line with the 22px icons of the rows around it. */}
            <AccountAvatar account={account} className="-mx-[5px] size-8 text-label" />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{accountName}</span>
              {account.displayName ? <span className="block text-meta text-muted">アカウント</span> : null}
            </span>
          </Link>
          <a href={nihoAppUrl} onClick={close} className={MENU_ROW}><MenuIcon name="home" /><span className="flex-1">NIHO アプリ</span></a>
          <HostContactLink onClick={close} className={MENU_ROW}><MenuIcon name="messages" /><span className="flex-1">ヘルプ・問い合わせ</span></HostContactLink>
          <form method="post" action={HOST_LOGOUT_PATH} data-niho-navigation-form>
            <button type="submit" className={`${MENU_ROW} text-muted`}><span className="flex-1">ログアウト</span></button>
          </form>
        </div>
      </div>
    </details>
  );
}
