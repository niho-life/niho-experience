import { useState, type ReactNode } from "react";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { GOOGLE_RECONNECT_ACTION_TEXT, googleDisconnectEffectText } from "@/host/calendar";
import { withProvider } from "@/lib/host/routes";
import { hostSettingsSectionPath } from "@/lib/host/settings-navigation";
import { DANGER_BUTTON } from "./HostBookingDialogs";
import { HostCalendarDialog } from "./HostCalendarDialog";
import { HostGoogleBusyCalendarPicker } from "./HostGoogleBusyCalendarPicker";
import { HostIcon } from "./HostIcon";
import { ASK_OWNER_TEXT, googleCheckedLabel, type GoogleState } from "./google-state";
import { HostNotice } from "./HostNotice";
import { HostResourceGoogleSettings } from "./HostResourceGoogleSettings";
import { consoleButtonClass } from "./host-ui";
import { StatusPill } from "./ui";

const BENEFITS = [
  ["ダブルブッキングを防ぐ", "予定がある時間は予約を受け付けません"],
  ["自動で反映", "Google の予定が変わると受付も変わります"],
  ["予定の中身は見せない", "件名や参加者は NIHO Travel に出ません"],
] as const;

/**
 * Google の予定のことを上に出す帯（#839・#860）。何を出すかは `googleState` が決める（受付を止める設定のときだけ。ヘッダー・右の列・連携の画面と同じ関数）。
 * 強さは受付への影響で分ける: 止まっている（読めない・接続が切れた）は上の帯（stop）、確認を待っている・一部だけ読んでいない
 * は静かな1行（quiet）。見えている回が「確認待ち」で実際に受付できないときだけ帯（warn）。確認中は押すものがない。
 */
export function HostCalendarGoogleBanner({ state, providerId, disabled, onSync }: {
  state: GoogleState;
  providerId: string;
  disabled: boolean;
  onSync: () => void;
}) {
  if (!state.band) return null;
  const link = "text-action-sm inline-flex min-h-11 items-center underline underline-offset-4";
  const actions = state.canSync || state.canReconnect ? <span className="flex flex-wrap gap-x-4">
    {state.canSync ? <button type="button" disabled={disabled} className={`${link} disabled:opacity-50`} onClick={onSync}>いま確認する</button> : null}
    {state.canReconnect ? <a href={withProvider("/host/calendar/google/connect", providerId)} className={`${link} aria-disabled:opacity-50`} aria-disabled={disabled || undefined} tabIndex={disabled ? -1 : undefined}
      onClick={(event) => { if (disabled) event.preventDefault(); }}>つなぎ直す</a> : null}
  </span> : null;
  // The sentence first and the way out under it on a phone (a band's text must not be squeezed between buttons); side by side from `sm`.
  return <HostNotice tone={state.band.tone}><span className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-4">
    <span className="min-w-0">{state.band.text}{state.askOwner ? `。${ASK_OWNER_TEXT}` : ""}</span>{actions}
  </span></HostNotice>;
}

export function HostCalendarGoogleSheet({ google, state, providerId, anchor, disabled, saving, feedback, onSync, onDisconnect, onPickerSync, onClose }: {
  google: HostCalendarData["google"];
  state: GoogleState;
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
  const status = { label: state.word, tone: state.pill };

  return <HostCalendarDialog title={confirming ? "接続を切りますか？" : "Google カレンダー"} anchor={anchor} positionBesideAnchor={false} onClose={onClose} closeDisabled={saving || controlsPending}
    onBack={confirming ? () => setConfirming(false) : undefined} backDisabled={saving}>
    <div className="space-y-3">
      {feedback}
      {confirming ? <div className="space-y-3">
        <p className="text-body text-muted">{googleDisconnectEffectText(Boolean(google.resourceBlockingEnabled))}</p>
        <div className="flex justify-end gap-2">
          <button type="button" disabled={saving} onClick={() => setConfirming(false)} className={consoleButtonClass("secondary", "lg")}>やめる</button>
          <button type="button" disabled={disabled} onClick={async () => { if (await onDisconnect()) setConfirming(false); }}
            className={`${DANGER_BUTTON} h-12 px-6 disabled:opacity-50`}>接続を切る</button>
        </div>
      </div> : null}
      <div hidden={confirming} className="space-y-3">
        <StatusPill status={status} />
        {google.connected || !google.canManage ? <p className="text-body">{state.line}{state.askOwner ? `。${ASK_OWNER_TEXT}` : !google.connected ? "。つなげるのはオーナーです" : ""}</p> : null}
        {google.connected && google.lastCheckedAt ? <p className="text-meta text-muted">最後に確かめた時刻 {googleCheckedLabel(google.lastCheckedAt)}</p> : null}
        {state.kind === "reconnect" && state.canReconnect ? <p className="text-meta text-muted">{GOOGLE_RECONNECT_ACTION_TEXT}</p> : null}
        {state.kind === "reconnect" && state.canReconnect ? <a href={withProvider("/host/calendar/google/connect", providerId)} className={consoleButtonClass("primary", "lg", "w-full")}>Google でつなぎ直す</a> : null}
        {google.canManage ? <>
          {google.connected ? <fieldset disabled={disabled} className="grid min-w-0 gap-2">
            <label htmlFor="settings-calendar-busy-calendar" className="text-label ">空き確認に使うカレンダー</label>
            <HostGoogleBusyCalendarPicker providerId={providerId} onSyncResult={onPickerSync} onPendingChange={setPickerPending} />
          </fieldset> : <div className="space-y-3">
            <h3 className="text-heading ">Google カレンダーとつなぐ</h3>
            <ul className="space-y-3">
              {BENEFITS.map(([title, detail]) => <li key={title} className="flex items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-leaf-pale text-moss"><HostIcon name="check" className="size-4" /></span>
                <div><strong className="block text-meta">{title}</strong><span className="text-meta text-muted">{detail}</span></div>
              </li>)}
            </ul>
            <a href={withProvider("/host/calendar/google/connect", providerId)} className={consoleButtonClass("primary", "lg", "w-full")}>Google でつなぐ</a>
          </div>}
          {google.resourceSettingsEnabled ? <fieldset disabled={disabled} className="min-w-0">
            <HostResourceGoogleSettings key={providerId} providerId={providerId} connected={google.connected} onPendingChange={setResourcePending} />
          </fieldset> : null}
          {google.connected ? <div className="divide-y divide-line border-y border-line">
            {state.kind === "reconnect" ? null : <button type="button" disabled={disabled || controlsPending} onClick={onSync} className="flex min-h-11 w-full items-center text-left text-action-sm  disabled:opacity-50">いま確認する</button>}
            {state.canReconnect && state.kind !== "reconnect" ? <a href={withProvider("/host/calendar/google/connect", providerId)} className="flex min-h-11 items-center text-action-sm ">つなぎ直す</a> : null}
            <a href={hostSettingsSectionPath(providerId, "calendar")} className="flex min-h-11 items-center justify-between gap-2 text-action-sm ">ほかのカレンダーで見る<HostIcon name="chevronRight" className="size-4 text-muted" /></a>
            <button type="button" disabled={disabled || controlsPending} onClick={() => setConfirming(true)} className="text-action min-h-11  text-danger disabled:opacity-50">接続を切る</button>
          </div> : null}
        </> : null}
      </div>
    </div>
  </HostCalendarDialog>;
}
