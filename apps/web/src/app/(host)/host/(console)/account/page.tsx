import type { Metadata } from "next";
import { AccountLeaveSection, AccountPanel, AccountRow, AccountSection, type AccountLeaveItem } from "@/components/host/HostAccountPanel";
import { HostAppInstall } from "@/components/host/HostAppInstall";
import { HostNotice } from "@/components/host/HostNotice";
import { HostNotificationAddress } from "@/components/host/HostNotificationAddress";
import { HostPushToggle } from "@/components/host/HostPushToggle";
import { HostRow } from "@/components/host/HostRow";
import { HostPageBody, PageHead } from "@/components/host/ui";
import { loadClosureView } from "@/host/closure-server";
import { hostPageContext, loadHostConsoleData } from "@/host/data";
import { NOTIFICATION_ADDRESS_TEXT, previewNotificationAddress, type HostNotificationAddressView } from "@/host/notification-address";
import { loadNotificationAddress } from "@/host/notification-address-server";
import { NOTIFICATION_EMAIL_LABEL, NOTIFICATION_PUSH_LABEL, NOTIFICATION_TYPES_LABEL } from "@/host/notifications";
import { config } from "@/lib/config";
import { hostAccountDisplay } from "@/lib/host/account-display-server";
import { resolveCalendarContext } from "@/lib/experience/calendar-actor";
import { hostAccountDeletionRepository, hostTeamRepository } from "@/lib/experience/store-server";
import { isHostMock } from "@/lib/host/server";
import { hostSettingsSectionPath } from "@/lib/host/settings-navigation";
import { withShownHost } from "@/host/shown-host";

export const metadata: Metadata = { title: "アカウント" };

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * あなたのアカウント (#844): one column of 720px. The NIHO account (photo, name, 別のアカウント, 管理), then where this person's own notices
 * go (the email, its pending confirmation, this device's push) and this device (add to the home screen). What the host's notices are
 * (the types) is 設定 › 通知設定, reached by the one row here (this group is titled 通知の届け先 so it is not taken for that one); host membership and switching live in メニュー. Opens for a person with no
 * host (a product operator, a writer).
 */
async function HostAccountPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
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
  const push = config.hostPwaEnabled && config.hostPushEnabled;
  // やめたいとき (#942): leaving needs the Experience team; the OWNER's closure check reads money, on the server, per host.
  const hostAccountId = session.kind === "experience" ? session.hostAccountId : null;
  const leaveOpen = isHostMock() || hostTeamRepository() !== null;
  // アカウントを消す (#942): an Experience host account deletes itself once it is the OWNER of no open host (those are named, to close first).
  const deletion = isHostMock() || (hostAccountId !== null && hostAccountDeletionRepository() !== null)
    ? { ownerOf: providers.filter((item) => item.memberRole === "OWNER").map((item) => item.displayName) }
    : null;
  const leaveItems: AccountLeaveItem[] = await Promise.all(providers.map(async (item) => ({
    providerId: item.id,
    providerName: item.displayName,
    role: item.memberRole,
    leave: leaveOpen && item.memberRole !== null && item.memberRole !== "OWNER",
    closure: item.memberRole === "OWNER" ? await loadClosureView(item.id, hostAccountId) : null,
  })));

  return (
    <HostPageBody width="form">
      <PageHead title="アカウント" />
      {providerNotFound ? <div className="mb-6"><HostNotice tone="warn">指定されたホストを開けませんでした。利用できるアカウント情報を表示しています。</HostNotice></div> : null}
      <AccountPanel plain account={await hostAccountDisplay(session)} />

      {(addressProviderId && address) || push || provider ? (
        <AccountSection id="account-notification" title="通知の届け先">
          {addressProviderId && address ? <AccountRow label={NOTIFICATION_EMAIL_LABEL} labelId="account-notification-to">
            {address === "error" ? (
              <HostNotice tone="stop">{NOTIFICATION_ADDRESS_TEXT.loadFailed}</HostNotice>
            ) : (
              <HostNotificationAddress providerId={addressProviderId} initial={address} labelId="account-notification-to" />
            )}
          </AccountRow> : null}
          {push ? (
            <AccountRow label={NOTIFICATION_PUSH_LABEL} labelId="settings-device-push-label">
              <HostPushToggle labelId="settings-device-push-label" vapidPublicKey={config.hostPushVapidPublicKey} />
            </AccountRow>
          ) : null}
          {/* The one way to the host's notice types: they are the host's, shared by its members, and live in 設定. */}
          {provider ? <HostRow href={hostSettingsSectionPath("notifications")} title={NOTIFICATION_TYPES_LABEL} meta="予約・メッセージ・レビューのどれを知らせるかは、ホストの設定で選びます。" /> : null}
        </AccountSection>
      ) : null}

      {config.hostPwaEnabled ? (
        <AccountSection id="account-device" title="この端末">
          <div id="settings-device">
            <AccountRow label="ホーム画面に追加" labelId="settings-device-app-label">
              <HostAppInstall labelId="settings-device-app-label" />
            </AccountRow>
          </div>
        </AccountSection>
      ) : null}

      <AccountLeaveSection items={leaveItems} closed={query.closed === "1"} deletion={deletion} />
    </HostPageBody>
  );
}

// The frame takes its host from the page it is around (#964).
export default withShownHost(HostAccountPage);
