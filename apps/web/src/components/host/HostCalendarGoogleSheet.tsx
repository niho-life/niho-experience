import { useState, type ReactNode } from "react";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { withProvider } from "@/lib/host/routes";
import { hostSettingsSectionPath } from "@/lib/host/settings-navigation";
import { HostCalendarDialog } from "./HostCalendarDialog";
import { googleCalendarLabel } from "./HostCalendarHeader";
import { HostGoogleBusyCalendarPicker } from "./HostGoogleBusyCalendarPicker";
import { HostIcon } from "./HostIcon";
import { HostResourceGoogleSettings } from "./HostResourceGoogleSettings";
import { consoleButtonClass } from "./host-ui";
import { StatusPill } from "./ui";

const BENEFITS = [
  ["ダブルブッキングを防ぐ", "予定がある時間は予約を受け付けません"],
  ["自動で反映", "Google の予定が変わると受付も変わります"],
  ["予定の中身は見せない", "件名や参加者は NIHO Travel に出ません"],
] as const;

export function HostCalendarGoogleBanner({ google, providerId, disabled, onSync }: {
  google: HostCalendarData["google"];
  providerId: string;
  disabled: boolean;
  onSync: () => void;
}) {
  if (!google.blockingEnabled || google.syncStatus === "FRESH") return null;
  const failed = google.syncStatus === "FAILED";
  return <div className="mx-2 my-1 flex shrink-0 flex-wrap items-center gap-x-3 rounded-xl bg-warn-pale px-3 py-1.5 text-sm font-bold text-warn md:mx-5" role="status">
    <span className="flex-1">{failed ? "Google の予定を確認できません。受付を止めています" : "この期間の予定はまだ確認できていません"}</span>
    {failed && google.canManage ? <div className="flex flex-wrap gap-2">
      <button type="button" disabled={disabled} className="min-h-10 underline underline-offset-4 disabled:opacity-50" onClick={onSync}>いま確認する</button>
      <a href={withProvider("/host/calendar/google/connect", providerId)} className="inline-flex min-h-10 items-center underline underline-offset-4">つなぎ直す</a>
    </div> : null}
  </div>;
}

export function HostCalendarGoogleSheet({ google, providerId, anchor, disabled, saving, feedback, onSync, onDisconnect, onPickerSync, onClose }: {
  google: HostCalendarData["google"];
  providerId: string;
  anchor: HTMLElement;
  disabled: boolean;
  saving: boolean;
  feedback: ReactNode;
  onSync: () => void;
  onDisconnect: () => Promise<boolean>;
  onPickerSync: () => void;
  onClose: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [pickerPending, setPickerPending] = useState(false);
  const [resourcePending, setResourcePending] = useState(false);
  const controlsPending = google.canManage && ((google.connected && pickerPending) || (google.resourceSettingsEnabled && resourcePending));
  const label = googleCalendarLabel(google);
  const status = { label, tone: label === "接続中" ? "ok" as const : label === "要確認" ? "wait" as const : "draft" as const };

  return <HostCalendarDialog title={confirming ? "接続を切りますか？" : "Google カレンダー"} anchor={anchor} positionBesideAnchor={false} onClose={onClose} closeDisabled={saving || controlsPending}
    onBack={confirming ? () => setConfirming(false) : undefined} backDisabled={saving}>
    <div className="space-y-3">
      {feedback}
      {confirming ? <div className="space-y-3">
        <p className="text-sm text-ink-soft">{google.resourceBlockingEnabled ? "予約は消えません。会場・講師のGoogle確認は、再接続または「使わない」への変更まで保留になります。" : "予約は消えません。Google の予定による受付停止は終わります。"}</p>
        <div className="flex justify-end gap-2">
          <button type="button" disabled={saving} onClick={() => setConfirming(false)} className={consoleButtonClass("secondary", "lg")}>やめる</button>
          <button type="button" disabled={disabled} onClick={async () => { if (await onDisconnect()) setConfirming(false); }}
            className={consoleButtonClass("primary", "lg", "disabled:opacity-50")}>接続を切る</button>
        </div>
      </div> : null}
      <div hidden={confirming} className="space-y-3">
        <StatusPill status={status} />
        {google.canManage ? <>
          {google.connected ? <fieldset disabled={disabled} className="grid min-w-0 gap-2">
            <label htmlFor="settings-calendar-busy-calendar" className="font-extrabold">空き確認に使うカレンダー</label>
            <HostGoogleBusyCalendarPicker providerId={providerId} onSyncResult={onPickerSync} onPendingChange={setPickerPending} />
          </fieldset> : <div className="space-y-3">
            <h3 className="text-lg font-extrabold">Google カレンダーとつなぐ</h3>
            <ul className="space-y-3">
              {BENEFITS.map(([title, detail]) => <li key={title} className="flex items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-leaf-pale text-moss"><HostIcon name="check" className="size-4" /></span>
                <div><strong className="block text-sm">{title}</strong><span className="text-sm text-ink-soft">{detail}</span></div>
              </li>)}
            </ul>
            <a href={withProvider("/host/calendar/google/connect", providerId)} className={consoleButtonClass("primary", "lg", "w-full")}>Google でつなぐ</a>
          </div>}
          {google.resourceSettingsEnabled ? <fieldset disabled={disabled} className="min-w-0">
            <HostResourceGoogleSettings key={providerId} providerId={providerId} connected={google.connected} onPendingChange={setResourcePending} />
          </fieldset> : null}
          {google.connected ? <div className="divide-y divide-line border-y border-line">
            <button type="button" disabled={disabled || controlsPending} onClick={onSync} className="flex min-h-11 w-full items-center text-left text-sm font-bold disabled:opacity-50">いま確認する</button>
            {google.syncStatus === "FAILED" ? <a href={withProvider("/host/calendar/google/connect", providerId)} className="flex min-h-11 items-center text-sm font-bold">つなぎ直す</a> : null}
            <a href={hostSettingsSectionPath(providerId, "calendar")} className="flex min-h-11 items-center justify-between gap-2 text-sm font-bold">ほかのカレンダーで見る<HostIcon name="chevronRight" className="size-4 text-muted" /></a>
            <button type="button" disabled={disabled || controlsPending} onClick={() => setConfirming(true)} className="min-h-11 font-bold text-danger disabled:opacity-50">接続を切る</button>
          </div> : null}
        </> : null}
      </div>
    </div>
  </HostCalendarDialog>;
}
