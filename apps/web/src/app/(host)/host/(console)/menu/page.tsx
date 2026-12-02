import type { Metadata } from "next";
import Link from "next/link";
import { AccountAvatar, HostPageBody } from "@/components/host/ui";
import { HostContactLink } from "@/components/host/HostContactLink";
import { HostIcon } from "@/components/host/HostIcon";
import { consoleButtonClass } from "@/components/host/host-ui";
import { HostMenuReviewBadge } from "@/components/host/HostBadges";
import { HostMenuProviderHeading } from "@/components/host/HostNav";
import { hostPageContext } from "@/host/data";
import { accountLabel } from "@/lib/host/account-display";
import { hostAccountDisplay } from "@/lib/host/account-display-server";
import { addHostState, providerRoleLabel } from "@/lib/host/providers";
import { config } from "@/lib/config";
import { resolveCalendarContext } from "@/lib/experience/calendar-actor";
import { providerHostBioRepository } from "@/lib/experience/store-server";
import { HOST_PROVIDER_OWNER_LIMIT } from "@niho-experience/experience-store";
import { hostSupportPath, HOST_ACCOUNT_PATH, HOST_ANALYTICS_PATH, HOST_LOGOUT_PATH, HOST_PROFILE_PATH, HOST_REVIEWS_PATH, HOST_SALES_PATH, HOST_SETTINGS_PATH, HOST_START_PATH, HOST_TRAVELER_SITE_PATH } from "@/lib/host/routes";
import { hostReviewsUnavailable } from "@/host/reviews-availability";
import { WRITE_PATH, writeEntryPath, writeEntryRoleAllowed } from "@/lib/write/entry";
import { isHostSupportSettingsEnabled, isHostSupportSettingsPreview } from "@/lib/host/support-settings-server";
import { withShownHost } from "@/host/shown-host";

export const metadata: Metadata = { title: "メニュー" };
type SearchParams = Record<string, string | string[] | undefined>;
const MENU_ROW = "grid min-h-14 w-full grid-cols-[24px_minmax(0,1fr)_18px] items-center gap-4 rounded-md text-left text-nav  hover:bg-sand";
const TILE = "flex min-h-28 flex-col rounded-[22px] border border-line p-4 text-body  shadow-sm hover:bg-sand";

async function HostMenuPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const context = await hostPageContext(query);
  if (!context) return null;
  const { providers, session } = context;
  const calendar = await resolveCalendarContext({ providerId: query.providerId });
  const operator = calendar?.choice?.kind === "OPERATOR" ? calendar.choice : null;
  const provider = operator ? null : context.provider;
  const providerId = operator?.id ?? provider?.id ?? null;
  const missing = calendar?.providerNotFound ?? context.providerNotFound;
  const account = await hostAccountDisplay(session);
  const owner = provider?.memberRole === "OWNER";
  const role = provider && !provider.singleMember ? providerRoleLabel(provider.memberRole) : null;
  const addHost = addHostState(providers, { enabled: config.hostSelfRegistrationEnabled && session.kind === "experience", limit: HOST_PROVIDER_OWNER_LIMIT });
  const canReadProfile = owner && !missing && config.experienceHostPublicationApiEnabled && config.apiMode === "http";
  const bio = canReadProfile ? await providerHostBioRepository()?.getConsoleOverview({ providerId: provider.id, actorId: provider.actorId }).catch(() => null) : null;
  const showSettings = Boolean(provider || operator?.screens?.includes(HOST_SETTINGS_PATH));
  const showWriter = Boolean(writeEntryPath(config)) && !operator && writeEntryRoleAllowed(provider?.memberRole);
  const showSupportSettings = !provider && (isHostSupportSettingsEnabled() || isHostSupportSettingsPreview());
  const showReviews = owner && !hostReviewsUnavailable();
  const tiles = (owner ? 1 : 0) + (showReviews ? 1 : 0) + 1;

  return (
    <HostPageBody>
      <div className="mb-5">
        {providerId ? <>
          <h1 className="text-title sr-only font-sans ">メニュー</h1>
          <HostMenuProviderHeading providerId={providerId} addHost={provider ? { state: addHost, limit: HOST_PROVIDER_OWNER_LIMIT } : undefined} />
          {role ? <p className="mt-1 ml-[58px] text-body text-muted">{role}</p> : null}
        </> : <h1 className="text-title   ">メニュー</h1>}
      </div>
      {missing ? <p role="alert" className="mb-4 rounded-2xl bg-warn-pale px-4 py-3 text-warn">指定されたホストを開けませんでした。</p> : null}
      {!providerId && config.hostSelfRegistrationEnabled ? <section className="mb-5 rounded-[22px] bg-sand p-5">
        <h2 className="text-section ">体験のホストになる</h2>
        <a href={HOST_START_PATH} className={`${consoleButtonClass("primary", "lg")} mt-4`}>はじめる</a>
      </section> : null}
      {bio?.state.bioJa === null ? <section aria-labelledby="menu-profile" className="mb-5 flex flex-wrap items-center gap-3 rounded-[22px] bg-sand px-4 py-4">
        <div className="min-w-0 flex-[1_1_170px]">
          <h2 id="menu-profile" className="text-section ">ホストの紹介文を書きませんか</h2>
          <p className="mt-1 text-body text-muted">体験ページで、どんな人が迎えてくれるか伝えられます。</p>
        </div>
        <Link href={`${HOST_PROFILE_PATH}#host-bio`} className={consoleButtonClass("secondary", "sm")}>紹介文を書く</Link>
      </section> : null}
      {provider ? <div className={`grid gap-3 ${tiles === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
        {owner ? <Link href={HOST_SALES_PATH} className={TILE}><HostIcon name="sales" outline className="size-8 text-moss" /><span className="mt-auto">売上</span></Link> : null}
        {showReviews ? <Link href={HOST_REVIEWS_PATH} className={TILE}><HostIcon name="reviews" outline className="size-8 text-moss" /><span className="mt-auto flex flex-wrap items-center gap-1">レビュー<HostMenuReviewBadge /></span></Link> : null}
        {/* 分析 (#946): the OWNER and every member; the PC header has it after メッセージ. */}
        <Link href={HOST_ANALYTICS_PATH} className={TILE}><HostIcon name="analytics" outline className="size-8 text-moss" /><span className="mt-auto">分析</span></Link>
      </div> : null}
      {showSettings || showSupportSettings || showWriter ? <nav aria-label="メニューの項目" className="mt-5">
        {showSettings ? <Link href={HOST_SETTINGS_PATH} className={MENU_ROW}><HostIcon name="settings" outline /><span>設定</span><HostIcon name="chevronRight" outline /></Link> : null}
        {showSupportSettings ? <Link href={hostSupportPath()} className={MENU_ROW}><HostIcon name="settings" outline /><span>NIHOサポート設定</span><HostIcon name="chevronRight" outline /></Link> : null}
        {showWriter ? <Link href={WRITE_PATH} className={MENU_ROW}><HostIcon name="article" outline /><span>記事</span><HostIcon name="chevronRight" outline /></Link> : null}
      </nav> : null}
      <section aria-labelledby="menu-account" className="mt-5 border-t border-line pt-4">
        <h2 id="menu-account" className="mb-1 text-section  text-ink">あなた</h2>
        <Link href={HOST_ACCOUNT_PATH} className={MENU_ROW}>
          <AccountAvatar account={account} className="size-7 text-action-sm" />
          <span className="text-action min-w-0 ">
            <span className="block truncate">{accountLabel(account)}</span>
            {account.displayName ? <span className="block text-action-sm text-muted">アカウント</span> : null}
          </span>
          <HostIcon name="chevronRight" outline />
        </Link>
        {operator ? null : <a href={HOST_TRAVELER_SITE_PATH} className={MENU_ROW}><HostIcon name="experiences" outline /><span>体験サイトを見る</span><HostIcon name="external" outline /></a>}
        <a href={config.nihoWebOrigin} className={MENU_ROW}><HostIcon name="home" outline /><span>NIHO アプリ</span><HostIcon name="external" outline /></a>
        <HostContactLink className={MENU_ROW}><HostIcon name="messages" outline /><span>ヘルプ・問い合わせ</span><HostIcon name="external" outline /></HostContactLink>
      </section>
      <form method="post" action={HOST_LOGOUT_PATH} data-niho-navigation-form className="mt-2 border-t border-line pt-2">
        <button type="submit" className={MENU_ROW}><HostIcon name="external" outline /><span>ログアウト</span></button>
      </form>
    </HostPageBody>
  );
}

// The frame takes its host from the page it is around (#964).
export default withShownHost(HostMenuPage);
