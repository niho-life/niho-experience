import type { Metadata } from "next";
import Link from "next/link";
import { AccountAvatar, HostPageBody } from "@/components/host/ui";
import { HostIcon } from "@/components/host/HostIcon";
import { consoleButtonClass } from "@/components/host/host-ui";
import { HostMenuReviewBadge } from "@/components/host/HostBadges";
import { HostMenuActionBar, HostMenuProviderHeading } from "@/components/host/HostNav";
import { hostPageContext } from "@/host/data";
import { addHostState, providerRoleLabel } from "@/lib/host/providers";
import { config } from "@/lib/config";
import { resolveCalendarContext } from "@/lib/experience/calendar-actor";
import { providerHostBioRepository } from "@/lib/experience/store-server";
import { HOST_PROVIDER_OWNER_LIMIT } from "@niho-experience/experience-store";
import { hostSupportPath, HOST_ACCOUNT_PATH, HOST_LOGOUT_PATH, HOST_PROFILE_PATH, HOST_REVIEWS_PATH, HOST_SALES_PATH, HOST_SETTINGS_PATH, HOST_START_PATH, withProvider } from "@/lib/host/routes";
import { isHostSupportSettingsEnabled, isHostSupportSettingsPreview } from "@/lib/host/support-settings-server";

export const metadata: Metadata = { title: "メニュー" };
type SearchParams = Record<string, string | string[] | undefined>;
const MENU_ROW = "grid min-h-14 w-full grid-cols-[24px_minmax(0,1fr)_18px] items-center gap-4 rounded-md text-left text-base font-normal hover:bg-sand";
const TRAVELER_SITE_PATH = "/experiences";
const CONTACT_HREF = `mailto:info@niho.life?subject=${encodeURIComponent("NIHO Travel ホスト")}`;
const TILE = "flex min-h-28 flex-col rounded-[22px] border border-line p-4 text-base font-bold shadow-sm hover:bg-sand";

export default async function HostMenuPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const context = await hostPageContext(query);
  if (!context) return null;
  const { providers, session } = context;
  const calendar = await resolveCalendarContext({ providerId: query.providerId });
  const operator = calendar?.choice?.kind === "OPERATOR" ? calendar.choice : null;
  const provider = operator ? null : context.provider;
  const providerId = operator?.id ?? provider?.id ?? null;
  const missing = calendar?.providerNotFound ?? context.providerNotFound;
  const account = { displayName: session.displayName, iconUrl: session.iconUrl };
  const owner = provider?.memberRole === "OWNER";
  const role = provider && !provider.singleMember ? providerRoleLabel(provider.memberRole) : null;
  const addHost = addHostState(providers, { enabled: config.hostSelfRegistrationEnabled && session.kind === "experience", limit: HOST_PROVIDER_OWNER_LIMIT });
  const canReadProfile = owner && !missing && config.experienceHostPublicationApiEnabled && config.apiMode === "http";
  const bio = canReadProfile ? await providerHostBioRepository()?.getConsoleOverview({ providerId: provider.id, actorId: provider.actorId }).catch(() => null) : null;
  const href = (path: string) => withProvider(path, context.linkProviderId);
  const showSettings = Boolean(provider || operator?.screens?.includes(HOST_SETTINGS_PATH));
  const showWriter = config.nihoWriterEnabled && (owner || providers.some((item) => item.memberRole === "OWNER") || !providerId);
  const showSupportSettings = !provider && (isHostSupportSettingsEnabled() || isHostSupportSettingsPreview());

  return (
    <HostPageBody className="relative max-md:pt-0">
      <HostMenuActionBar title={operator?.displayName ?? provider?.displayName ?? "メニュー"}>
        <Link href={href(HOST_ACCOUNT_PATH)} aria-label="アカウントを開く" className="grid size-11 shrink-0 place-items-center rounded-full bg-[#f2f2ef]">
          <AccountAvatar account={account} className="size-10" />
        </Link>
      </HostMenuActionBar>
      <div data-host-menu-title className="mb-5">
        {providerId ? <>
          <h1 className="sr-only font-sans font-bold">メニュー</h1>
          <HostMenuProviderHeading providerId={providerId} addHost={provider ? { state: addHost, limit: HOST_PROVIDER_OWNER_LIMIT } : undefined} />
          {role ? <p className="mt-1 ml-[58px] text-sm text-muted">{role}</p> : null}
        </> : <h1 className="text-[2rem] leading-tight font-bold md:text-[1.625rem]">メニュー</h1>}
      </div>
      {missing ? <p role="alert" className="mb-4 rounded-2xl bg-warn-pale px-4 py-3 text-warn">指定されたホストを開けませんでした。</p> : null}
      {!providerId && config.hostSelfRegistrationEnabled ? <section className="mb-5 rounded-[22px] bg-sand p-5">
        <h2 className="text-lg font-bold">体験のホストになる</h2>
        <a href={HOST_START_PATH} className={`${consoleButtonClass("primary", "lg")} mt-4`}>はじめる</a>
      </section> : null}
      {bio?.state.bioJa === null ? <section aria-labelledby="menu-profile" className="mb-5 flex flex-wrap items-center gap-3 rounded-[22px] bg-sand px-4 py-4">
        <div className="min-w-0 flex-[1_1_170px]">
          <h2 id="menu-profile" className="font-bold">ホストの紹介文を書きませんか</h2>
          <p className="mt-1 text-sm text-ink-soft">体験ページで、どんな人が迎えてくれるか伝えられます。</p>
        </div>
        <Link href={`${href(HOST_PROFILE_PATH)}#host-bio`} className={consoleButtonClass("secondary", "sm")}>紹介文を書く</Link>
      </section> : null}
      {owner ? <div className="grid grid-cols-2 gap-3">
        <Link href={href(HOST_SALES_PATH)} className={TILE}><HostIcon name="sales" outline className="size-8 text-moss" /><span className="mt-auto">売上</span></Link>
        <Link href={href(HOST_REVIEWS_PATH)} className={TILE}><HostIcon name="experiences" outline className="size-8 text-moss" /><span className="mt-auto flex flex-wrap items-center gap-1">レビュー<HostMenuReviewBadge /></span></Link>
      </div> : null}
      <nav aria-label="メニューの項目" className="mt-5">
        {showSettings ? <Link href={href(HOST_SETTINGS_PATH)} className={MENU_ROW}><HostIcon name="settings" outline /><span>ホストの設定</span><HostIcon name="chevronRight" /></Link> : null}
        <Link href={href(HOST_ACCOUNT_PATH)} className={MENU_ROW}><HostIcon name="providers" outline /><span>アカウント</span><HostIcon name="chevronRight" /></Link>
        {showSupportSettings ? <Link href={hostSupportPath()} className={MENU_ROW}><HostIcon name="settings" outline /><span>NIHOサポート設定</span><HostIcon name="chevronRight" /></Link> : null}
        {showWriter ? <Link href="/write" className={MENU_ROW}><HostIcon name="article" outline /><span>記事を書く</span><HostIcon name="chevronRight" /></Link> : null}
        <a href={CONTACT_HREF} className={MENU_ROW}><HostIcon name="messages" outline /><span>NIHO に問い合わせ</span><HostIcon name="external" /></a>
      </nav>
      <form method="post" action={HOST_LOGOUT_PATH} data-niho-navigation-form className={`mt-2 border-t border-line pt-2 ${operator ? "" : "pb-24"}`}>
        <button type="submit" className={MENU_ROW}><HostIcon name="external" outline /><span>ログアウト</span></button>
      </form>
      {operator ? null : <a href={TRAVELER_SITE_PATH} className={`fixed left-1/2 z-10 flex h-11 -translate-x-1/2 items-center gap-2 rounded-full bg-ink px-6 font-medium whitespace-nowrap text-white shadow-lg md:bottom-6 ${providerId ? "bottom-[calc(var(--host-tabbar)+10px)]" : "bottom-[max(14px,env(safe-area-inset-bottom))]"}`}><HostIcon name="external" outline className="size-5" />体験サイトへ</a>}
    </HostPageBody>
  );
}
