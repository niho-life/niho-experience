import type { Metadata } from "next";
import Link from "next/link";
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
import { HostPayoutAccountPanel } from "@/components/host/HostPayoutAccountPanel";
import { HostArticleLinksPanel } from "@/components/host/HostArticleLinksPanel";
import { HostIcon } from "@/components/host/HostIcon";
import { HostPageBody, PageHead } from "@/components/host/ui";
import { loadHostCalendar } from "@/host/calendar-server";
import { hostPageContext, loadHostConsoleData, loadHostPayout, type HostPayoutData } from "@/host/data";
import { hostPayoutLoadOf, PAYOUT_CONSENT_OUTCOMES, payoutConsentOutcomeOrNull, type ExperiencePayoutLoad } from "@/host/payout-account";
import { loadExperiencePayout } from "@/host/payout-account-server";
import { NOTIFICATION_ADDRESS_TEXT, previewNotificationAddress } from "@/host/notification-address";
import { loadNotificationAddress } from "@/host/notification-address-server";
import { NOTIFICATION_EMAIL_LABEL, NOTIFICATION_SETTINGS_TITLE, NOTIFICATION_TYPES_LABEL } from "@/host/notifications";
import { config } from "@/lib/config";
import { resolveCalendarContext } from "@/lib/experience/calendar-actor";
import { HOST_ACCOUNT_PATH, HOST_PROFILE_PATH, HOST_SETTINGS_PATH, withProvider } from "@/lib/host/routes";
import { HOST_SETTINGS_SECTION_TITLES, hostSettingsForwardPath, hostSettingsSectionOrNull } from "@/lib/host/settings-navigation";
import type { HostSession } from "@/lib/host/session";
import { isHostMock } from "@/lib/host/server";
import { nihoIdOrNull } from "@/lib/host/providers";
import { translateRoomsEnabled } from "@/lib/host/translate-rooms-server";
import { loadStandaloneTranslationSetting } from "@/host/standalone-translation-settings-server";

export const metadata: Metadata = { title: "設定" };

type SearchParams = Record<string, string | string[] | undefined>;

/** Stripe's way back to this page (`?connect=`), as NIHO sets it for the account page's return and refresh URLs. */
function connectStep(value: string | string[] | undefined): "return" | "refresh" | null {
  return value === "return" || value === "refresh" ? value : null;
}

function SettingsDetailHeading({ providerId, title }: { providerId: string; title: string }) {
  return (
    <>
      <nav aria-label="パンくずリスト" className="mb-1">
        <ol className="flex items-center gap-2 text-sm">
          <li><Link href={withProvider(HOST_SETTINGS_PATH, providerId)} className="inline-flex min-h-8 items-center font-bold text-moss underline underline-offset-4">設定</Link></li>
          <li aria-current="page" className="flex items-center gap-2 text-ink-soft"><HostIcon name="chevronRight" className="size-3" />{title}</li>
        </ol>
      </nav>
      <PageHead title={title} />
    </>
  );
}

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
          <p className="flex min-h-10 items-center text-ink-soft">担当の体験の、予約サイトでの新しい予約・取消・日時変更が届きます。</p>
        </FieldRow>
      </FieldSection>
      <div className="mt-3.5">
        <AccountPanel session={session} />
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
  const section = connect || payoutOutcome ? "payout" : hostSettingsSectionOrNull(query.section);
  const missingNotice = providerNotFound ? <p role="alert" className="mb-4 rounded-2xl bg-warn-pale px-4 py-3 text-warn">指定されたホストを開けませんでした。利用できる設定を表示しています。</p> : null;
  const standaloneTranslation = (!section || section === "translation") && provider.memberRole === "OWNER" && translateRoomsEnabled()
    ? await loadStandaloneTranslationSetting(provider)
    : null;
  if (!section) {
    return (
      <HostPageBody>
        <PageHead title="設定" />
        <p className="-mt-1.5 mb-3.5 text-ink-soft md:mb-[18px]">
          <strong>{provider.displayName}</strong>・このホストのメンバー全員に共通です
        </p>
        {missingNotice}
        <HostSettingsIndex
          key={provider.id}
          providerId={provider.id}
          role={provider.memberRole}
          articlesEnabled={config.hostArticleLinksEnabled || config.nihoWriterEnabled}
          standaloneTranslation={standaloneTranslation}
        />
        <p className="mt-6 border-t border-line pt-4 text-sm text-ink-soft">
          通知の届け先やこの端末など、あなた個人の設定は「<Link href={withProvider(HOST_ACCOUNT_PATH, provider.id)} className="inline-flex min-h-6 items-center font-bold text-moss underline underline-offset-4">アカウント</Link>」にあります。
        </p>
      </HostPageBody>
    );
  }
  if (section === "translation") {
    if (!standaloneTranslation) redirect(withProvider(HOST_SETTINGS_PATH, provider.id));
    return (
      <HostPageBody>
        <SettingsDetailHeading providerId={provider.id} title={HOST_SETTINGS_SECTION_TITLES.translation} />
        {missingNotice}
        <div id="settings-advanced" className="rounded-xl border border-line p-4">
          {standaloneTranslation.status === "live" ? (
            <HostStandaloneTranslateSetting key={provider.id} providerId={provider.id} initialEnabled={standaloneTranslation.enabled} />
          ) : (
            <p role="alert" className="text-sm text-danger">同時通訳の設定を読み込めませんでした。時間をおいて、もう一度お試しください。</p>
          )}
        </div>
      </HostPageBody>
    );
  }
  const accountPayout = await loadAccountPayout(session, provider);
  const [{ settings, googleConnection }, payout, liveCalendar, addressLoad] = await Promise.all([
    loadHostConsoleData(provider, { notifications: true }),
    accountPayout ? accountPayout.payout : loadHostPayout(provider, { connect }),
    // カレンダー in http mode (#109): the OWNER's Google connection and bookings feed.
    isHostMock() ? null : loadHostCalendar(provider, { feed: true }),
    // 宛先 (#194): the person's own address (the session's NIHO user); the preview's stays on screen.
    isHostMock() ? null : loadNotificationAddress(provider.id),
  ]);
  if (payout.redirectTo) redirect(payout.redirectTo);
  const notificationAddress = isHostMock()
    ? previewNotificationAddress(settings.notifications?.email.addresses[0] ?? null)
    : addressLoad?.status === "live" ? addressLoad.address : addressLoad?.status === "error" ? "error" as const : null;

  const payoutPanel = accountPayout
    ? <HostPayoutAccountPanel providerId={provider.id} load={accountPayout.experience} notice={payoutOutcome ? PAYOUT_CONSENT_OUTCOMES[payoutOutcome] : null} />
    : undefined;
  // Provider-wide only: the person's own settings (login, device, address) are at /host/account, the team at /host/members.
  const showAccountSection = (part: HostSettingsSection) => section === "all" || section === part;
  const accountContent = <div className="grid gap-3.5">
    {showAccountSection("articles") && provider.memberRole === "OWNER" && (config.hostArticleLinksEnabled || config.nihoWriterEnabled) ? <HostArticleLinksPanel providerId={provider.id} /> : null}
    {showAccountSection("support") ? <HostSupportSettingsPanel providerId={provider.id} role={provider.memberRole} preview={isHostMock()} /> : null}
  </div>;

  return (
    <HostPageBody>
      {section === "all" ? <PageHead title="設定" /> : <SettingsDetailHeading providerId={provider.id} title={HOST_SETTINGS_SECTION_TITLES[section]} />}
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
        notificationAddress={notificationAddress}
        notificationPushAvailable={config.hostPwaEnabled && config.hostPushEnabled}
        payoutPanel={payoutPanel}
        account={accountContent}
      />
    </HostPageBody>
  );
}
