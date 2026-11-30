import type { Metadata } from "next";
import { FieldRow, FieldSection } from "@/components/host/fields";
import { AccountPanel } from "@/components/host/HostAccountPanel";
import { HostAppInstall } from "@/components/host/HostAppInstall";
import { HostNotificationAddress } from "@/components/host/HostNotificationAddress";
import { HostPushToggle } from "@/components/host/HostPushToggle";
import { HostPageBody, PageHead } from "@/components/host/ui";
import { hostPageContext, loadHostConsoleData } from "@/host/data";
import { NOTIFICATION_ADDRESS_TEXT, previewNotificationAddress, type HostNotificationAddressView } from "@/host/notification-address";
import { loadNotificationAddress } from "@/host/notification-address-server";
import { config } from "@/lib/config";
import { resolveCalendarContext } from "@/lib/experience/calendar-actor";
import { nihoAccount } from "@/lib/host/niho-account-row-server";
import { isHostMock } from "@/lib/host/server";

export const metadata: Metadata = { title: "アカウント" };

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * あなたのアカウント: NIHO account, notification email and this device. Host membership and switching live in メニュー.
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

  return (
    <HostPageBody className="max-w-[560px]">
      <PageHead title="アカウント" />
      {providerNotFound ? <p role="alert" className="mb-4 rounded-2xl bg-warn-pale px-4 py-3 text-warn">指定されたホストを開けませんでした。利用できるアカウント情報を表示しています。</p> : null}
      <div className="grid gap-3.5">
        <AccountPanel plain session={session} niho={await nihoAccount(session, provider?.id ?? null, query)} />

        {(addressProviderId && address) || (config.hostPwaEnabled && config.hostPushEnabled) ? (
          <FieldSection plain id="account-notification" title="通知">
            {addressProviderId && address ? <FieldRow label="通知メール" labelId="account-notification-to">
              {address === "error" ? (
                <p role="alert" className="flex min-h-10 items-center text-danger">{NOTIFICATION_ADDRESS_TEXT.loadFailed}</p>
              ) : (
                <HostNotificationAddress providerId={addressProviderId} initial={address} labelId="account-notification-to" />
              )}
            </FieldRow> : null}
            {config.hostPwaEnabled && config.hostPushEnabled ? (
              <FieldRow label="この端末の通知" labelId="settings-device-push-label">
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

      </div>
    </HostPageBody>
  );
}
