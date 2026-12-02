import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { FieldRow, FieldSection } from "@/components/host/fields";
import { AccountPanel } from "@/components/host/HostAccountPanel";
import { HostNotificationAddress } from "@/components/host/HostNotificationAddress";
import { HostRegisterPrompt } from "@/components/host/HostRegisterPrompt";
import { HostSettingsForm } from "@/components/host/HostSettingsForm";
import { HostStandaloneTranslateSetting } from "@/components/host/HostStandaloneTranslateSetting";
import type { HostSettingsSection } from "@/lib/host/settings-navigation";
import { HostSettingsIndex } from "@/components/host/HostSettingsIndex";
import { HostSupportSettingsPanel } from "@/components/host/HostSupportSettingsPanel";
import { HostSalesPlans } from "@/components/host/HostSalesPlans";
import { HostPayoutAccountPanel } from "@/components/host/HostPayoutAccountPanel";
import { HostArticleLinksPanel } from "@/components/host/HostArticleLinksPanel";
import { HostEmptyState } from "@/components/host/HostEmptyState";
import { HostNotice } from "@/components/host/HostNotice";
import { HostReload } from "@/components/host/HostReload";
import { HostSettingsDefaultItem } from "@/components/host/HostSettingsDefaultItem";
import { HostSettingsFrame } from "@/components/host/HostSettingsFrame";
import { HostPageBody, PageHead } from "@/components/host/ui";
import { loadHostCalendar } from "@/host/calendar-server";
import { hostPageContext, loadHostConsoleData, loadHostPayout, type HostPayoutData } from "@/host/data";
import { hostPayoutLoadOf, PAYOUT_CONSENT_OUTCOMES, payoutConsentOutcomeOrNull, type ExperiencePayoutLoad } from "@/host/payout-account";
import { loadExperiencePayout } from "@/host/payout-account-server";
import { NOTIFICATION_ADDRESS_TEXT } from "@/host/notification-address";
import { loadNotificationAddress } from "@/host/notification-address-server";
import { NOTIFICATION_EMAIL_LABEL, NOTIFICATION_SETTINGS_TITLE, NOTIFICATION_TYPES_LABEL } from "@/host/notifications";
import { config } from "@/lib/config";
import { resolveCalendarContext } from "@/lib/experience/calendar-actor";
import { hostAccountDisplay } from "@/lib/host/account-display-server";
import { HOST_ACCOUNT_PATH, HOST_PROFILE_PATH, HOST_SETTINGS_PATH, withProvider, withQuery } from "@/lib/host/routes";
import { hostSettingsDefaultItem, hostSettingsFrameGroups, type HostSettingsFrameKey } from "@/lib/host/settings-frame";
import { HOST_SETTINGS_SECTION_TITLES, hostSettingsForwardPath, hostSettingsSectionOrNull, hostSettingsSectionPath } from "@/lib/host/settings-navigation";
import type { HostSession } from "@/lib/host/session";
import { isHostMock } from "@/lib/host/server";
import { nihoIdOrNull } from "@/lib/host/providers";
import { hostTeamMode } from "@/lib/host/team-mode-server";
import { translateRoomsEnabled } from "@/lib/host/translate-rooms-server";
import { loadStandaloneTranslationSetting } from "@/host/standalone-translation-settings-server";
import { loadHostSalesContext } from "@/host/sales-context-server";

export const metadata: Metadata = { title: "設定" };

type SearchParams = Record<string, string | string[] | undefined>;

/** Stripe's way back to this page (`?connect=`), as NIHO sets it for the account page's return and refresh URLs. */
function connectStep(value: string | string[] | undefined): "return" | "refresh" | null {
  return value === "return" || value === "refresh" ? value : null;
}

/** The left list's item for a `?section=` screen (the sections that are not in the list, 設定 itself, have none). */
const FRAME_KEY: Readonly<Partial<Record<HostSettingsSection, HostSettingsFrameKey>>> = {
  payout: "payout",
  calendar: "calendar",
  notifications: "notifications",
  articles: "articles",
  sales: "sales",
  translation: "translation",
};

/**
 * 設定 for a product operator (#194, docs/product-operators.md): no provider settings, only where this site's emails go
 * (the OTA bookings of their products come to them) and the account. Only while this site emails hosts.
 */
async function OperatorSettings({ providerId, session }: { providerId: string; session: HostSession }) {
  const load = await loadNotificationAddress(providerId);
  return (
    <HostPageBody>
      <PageHead title="設定" />
      <FieldSection id="settings-notification" title={NOTIFICATION_SETTINGS_TITLE}>
        <FieldRow label={NOTIFICATION_EMAIL_LABEL} labelId="settings-notification-to">
          {load.status === "live" ? (
            <HostNotificationAddress providerId={providerId} initial={load.address} labelId="settings-notification-to" />
          ) : (
            <p role="alert" className="flex min-h-10 items-center text-danger">{NOTIFICATION_ADDRESS_TEXT.loadFailed}</p>
          )}
        </FieldRow>
        <FieldRow label={NOTIFICATION_TYPES_LABEL} labelId="settings-notification-items">
          <p className="flex min-h-10 items-center text-muted">担当の体験の、予約サイトでの新しい予約・取消・日時変更が届きます。</p>
        </FieldRow>
      </FieldSection>
      <div className="mt-3.5">
        <AccountPanel account={await hostAccountDisplay(session)} />
      </div>
    </HostPageBody>
  );
}

/** 受取口座 with Experience host accounts (ADR 0003 slice 3): Stripe and the OWNER's consent, never NIHO. */
async function loadAccountPayout(session: HostSession, provider: Parameters<typeof loadExperiencePayout>[1]): Promise<{ payout: HostPayoutData; experience: ExperiencePayoutLoad } | null> {
  if (session.kind !== "experience") return null;
  const experience = await loadExperiencePayout(session, provider);
  return { experience, payout: { load: hostPayoutLoadOf(experience), notice: null, redirectTo: null } };
}

/**
 * 設定 (mock v2): provider (and its review), payout account, calendar (#109),
 * notifications (#109). The person's own settings (login, address #194, this device) are /host/account and the team is
 * /host/members; their old `?section=` values forward there. `?connect=return` (back from Stripe's page) reads the account from Stripe
 * again first; `?connect=refresh` (its link expired) sends the host back to Stripe with a new one. With Experience host
 * accounts 受取口座 is the account Admin/ops registered, read from Stripe, with the OWNER's consent (`?payout=` after its
 * form says what happened).
 */
export default async function HostSettingsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  // 設定 › チーム / この端末 / ログイン情報 moved (old bookmarks, and the fragments of the old sections, land here first).
  const forwardTo = query.section === "provider" && !isHostMock()
    ? withProvider(HOST_PROFILE_PATH, nihoIdOrNull(query.providerId))
    : hostSettingsForwardPath(query);
  if (forwardTo) redirect(forwardTo);
  const context = await hostPageContext(query);
  if (!context) return null;
  const { session, provider, providerNotFound } = context;
  if (!provider) {
    // A product operator (#194): their own address for this site's emails, while it sends them.
    const calendar = config.hostMailEnabled ? await resolveCalendarContext(query) : null;
    if (calendar?.choice?.kind === "OPERATOR") return <OperatorSettings providerId={calendar.choice.id} session={session} />;
    return <HostRegisterPrompt title="設定" providerNotFound={context.providerNotFound} />;
  }
  // Stripe's way back belongs to the provider it names, never to the one shown in its place.
  const connect = providerNotFound ? null : connectStep(query.connect);
  const payoutOutcome = providerNotFound ? null : payoutConsentOutcomeOrNull(query.payout);
  const requestedSection = connect || payoutOutcome ? "payout" : hostSettingsSectionOrNull(query.section);
  // A host that could not be opened (the address names one the person does not have) must not lead, by way of ?section=support or ?section=sales, to
  // another host's sales plans and agreement without a word: the overview and its notice instead (#868).
  const section = providerNotFound && (requestedSection === "support" || requestedSection === "sales") ? null : requestedSection;
  // `?section=support` was NIHOサポート (the earlier contract's agreement, #868): it is 売り方 now (#940), where that agreement sits folded while the host
  // still has such a sale. The owner goes there, another role (which has no such entry) to the overview, keeping the host.
  if (section === "support") redirect(provider.memberRole === "OWNER" ? hostSettingsSectionPath(provider.id, "sales") : withProvider(HOST_SETTINGS_PATH, provider.id));
  const missingNotice = providerNotFound ? <div className="mb-6"><HostNotice tone="warn">指定されたホストを開けませんでした。利用できる設定を表示しています。</HostNotice></div> : null;
  /** Each screen sits in the two panes (#844): the left list from `lg`, the way back below it. `back="link"`: the shell draws its own header above a settings screen. */
  const framed = (current: HostSettingsFrameKey | null, body: ReactNode, options: { heading?: "h1" | "p"; back?: "link" | false } = {}) => (
    <HostSettingsFrame providerId={provider.id} providerName={provider.displayName} role={provider.memberRole} current={current} heading={options.heading} back={options.back ?? "link"}>{body}</HostSettingsFrame>
  );
  const standaloneTranslation = (!section || section === "translation") && provider.memberRole === "OWNER" && translateRoomsEnabled()
    ? await loadStandaloneTranslationSetting(provider)
    : null;
  if (!section) {
    // From `lg` the left list is the overview and the page moves on to the first item that reads nothing from outside (HostSettingsDefaultItem; a Stripe
    // or Google screen is never opened by itself, and a host that could not be opened keeps its notice in view). Below `lg` the cards are the overview, as before, and they stay mounted so an old #settings-* hash still forwards.
    const articlesEnabled = config.hostArticleLinksEnabled || config.nihoWriterEnabled;
    const firstItem = hostSettingsDefaultItem(hostSettingsFrameGroups({ providerId: provider.id, role: provider.memberRole, articlesEnabled, translationEntry: standaloneTranslation !== null, membersEnabled: hostTeamMode(session) !== "off" }));
    return framed(null, <>
      {firstItem && !providerNotFound ? <HostSettingsDefaultItem href={firstItem.href} /> : null}
      <div className="lg:hidden">
        <HostPageBody>
          <PageHead title="設定" />
          <p className="-mt-1.5 mb-3.5 text-muted md:mb-[18px]">
            <strong>{provider.displayName}</strong>・このホストのメンバー全員に共通です
          </p>
          {missingNotice}
          <HostSettingsIndex
            key={provider.id}
            providerId={provider.id}
            role={provider.memberRole}
            articlesEnabled={articlesEnabled}
            standaloneTranslation={standaloneTranslation}
            membersEnabled={hostTeamMode(session) !== "off"}
          />
          <p className="mt-6 border-t border-line pt-4 text-body text-muted">
            通知の届け先やこの端末など、あなた個人の設定は「<Link href={withProvider(HOST_ACCOUNT_PATH, provider.id)} className="text-action inline-flex min-h-6 items-center  text-moss underline underline-offset-4">アカウント</Link>」にあります。
          </p>
        </HostPageBody>
      </div>
      <div className="hidden lg:block">
        <HostPageBody width="form">
          {missingNotice}
          <HostEmptyState title="左から項目を選んでください" text="プロフィール、受取口座、通知など、このホストの設定をここに開きます。" />
        </HostPageBody>
      </div>
    </>, { heading: "h1", back: false });
  }
  if (section === "sales") {
    // 売り方 (#940): which sales plan each experience is on, and the way to its 販売プラン. Changing a plan is the OWNER's (as NIHOサポート was): another
    // role goes to the overview, as it did from NIHOサポート.
    if (provider.memberRole !== "OWNER") redirect(withProvider(HOST_SETTINGS_PATH, provider.id));
    const salesContext = await loadHostSalesContext(provider.id);
    return framed("sales", (
      <HostPageBody width="form">
        <PageHead title={HOST_SETTINGS_SECTION_TITLES.sales} />
        <HostSalesPlans key={provider.id} providerId={provider.id} displayName={provider.displayName} legacy={salesContext ? salesContext.legacySupportContract : null} />
      </HostPageBody>
    ));
  }
  if (section === "translation") {
    if (!standaloneTranslation) redirect(withProvider(HOST_SETTINGS_PATH, provider.id));
    return framed("translation", (
      <HostPageBody width="form">
        <PageHead title={HOST_SETTINGS_SECTION_TITLES.translation} />
        {missingNotice}
        <div id="settings-advanced">
          {standaloneTranslation.status === "live" ? (
            <HostStandaloneTranslateSetting key={provider.id} providerId={provider.id} initialEnabled={standaloneTranslation.enabled} />
          ) : (
            <HostReload href={withQuery(HOST_SETTINGS_PATH, { providerId: provider.id, section: "translation" })}>同時通訳の設定を読み込めませんでした。</HostReload>
          )}
        </div>
      </HostPageBody>
    ));
  }
  // 記事連携 is the OWNER's, and only while this site offers it: another role or a closed flag lands on the overview, not on an empty page (#868).
  if (section === "articles" && !(provider.memberRole === "OWNER" && (config.hostArticleLinksEnabled || config.nihoWriterEnabled))) redirect(withProvider(HOST_SETTINGS_PATH, provider.id));
  const accountPayout = await loadAccountPayout(session, provider);
  const [{ settings, googleConnection }, payout, liveCalendar] = await Promise.all([
    loadHostConsoleData(provider, { notifications: true }),
    accountPayout ? accountPayout.payout : loadHostPayout(provider, { connect }),
    // カレンダー in http mode (#109): the OWNER's Google connection and bookings feed.
    isHostMock() ? null : loadHostCalendar(provider, { feed: true }),
  ]);
  if (payout.redirectTo) redirect(payout.redirectTo);
  // 受取口座 leads with the block of the sales plan the host chose (#891 9); not known keeps both open.
  const payoutSales = accountPayout && provider.memberRole === "OWNER" && (section === "payout" || section === "all") ? await loadHostSalesContext(provider.id) : null;
  const payoutPanel = accountPayout
    ? <HostPayoutAccountPanel providerId={provider.id} load={accountPayout.experience} notice={payoutOutcome ? PAYOUT_CONSENT_OUTCOMES[payoutOutcome] : null} standalone={section === "payout"} plans={payoutSales?.plans ?? null} />
    : undefined;
  // Provider-wide only: the person's own settings (login, device, address) are at /host/account, the team at /host/members.
  const showAccountSection = (part: HostSettingsSection) => section === "all" || section === part;
  const accountContent = <div className="grid gap-3.5">
    {showAccountSection("articles") && provider.memberRole === "OWNER" && (config.hostArticleLinksEnabled || config.nihoWriterEnabled) ? <HostArticleLinksPanel providerId={provider.id} standalone={section === "articles"} accountSwitch={config.hostAccountsEnabled && config.hostNihoLoginEnabled && config.nihoLoginPromptEnabled} /> : null}
    {showAccountSection("support") ? <HostSupportSettingsPanel providerId={provider.id} role={provider.memberRole} preview={isHostMock()} /> : null}
  </div>;

  return framed(FRAME_KEY[section] ?? null, (
    <HostPageBody width="form">
      <PageHead title={section === "all" ? "設定" : HOST_SETTINGS_SECTION_TITLES[section]} />
      {/* A confirmed departure starts from that provider and section's saved values. */}
      {missingNotice}
      <HostSettingsForm
        key={`${provider.id}/${section}`}
        section={section}
        providerId={provider.id}
        role={provider.memberRole}
        settings={settings}
        payout={payout.load}
        connectNotice={payout.notice}
        googleConnection={googleConnection}
        liveCalendar={liveCalendar}
        preview={isHostMock()}
        payoutPanel={payoutPanel}
        account={accountContent}
      />
    </HostPageBody>
  ));
}
