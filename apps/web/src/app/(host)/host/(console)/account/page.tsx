import type { Metadata } from "next";
import Link from "next/link";
import { FieldRow, FieldSection } from "@/components/host/fields";
import { AccountPanel } from "@/components/host/HostAccountPanel";
import { HostAppInstall } from "@/components/host/HostAppInstall";
import { HostNotificationAddress } from "@/components/host/HostNotificationAddress";
import { HostPushToggle } from "@/components/host/HostPushToggle";
import { HostPageBody, InitialAvatar, PageHead } from "@/components/host/ui";
import { hostPageContext, loadHostConsoleData } from "@/host/data";
import { NOTIFICATION_ADDRESS_TEXT, previewNotificationAddress, type HostNotificationAddressView } from "@/host/notification-address";
import { loadNotificationAddress } from "@/host/notification-address-server";
import { config } from "@/lib/config";
import { resolveCalendarContext } from "@/lib/experience/calendar-actor";
import { nihoAccount } from "@/lib/host/niho-account-row-server";
import { addHostState, providerRoleLabel } from "@/lib/host/providers";
import { HOST_PROVIDER_OWNER_LIMIT } from "@niho-experience/experience-store";
import { HostAddHost } from "@/components/host/HostAddHost";
import { HOST_HOME_PATH, withProvider } from "@/lib/host/routes";
import { isHostMock } from "@/lib/host/server";

export const metadata: Metadata = { title: "アカウント" };

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * あなたのアカウント: the signed-in person's own settings, the same under every provider: the login, where this site's
 * emails go (#194), this device as an app (#177) and the providers they belong to. Also for a person with no provider
 * (a writer, a product operator).
 */
export default async function HostAccountPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const context = await hostPageContext(query);
  if (!context) return null;
  const { session, provider, providers, providerNotFound } = context;

  // The address belongs to the account. Use a stable authorized host for actions regardless of the current host.
  const addressHost = providers.find((item) => item.memberRole === "OWNER");
  let address: HostNotificationAddressView | "error" | null = null;
  let addressProviderId: string | null = null;
  if (addressHost) {
    addressProviderId = addressHost.id;
    if (isHostMock()) {
      const { settings } = await loadHostConsoleData(addressHost, { notifications: true });
      address = previewNotificationAddress(settings.notifications?.email.addresses[0] ?? null);
    }
  } else if (!providers.length && config.hostMailEnabled) {
    const calendar = await resolveCalendarContext(query);
    if (calendar?.choice?.kind === "OPERATOR") addressProviderId = calendar.choice.id;
  }
  if (addressProviderId && address === null) {
    const load = await loadNotificationAddress(addressProviderId);
    address = load.status === "live" ? load.address : load.status === "error" ? "error" : null;
  }

  // 「ホストを追加」: only for an Experience host account (the registration adds a host to the account in the session).
  const addHost = addHostState(providers, { enabled: config.hostSelfRegistrationEnabled && session.kind === "experience", limit: HOST_PROVIDER_OWNER_LIMIT });

  return (
    <HostPageBody>
      <PageHead title="アカウント" />
      {providerNotFound ? <p role="alert" className="mb-4 rounded-2xl bg-warn-pale px-4 py-3 text-warn">指定されたホストを開けませんでした。利用できるアカウント情報を表示しています。</p> : null}
      <p className="-mt-1.5 mb-3.5 text-ink-soft md:mb-[18px]">ログインや通知など、あなた個人の設定です。どのホストを開いていても同じです。</p>
      <div className="grid gap-3.5">
        <AccountPanel plain session={session} niho={await nihoAccount(session, provider?.id ?? null, query)} />

        {(addressProviderId && address) || (config.hostPwaEnabled && config.hostPushEnabled) ? (
          <FieldSection plain id="account-notification" title="通知">
            {addressProviderId && address ? <FieldRow label="メールの宛先" labelId="account-notification-to">
              {address === "error" ? (
                <p role="alert" className="flex min-h-10 items-center text-danger">{NOTIFICATION_ADDRESS_TEXT.loadFailed}</p>
              ) : (
                <HostNotificationAddress providerId={addressProviderId} initial={address} labelId="account-notification-to" />
              )}
            </FieldRow> : null}
            {config.hostPwaEnabled && config.hostPushEnabled ? (
              <FieldRow label="この端末への通知" labelId="settings-device-push-label">
                <HostPushToggle labelId="settings-device-push-label" vapidPublicKey={config.hostPushVapidPublicKey} />
              </FieldRow>
            ) : null}
          </FieldSection>
        ) : null}

        {config.hostPwaEnabled ? (
          <FieldSection plain id="account-device" title="この端末">
            <div id="settings-device">
              <FieldRow label="ホーム画面に追加" labelId="settings-device-app-label">
                <HostAppInstall labelId="settings-device-app-label" />
              </FieldRow>
            </div>
          </FieldSection>
        ) : null}

        {providers.length > 0 || addHost !== "hidden" ? (
          <section id="account-providers" aria-labelledby="account-providers-title" className="border-t border-line pt-4 md:pt-5">
            <h2 id="account-providers-title" className="mb-2 text-[0.875rem] font-extrabold">所属しているホスト</h2>
            <ul className="divide-y divide-line">
              {providers.map((item) => {
                const selected = item.id === provider?.id;
                const role = item.singleMember ? null : providerRoleLabel(item.memberRole);
                return (
                  <li key={item.id} className="flex min-h-[64px] items-center gap-3 py-3">
                    <InitialAvatar name={item.displayName} />
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate font-extrabold">{item.displayName}</span>
                      {role ? <span className="block text-[0.78125rem] text-muted">{role}</span> : null}
                    </span>
                    {selected ? (
                      <span className="text-[0.78125rem] font-extrabold text-muted">表示中</span>
                    ) : (
                      <Link href={withProvider(HOST_HOME_PATH, item.id)} className="font-bold text-moss underline underline-offset-4">切り替える</Link>
                    )}
                  </li>
                );
              })}
            </ul>
            <HostAddHost state={addHost} limit={HOST_PROVIDER_OWNER_LIMIT} />
          </section>
        ) : null}
      </div>
    </HostPageBody>
  );
}
