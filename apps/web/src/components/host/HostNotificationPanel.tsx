import Link from "next/link";
import { NOTIFICATION_ADDRESS_CHANGE_TEXT, NOTIFICATION_EMAIL_LABEL, NOTIFICATION_LOCKED_TEXT, NOTIFICATION_PUSH_LABEL, NOTIFICATION_SETTINGS_TITLE, NOTIFICATION_TYPES_LABEL, type NotificationPanelView, type NotificationRow } from "@/host/notifications";
import { NOTIFICATION_ADDRESS_TEXT, type HostNotificationAddressView } from "@/host/notification-address";
import { PREPARING_STATUS } from "@/host/status";
import type { HostNotificationKey } from "@/host/types";
import { HOST_ACCOUNT_PATH, withProvider } from "@/lib/host/routes";
import { FieldRow, FieldSection, SwitchRow } from "./fields";

export function HostNotificationPanel({
  view,
  rows,
  onToggle,
  providerId,
  address,
  pushAvailable = false,
}: {
  view: NotificationPanelView;
  /** The switches as they are on screen (the form keeps them until 保存). */
  rows: readonly NotificationRow[];
  onToggle: (key: HostNotificationKey, enabled: boolean) => void;
  providerId: string;
  /** This person's address for this site's emails; "error" when it could not be read; null while this site sends none. */
  address: HostNotificationAddressView | "error" | null;
  pushAvailable?: boolean;
}) {
  return (
    <FieldSection id="settings-notification" title={NOTIFICATION_SETTINGS_TITLE} status={view.preparing ? PREPARING_STATUS : null}>
      <FieldRow label={NOTIFICATION_TYPES_LABEL} labelId="settings-notification-items">
        {view.kind === "owner" ? (
          <div role="group" aria-labelledby="settings-notification-items" className="divide-y divide-line md:max-w-[520px]">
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
        ) : (
          <p role={view.kind === "error" ? "alert" : undefined} className={`flex min-h-10 items-center ${view.kind === "error" ? "text-danger" : "text-ink-soft"}`}>{view.text}</p>
        )}
      </FieldRow>
      <section aria-labelledby="settings-notification-destinations" className="mt-2 border-t border-line pt-4">
        <h3 id="settings-notification-destinations" className="mb-2 font-extrabold">通知の届け先</h3>
        <div>
          <FieldRow label={NOTIFICATION_EMAIL_LABEL} labelId="settings-notification-to">
            {address === "error" ? (
              <p role="alert" className="flex min-h-10 items-center text-danger">{NOTIFICATION_ADDRESS_TEXT.loadFailed}</p>
            ) : address === null && view.kind === "owner" ? (
              <div role="group" aria-labelledby="settings-notification-to" className="flex min-h-10 flex-col justify-center gap-0.5">
                {view.addresses.length ? (
                  <ul>
                    {view.addresses.map((item) => (
                      <li key={item} className="font-extrabold [overflow-wrap:anywhere]">{item}</li>
                    ))}
                  </ul>
                ) : null}
                <p className="text-ink-soft">{view.addressText}</p>
                <p className="text-xs text-muted">{NOTIFICATION_ADDRESS_CHANGE_TEXT}</p>
              </div>
            ) : (
              <p className="flex min-h-10 items-center text-ink-soft">{address ? "アカウントに設定したメールアドレス" : "この環境では設定できません"}</p>
            )}
          </FieldRow>
          <FieldRow label={NOTIFICATION_PUSH_LABEL}>
            <p className="flex min-h-10 items-center text-ink-soft">{pushAvailable ? "端末ごとに設定" : "この環境では設定できません"}</p>
          </FieldRow>
        </div>
        <Link href={withProvider(HOST_ACCOUNT_PATH, providerId)} className="inline-flex min-h-8 items-center font-bold text-moss underline underline-offset-4">アカウントで変える</Link>
      </section>
    </FieldSection>
  );
}
