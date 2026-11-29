import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { withProvider } from "@/lib/host/routes";
import { availabilityLabel, dateLabel, timeLabel, WEEKDAY_LABELS } from "./calendar-ui";
import { HostAirbnbGoogleSetup } from "./HostAirbnbGoogleSetup";
import { channelSummary, HostCalendarChannelDetails, type HostChannelState } from "./HostCalendarChannels";
import { CALENDAR_FIELD, HostCalendarDialog } from "./HostCalendarDialog";
import { HostIcon } from "./HostIcon";
import { consoleButtonClass } from "./host-ui";
import { StatusPill } from "./ui";

type Occurrence = HostCalendarData["occurrences"][number];
type Rule = HostCalendarData["rules"][number];
type Pane = "occurrence" | "date" | "repeat" | "channels" | "airbnb";

export type SalesChange = { previous: "OPEN" | "CLOSED"; desired: "OPEN" | "CLOSED"; undo: boolean };

const PANE_TITLES = { date: "日時を変更", repeat: "繰り返し", channels: "掲載先", airbnb: "Airbnb連携" };
const ROW = "flex min-h-12 w-full items-center justify-between gap-2 py-1.5 text-left text-sm";
const WEEKDAY_IDS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"] as const;

function repeatLabel(rule: Rule) {
  if (rule.endsOn === rule.startsOn) return "1回だけ";
  switch (rule.recurrence.kind) {
    case "DAILY": return "毎日";
    case "WEEKENDS": return "土日";
    case "WEEKLY": return `毎週 ${WEEKDAY_LABELS[(new Date(`${rule.startsOn}T00:00:00Z`).getUTCDay() + 6) % 7]}`;
    case "SELECTED_WEEKDAYS": {
      const weekdays = rule.recurrence.weekdays;
      return `毎週 ${WEEKDAY_IDS.flatMap((day, index) => weekdays.includes(day) ? [WEEKDAY_LABELS[index]] : []).join("・")}`;
    }
  }
}

function DetailArrow() { return <HostIcon name="chevronRight" className="size-4 text-muted" />; }

function BookingRow({ item, href }: { item: Occurrence; href: string | null }) {
  const confirmed = item.confirmedSeats ?? 0;
  const held = item.heldSeats ?? 0;
  const content = <>
    <strong className="shrink-0">予約</strong>
    <div className="ml-auto min-w-0 text-right font-bold">
      <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
        {item.capacity <= 12 ? <span aria-hidden="true" className="flex flex-wrap gap-1">
          {Array.from({ length: item.capacity }, (_, index) => <i key={index} className={`size-2 rounded-full border ${index < confirmed ? "border-moss bg-moss" : "border-line-strong"}`} />)}
        </span> : null}
        <span className="whitespace-nowrap tabular-nums">{confirmed} / {item.capacity}人</span>
      </div>
      {held > 0 ? <span className="block text-xs text-ink-soft">手続き中 {held}人</span> : null}
    </div>
    {href ? <DetailArrow /> : null}
  </>;
  return href ? <Link href={href} className={ROW}>{content}</Link> : <div className={ROW}>{content}</div>;
}

export function HostCalendarOccurrenceSheet({ item, data, providerId, productEditBase, draftPreparation, canOpenBookings, canOpenProduct, dataFresh, saving, pending, anchorsBusy, channelState, salesChange, feedback, anchor, onCommand, onSales, onAirbnbBusy, onClose }: {
  item: Occurrence;
  data: HostCalendarData;
  providerId: string;
  productEditBase: string;
  draftPreparation: boolean;
  canOpenBookings: boolean;
  canOpenProduct: boolean;
  dataFresh: boolean;
  saving: boolean;
  pending: boolean;
  anchorsBusy: boolean;
  channelState: HostChannelState;
  salesChange: SalesChange | null;
  feedback: ReactNode;
  anchor: HTMLElement;
  onCommand: (body: Record<string, unknown>, focusDate: string) => void;
  onSales: (desired: "OPEN" | "CLOSED", undo?: boolean) => void;
  onAirbnbBusy: (busy: boolean) => void;
  onClose: () => void;
}) {
  const [pane, setPane] = useState<Pane>("occurrence");
  const previousPane = useRef<Pane | null>(null);
  const rows = useRef<HTMLDivElement>(null);
  const occurrenceRule = data.rules.find(({ id }) => id === item.ruleId);
  const product = data.experiences.find(({ id }) => id === item.experienceId);
  const cover = product?.cover;
  const canEdit = !draftPreparation && Boolean(data.canEdit && !data.preview);
  const blocked = saving || pending || anchorsBusy;
  const disabled = blocked || !dataFresh;
  const hasCounts = data.scope === "MEMBER" && item.confirmedSeats !== undefined;
  const hasBookings = hasCounts && ((item.confirmedSeats ?? 0) > 0 || (item.heldSeats ?? 0) > 0);
  const canReschedule = canEdit && item.canReschedule;
  const isOpen = item.status !== "CLOSED";
  const channel = draftPreparation ? null : channelSummary(channelState, item.id);

  useEffect(() => {
    if (pane === "occurrence" && previousPane.current) rows.current?.parentElement?.querySelector<HTMLElement>(`[data-calendar-pane="${previousPane.current}"]`)?.focus({ preventScroll: true });
  }, [pane]);

  const openPane = (next: Pane) => { previousPane.current = next; setPane(next); };
  const submitTime = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled || !canReschedule) return;
    const form = new FormData(event.currentTarget);
    const localDate = String(form.get("localDate"));
    onCommand({ action: "rescheduleOccurrence", occurrenceId: item.id, expectedVersion: item.overrideVersion ?? null, localDate, localStartTime: String(form.get("localStartTime")) }, localDate);
  };
  const changeNotice = salesChange?.desired === "CLOSED" ? "受付を休止しました" : "受付を再開しました";
  const stateLabel = availabilityLabel(item.availabilityReason);
  const productHref = `${productEditBase}/${encodeURIComponent(item.experienceId)}`;

  return <HostCalendarDialog title={pane === "occurrence" ? item.experienceTitle : PANE_TITLES[pane]} anchor={anchor} hideTitle={pane === "occurrence"} onClose={onClose} closeDisabled={blocked}
    onBack={pane === "occurrence" ? undefined : () => setPane("occurrence")} backDisabled={blocked}>
    {feedback}
    {pane === "occurrence" ? <>
      <div className="flex min-w-0 items-center gap-3">
        {canOpenProduct && !blocked ? <Link href={draftPreparation ? productHref : withProvider(productHref, providerId)} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 font-extrabold underline-offset-4 hover:underline">
          <ProductCover cover={cover} title={item.experienceTitle} />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item.experienceTitle}</span><DetailArrow />
        </Link> : <><ProductCover cover={cover} title={item.experienceTitle} /><span className="min-w-0 [overflow-wrap:anywhere]">{item.experienceTitle}</span></>}
      </div>
      <div className="py-4">
        <strong className="block text-sm font-bold text-ink-soft">{dateLabel(item.localDate)}</strong>
        <span className="block text-[1.875rem] leading-tight font-extrabold tabular-nums">{timeLabel(item.startUtc)}–{timeLabel(item.endUtc)}</span>
      </div>
      <div className={`rounded-xl px-3 py-2 ${isOpen ? "bg-leaf-pale" : "bg-sand"}`}>
        <div className="flex items-center justify-between gap-2">
          <div>
            <strong className="block text-sm font-extrabold">{isOpen ? "予約を受付中" : "受付を休止中"}</strong>
            <span className="text-xs text-ink-soft">
              {isOpen ? !dataFresh ? "確認中" : item.availabilityReason === "AVAILABLE" && hasCounts && item.availableSeats !== undefined ? `あと${item.availableSeats}人` : stateLabel : "新しい予約は入りません"}
            </span>
          </div>
          {canEdit ? <button type="button" role="switch" aria-checked={isOpen} aria-label="予約受付"
            disabled={disabled} onClick={() => onSales(isOpen ? "CLOSED" : "OPEN")}
            className="flex min-h-11 shrink-0 items-center rounded-full disabled:opacity-50">
            <span className={`flex h-7 w-12 items-center rounded-full p-0.5 ${isOpen ? "justify-end bg-moss" : "justify-start bg-ink-soft"}`}>
              <span className="size-6 rounded-full bg-canvas" />
            </span>
          </button> : null}
        </div>
        {!isOpen && (item.confirmedSeats ?? 0) > 0 ? <p className="mt-1 text-xs font-bold text-ink-soft">いまの予約（{item.confirmedSeats}人）はそのままです</p> : null}
      </div>
      {salesChange ? <div className="my-2 flex flex-wrap items-center gap-1.5 rounded-xl bg-leaf-pale px-3 text-sm font-bold text-moss">
        <span role="status" className="py-2">{changeNotice}</span>
        {!salesChange.undo && item.status === salesChange.desired ? <button type="button" disabled={disabled} onClick={() => onSales(salesChange.previous, true)}
          className="min-h-11 underline underline-offset-4 disabled:opacity-50">元に戻す</button> : null}
      </div> : null}
      <div ref={rows} className="mt-3 divide-y divide-line border-y border-line">
        {hasCounts ? <BookingRow item={item} href={!draftPreparation && canOpenBookings && hasBookings && !blocked ? withProvider("/host/bookings", providerId) : null} /> : null}
        {canReschedule ? <button type="button" disabled={disabled} data-calendar-pane="date" onClick={() => openPane("date")} aria-label="日時を変更" className={ROW}><strong>日時</strong><span className="ml-auto text-ink-soft">{item.localStartTime}</span><DetailArrow /></button> :
          <div className={ROW}><strong>日時</strong>{hasBookings ? <span className="text-xs text-muted">予約があるため変更できません</span> : null}</div>}
        {occurrenceRule && !draftPreparation ? <button type="button" data-calendar-pane="repeat" onClick={() => openPane("repeat")} className={ROW}>
          <strong>繰り返し</strong><span className="ml-auto text-ink-soft">{repeatLabel(occurrenceRule)}</span><DetailArrow />
        </button> : null}
        {channel ? <button type="button" data-calendar-pane="channels" onClick={() => openPane("channels")} className={ROW}>
          <strong>掲載先</strong><span className="ml-auto"><StatusPill status={channel} /></span><DetailArrow />
        </button> : null}
      </div>
    </> : null}
    {pane === "date" ? <form onSubmit={submitTime} className="grid min-w-0 gap-2">
      <fieldset disabled={disabled || !canReschedule} className="grid min-w-0 gap-3 rounded-xl bg-sand p-3">
        <label className="grid gap-1 text-sm font-bold">日付<input name="localDate" type="date" defaultValue={item.localDate} required className={CALENDAR_FIELD} /></label>
        <label className="grid gap-1 text-sm font-bold">開始<input name="localStartTime" type="time" defaultValue={item.localStartTime} required className={CALENDAR_FIELD} /></label>
        <button type="submit" className={consoleButtonClass("primary", "lg", "w-full disabled:opacity-50")}>保存</button>
      </fieldset>
    </form> : null}
    {pane === "repeat" && occurrenceRule ? <div className="space-y-2">
      <p className="font-extrabold">{repeatLabel(occurrenceRule)}</p>
      {occurrenceRule.endsOn !== occurrenceRule.startsOn ? <p>終了日 {occurrenceRule.endsOn ? dateLabel(occurrenceRule.endsOn) : "なし"}</p> : null}
      {canEdit && occurrenceRule.endsOn && occurrenceRule.endsOn !== occurrenceRule.startsOn && occurrenceRule.version !== undefined ? <details>
        <summary className="flex min-h-11 cursor-pointer items-center font-bold">終了日を外す</summary>
        <p className="mb-2 text-sm text-ink-soft">現在の終了日より先も、同じ曜日と時刻で開催枠を作ります。</p>
        <button type="button" disabled={disabled} className={consoleButtonClass("secondary", "lg", "disabled:opacity-50")}
          onClick={() => onCommand({ action: "removeRuleEnd", experienceId: occurrenceRule.experienceId, ruleId: occurrenceRule.id, expectedVersion: occurrenceRule.version }, item.localDate)}>終了日なしにする</button>
      </details> : null}
    </div> : null}
    {pane === "channels" ? <HostCalendarChannelDetails state={channelState} occurrenceId={item.id} /> : null}
    {!draftPreparation ? <div hidden={pane !== "occurrence" && pane !== "airbnb"}>
      <HostAirbnbGoogleSetup key={`${providerId}:${item.experienceId}:${item.id}`} providerId={providerId} productId={item.experienceId} occurrenceId={item.id}
        canManage={data.scope === "MEMBER" && data.google.canManage} onBusyChange={onAirbnbBusy} panelOpen={pane === "airbnb"}
        onPanelOpen={() => openPane("airbnb")} />
    </div> : null}
    {!canEdit && !draftPreparation && pane === "occurrence" ? <p className="mt-3 text-sm font-bold text-ink-soft">このカレンダーは変更できません</p> : null}
  </HostCalendarDialog>;
}

function ProductCover({ cover, title }: { cover: string | null | undefined; title: string }) {
  const [broken, setBroken] = useState(false);
  if (cover && !broken) return <Image src={cover} width={64} height={48} alt="" unoptimized onError={() => setBroken(true)} className="h-12 w-16 shrink-0 rounded-xl object-cover" />;
  return <span aria-hidden="true" className="grid h-12 w-16 shrink-0 place-items-center rounded-xl bg-leaf-pale text-lg font-extrabold text-moss">{Array.from(title)[0]}</span>;
}
