import Link from "next/link";
import { NOTIFICATION_LOCKED_TEXT, NOTIFICATION_SETTINGS_TITLE, NOTIFICATION_TYPES_LABEL, type NotificationPanelView, type NotificationRow } from "@/host/notifications";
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
  standalone = false,
  status = null,
  error = null,
}: {
  view: NotificationPanelView;
  /** The switches as they are on screen: each one saves when it is pressed (#868), so there is no 保存 here. */
  rows: readonly NotificationRow[];
  onToggle: (key: HostNotificationKey, enabled: boolean) => void;
  providerId: string;
  /** Saving, saved, or a change shown only in the preview. */
  status?: "saving" | "saved" | "preview" | null;
  /** A switch that could not be saved was put back; this says which and why. */
  error?: string | null;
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
          <p role="status" className="mt-2 min-h-5 text-meta text-muted">{status === "saving" ? "保存しています…" : status === "saved" ? "保存しました" : status === "preview" ? "この画面に反映しました" : ""}</p>
          </div>
        ) : (
          <p role={view.kind === "error" ? "alert" : undefined} className={`flex min-h-10 items-center ${view.kind === "error" ? "text-danger" : "text-muted"}`}>{view.text}</p>
        )}
      </FieldRow>
      {/* The destinations are the person's own, not the host's: one line leads to アカウント, where they are changed (#868: the rows that said "not available here" are gone). */}
      <section aria-label="通知の届け先" className="mt-2 flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t border-line pt-4">
        <p className="text-muted">通知の届け先（メールと、この端末の通知）は、あなた個人の設定です。</p>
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
