import Link from "next/link";
import { NOTIFICATION_ADDRESS_CHANGE_TEXT, NOTIFICATION_EMAIL_LABEL, NOTIFICATION_LOCKED_TEXT, NOTIFICATION_PUSH_LABEL, NOTIFICATION_SETTINGS_TITLE, NOTIFICATION_TYPES_LABEL, type NotificationPanelView, type NotificationRow } from "@/host/notifications";
import { NOTIFICATION_ADDRESS_TEXT, type HostNotificationAddressView } from "@/host/notification-address";
import { PREPARING_STATUS } from "@/host/status";
import type { HostNotificationKey } from "@/host/types";
import { HOST_ACCOUNT_PATH, withProvider } from "@/lib/host/routes";
import { FieldRow, FieldSection, SwitchRow } from "./fields";
import { hostActionClass } from "./host-ui";
import { StatusPill } from "./ui";

export function HostNotificationPanel({
  view,
  rows,
  onToggle,
  providerId,
  address,
  pushAvailable = false,
  standalone = false,
  status = null,
  error = null,
}: {
  view: NotificationPanelView;
  /** The switches as they are on screen: each one saves when it is pressed (#868), so there is no 保存 here. */
  rows: readonly NotificationRow[];
  onToggle: (key: HostNotificationKey, enabled: boolean) => void;
  providerId: string;
  /** 保存しています… while a press is on its way, 保存しました once they are all saved. */
  status?: "saving" | "saved" | null;
  /** A switch that could not be saved was put back; this says which and why. */
  error?: string | null;
  /** This person's address for this site's emails; "error" when it could not be read; null while this site sends none. */
  address: HostNotificationAddressView | "error" | null;
  pushAvailable?: boolean;
  /**
   * The screen is the 通知設定 item itself (its page already has that title): no card and no second title, only the rows divided by lines
   * (host-airy-v1 SettingsNotify.html). In the all-in-one view it stays a titled card among the others.
   */
  standalone?: boolean;
}) {
  const content = <>
      <FieldRow label={NOTIFICATION_TYPES_LABEL} labelId="settings-notification-items">
        {view.kind === "owner" ? (
          <div className="md:max-w-[520px]">
          <div role="group" aria-labelledby="settings-notification-items" className="divide-y divide-line">
            {rows.map((row) => (
              <SwitchRow
                key={row.key}
                id={`settings-notification-${row.key}`}
                label={row.label}
                detail={row.when}
                checked={row.enabled}
                disabled={view.preparing}
                locked={row.locked ? NOTIFICATION_LOCKED_TEXT : undefined}
                onChange={(enabled) => onToggle(row.key, enabled)}
              />
            ))}
          </div>
          {error ? <p role="alert" className="mt-2 text-danger">{error}</p> : null}
          <p role="status" className="mt-2 min-h-5 text-meta text-muted">{status === "saving" ? "保存しています…" : status === "saved" ? "保存しました" : ""}</p>
          </div>
        ) : (
          <p role={view.kind === "error" ? "alert" : undefined} className={`flex min-h-10 items-center ${view.kind === "error" ? "text-danger" : "text-muted"}`}>{view.text}</p>
        )}
      </FieldRow>
      <section aria-labelledby="settings-notification-destinations" className="mt-2 border-t border-line pt-4">
        <h3 id="settings-notification-destinations" className="text-heading mb-2 ">通知の届け先</h3>
        <div>
          <FieldRow label={NOTIFICATION_EMAIL_LABEL} labelId="settings-notification-to">
            {address === "error" ? (
              <p role="alert" className="flex min-h-10 items-center text-danger">{NOTIFICATION_ADDRESS_TEXT.loadFailed}</p>
            ) : address === null && view.kind === "owner" ? (
              <div role="group" aria-labelledby="settings-notification-to" className="flex min-h-10 flex-col justify-center gap-0.5">
                {view.addresses.length ? (
                  <ul>
                    {view.addresses.map((item) => (
                      <li key={item} className="text-label  [overflow-wrap:anywhere]">{item}</li>
                    ))}
                  </ul>
                ) : null}
                <p className="text-muted">{view.addressText}</p>
                <p className="text-meta text-muted">{NOTIFICATION_ADDRESS_CHANGE_TEXT}</p>
              </div>
            ) : (
              <p className="flex min-h-10 items-center text-muted">{address ? "アカウントに設定したメールアドレス" : "この環境では設定できません"}</p>
            )}
          </FieldRow>
          <FieldRow label={NOTIFICATION_PUSH_LABEL}>
            <p className="flex min-h-10 items-center text-muted">{pushAvailable ? "端末ごとに設定" : "この環境では設定できません"}</p>
          </FieldRow>
        </div>
        <Link href={withProvider(HOST_ACCOUNT_PATH, providerId)} className={hostActionClass("link")}>アカウントで変える</Link>
      </section>
  </>;
  if (!standalone) return <FieldSection id="settings-notification" title={NOTIFICATION_SETTINGS_TITLE} status={view.preparing ? PREPARING_STATUS : null}>{content}</FieldSection>;
  return (
    <section id="settings-notification" aria-label={NOTIFICATION_SETTINGS_TITLE}>
      {view.preparing ? <div className="mb-3"><StatusPill status={PREPARING_STATUS} /></div> : null}
      <p className="mb-4 text-body text-muted">このホストで、何を知らせるかを決めます。</p>
      <div className="border-t border-line">{content}</div>
    </section>
  );
}
