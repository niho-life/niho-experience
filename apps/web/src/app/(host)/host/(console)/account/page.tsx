import type { Metadata } from "next";
import Link from "next/link";
import { FieldRow, FieldSection } from "@/components/host/fields";
import { AccountPanel } from "@/components/host/HostAccountPanel";
import { HostAppInstall } from "@/components/host/HostAppInstall";
import { HostIcon } from "@/components/host/HostIcon";
import { HostNotificationAddress } from "@/components/host/HostNotificationAddress";
import { HostPushToggle } from "@/components/host/HostPushToggle";
import { HostPageBody, PageHead } from "@/components/host/ui";
import { hostPageContext, loadHostConsoleData } from "@/host/data";
import { NOTIFICATION_ADDRESS_TEXT, previewNotificationAddress, type HostNotificationAddressView } from "@/host/notification-address";
import { loadNotificationAddress } from "@/host/notification-address-server";
import { NOTIFICATION_EMAIL_LABEL, NOTIFICATION_PUSH_LABEL, NOTIFICATION_SETTINGS_TITLE, NOTIFICATION_TYPES_LABEL } from "@/host/notifications";
import { config } from "@/lib/config";
import { resolveCalendarContext } from "@/lib/experience/calendar-actor";
import { isHostMock } from "@/lib/host/server";
import { hostSettingsSectionPath } from "@/lib/host/settings-navigation";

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
        <AccountPanel plain session={session} />

        {(addressProviderId && address) || (config.hostPwaEnabled && config.hostPushEnabled) || provider ? (
          <FieldSection plain id="account-notification" title={NOTIFICATION_SETTINGS_TITLE}>
            {addressProviderId && address ? <FieldRow label={NOTIFICATION_EMAIL_LABEL} labelId="account-notification-to">
              {address === "error" ? (
                <p role="alert" className="flex min-h-10 items-center text-danger">{NOTIFICATION_ADDRESS_TEXT.loadFailed}</p>
              ) : (
                <HostNotificationAddress providerId={addressProviderId} initial={address} labelId="account-notification-to" />
              )}
            </FieldRow> : null}
            {config.hostPwaEnabled && config.hostPushEnabled ? (
              <FieldRow label={NOTIFICATION_PUSH_LABEL} labelId="settings-device-push-label">
                <HostPushToggle labelId="settings-device-push-label" vapidPublicKey={config.hostPushVapidPublicKey} />
              </FieldRow>
            ) : null}
            {provider ? (
              <Link href={hostSettingsSectionPath(provider.id, "notifications")} className="flex min-h-12 items-center justify-between gap-2 border-t border-line py-3 text-[0.78125rem] font-extrabold text-ink-soft first:border-t-0 hover:text-moss hover:underline hover:underline-offset-4 focus-visible:underline">
                {NOTIFICATION_TYPES_LABEL}
                <HostIcon name="chevronRight" className="size-4" />
              </Link>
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
