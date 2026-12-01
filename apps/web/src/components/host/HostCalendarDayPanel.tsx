import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { withProvider } from "@/lib/host/routes";
import { bookingDeadlineLabel, minutesPhrase, nowMs, occurrenceInTheWay, slotStatus, windowLabel } from "./add-slot";
import { availabilityLabel, dateLabel, timeLabel, todayInTokyo } from "./calendar-ui";
import { HostAirbnbGoogleSetup } from "./HostAirbnbGoogleSetup";
import { channelSummary, HostCalendarChannelDetails, type HostChannelState } from "./HostCalendarChannels";
import { CALENDAR_FIELD } from "./HostCalendarDialog";
import { repeatLabel, type SalesChange } from "./HostCalendarOccurrenceSheet";
import { HostIcon } from "./HostIcon";
import { HostEmptyState } from "./HostEmptyState";
import { HostRow } from "./HostRow";
import { HostSegmented } from "./HostSegmented";
import { HostSwitch } from "./HostSwitch";
import { DANGER_BUTTON } from "./HostBookingDialogs";
import { HostConfirmDialog } from "./HostConfirmDialog";
import { hostActionClass } from "./host-ui";
import { StatusPill } from "./ui";

type Occurrence = HostCalendarData["occurrences"][number];
type Pane = "occurrence" | "date" | "repeat" | "channels" | "airbnb";

const PANE_TITLES = { date: "日時を変更", repeat: "繰り返し", channels: "掲載先", airbnb: "Airbnb連携" } as const;
const PANE_ROW_LABELS = { date: "日時", repeat: "繰り返し", channels: "掲載先" } as const;

/** A fixed-size photo of the experience; the first letter on the leaf ground when it has none (or it fails to load). */
export function OccurrencePhoto({ cover, title, size }: { cover: string | null | undefined; title: string; size: "sm" | "lg" }) {
  const [broken, setBroken] = useState(false);
  const frame = size === "lg" ? "size-[88px]" : "size-[72px]";
  const pixels = size === "lg" ? 88 : 72;
  if (cover && !broken) return <Image src={cover} width={pixels} height={pixels} alt="" unoptimized onError={() => setBroken(true)} className={`${frame} shrink-0 rounded-2xl object-cover`} />;
  return <span aria-hidden="true" className={`text-heading grid ${frame} shrink-0 place-items-center rounded-2xl bg-leaf-pale text-moss`}>{Array.from(title)[0]}</span>;
}

/** The switch is 46×28; the label around it (and its padding) makes the area to press 44px or more without moving anything. */
export function SwitchHit({ id, children }: { id: string; children: ReactNode }) {
  return <label htmlFor={id} className="-m-2.5 grid cursor-pointer place-items-center p-2.5">{children}</label>;
}

/** What the seats row says about the booking state of one occurrence (the host sees seats only as a MEMBER). */
function seatsText(item: Occurrence, hasCounts: boolean) {
  return hasCounts && item.confirmedSeats !== undefined ? `${item.confirmedSeats} / ${item.capacity}人` : availabilityLabel(item.availabilityReason);
}

export interface HostOccurrenceDetailProps {
  item: Occurrence;
  data: HostCalendarData;
  editResetKey?: number;
  providerId: string;
  productEditBase: string;
  canOpenBookings: boolean;
  canOpenProduct: boolean;
  dataFresh: boolean;
  saving: boolean;
  pending: boolean;
  anchorsBusy: boolean;
  channelState: HostChannelState;
  salesChange: SalesChange | null;
  onCommand: (body: Record<string, unknown>, focusDate: string) => void;
  onSales: (desired: "OPEN" | "CLOSED", undo?: boolean) => void;
  onAirbnbBusy: (busy: boolean) => void;
  /** 掲載先の状態を読み直す（読んでいるだけで、保存しているものの版は動かさない）。 */
  onReloadChannels?: () => void;
}

/**
 * One occurrence, in the side column (lg and up) and in the bottom sheet (#839, host-airy-v1 Calendar.html): the photo, the time and the
 * experience, then 受付 → 予約 → 日時 → 繰り返し → 掲載先 → Airbnb. 日時・繰り返し・掲載先 open in place with a way back.
 * Mount it with `key={item.id}` so another occurrence starts at the top.
 */
export function HostOccurrenceDetail({
  item, data, providerId, productEditBase, canOpenBookings, canOpenProduct, dataFresh, saving, pending, anchorsBusy, channelState, salesChange, onCommand, onSales, onAirbnbBusy, onReloadChannels,
}: HostOccurrenceDetailProps) {
  const [pane, setPane] = useState<Pane>("occurrence");
  const [confirmingEnd, setConfirmingEnd] = useState(false);
  const stayEnd = useRef<HTMLButtonElement>(null);
  // The host's own edit of the day and time, with the version it was started on. Until there is one the fields show what the occurrence has now
  // (so another screen's change that is read in shows up), and a save is made against the version the edit began on, never a later one.
  const [edit, setEdit] = useState<{ date: string; time: string; version: number | null } | null>(null);
  const moveDate = edit?.date ?? item.localDate;
  const moveTime = edit?.time ?? item.localStartTime;
  const setMove = (date: string, time: string) => setEdit((current) => ({ date, time, version: current ? current.version : item.overrideVersion ?? null }));
  const previousPane = useRef<Pane | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const occurrenceRule = data.rules.find(({ id }) => id === item.ruleId);
  const product = data.experiences.find(({ id }) => id === item.experienceId);
  const canEdit = Boolean(data.canEdit && !data.preview);
  const blocked = saving || pending || anchorsBusy;
  const disabled = blocked || !dataFresh;
  const hasCounts = data.scope === "MEMBER" && item.confirmedSeats !== undefined;
  const confirmed = item.confirmedSeats ?? 0;
  const held = item.heldSeats ?? 0;
  const hasBookings = hasCounts && (confirmed > 0 || held > 0);
  const canReschedule = canEdit && item.canReschedule;
  // 繰り返しの回だけ：日時の変更も受付のスイッチも「この回だけ」に効く（繰り返しの設定とほかの回はそのまま）。
  const repeats = occurrenceRule !== undefined && occurrenceRule.endsOn !== occurrenceRule.startsOn;
  // 「この日で終わりにする」：終了日がまだ無いか、この日より後にある繰り返しだけ。
  const canEndHere = canEdit && repeats && occurrenceRule?.version !== undefined && (occurrenceRule.endsOn === undefined || occurrenceRule.endsOn > item.sourceLocalDate);
  const isOpen = item.status !== "CLOSED";
  const channel = channelSummary(channelState, item.id);
  const stateLabel = availabilityLabel(item.availabilityReason);
  const productHref = `${productEditBase}/${encodeURIComponent(item.experienceId)}`;
  const bookingsHref = canOpenBookings && hasBookings && !blocked ? withProvider("/host/bookings", providerId) : undefined;

  useEffect(() => {
    if (pane !== "occurrence" || !previousPane.current || !body.current) return;
    const target = previousPane.current === "airbnb"
      ? body.current.querySelector<HTMLElement>('[data-calendar-pane="airbnb"]')
      : Array.from(body.current.querySelectorAll<HTMLElement>("button")).find((button) => button.textContent?.startsWith(PANE_ROW_LABELS[previousPane.current as keyof typeof PANE_ROW_LABELS]));
    target?.focus({ preventScroll: true });
  }, [pane]);

  const openPane = (next: Pane) => { previousPane.current = next; setPane(next); };
  // The new day and time, checked before 保存 the way 追加 is (#866): not a start that has begun, not past the booking deadline, not on another open occurrence of the product.
  const moved = moveDate !== item.localDate || moveTime !== item.localStartTime;
  const moveStatus = moved && moveDate && moveTime ? slotStatus(moveDate, moveTime, item.bookingCutoffMinutes, nowMs()) : "ok";
  const moveInTheWay = moved && moveDate && moveTime
    ? occurrenceInTheWay(moveDate, moveTime, item.durationMinutes, data.occurrences.filter((other) => other.id !== item.id), item.experienceId) : null;
  const moveProblem = moveStatus === "past" ? "この日時は過ぎています。いまより後の日時にしてください。"
    : moveStatus === "closed" ? `この日時は受付が終わっています（開始の${minutesPhrase(item.bookingCutoffMinutes)}前までの受付です）。あとの日時にしてください。`
    : moveInTheWay ? `${moveInTheWay.localDate === moveDate ? "" : `${dateLabel(moveInTheWay.localDate)} `}${windowLabel(moveInTheWay.localStartTime, moveInTheWay.durationMinutes)} の開催と重なっています。日時を変えてください。` : null;
  const submitTime = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled || !canReschedule || moveProblem) return;
    // The version is the one the edit began on: nothing that reads again may move it (#875). An occurrence that changed since is refused as a conflict.
    onCommand({ action: "rescheduleOccurrence", occurrenceId: item.id, expectedVersion: edit ? edit.version : item.overrideVersion ?? null, localDate: moveDate, localStartTime: moveTime }, moveDate);
  };
  // 受付は ここまで (#866): the booking deadline of an open occurrence that has not begun, in the words of the bookings screen.
  const deadlineLine = isOpen && dataFresh && slotStatus(item.localDate, item.localStartTime, item.bookingCutoffMinutes, nowMs()) === "ok"
    ? <span className="block">受付は {bookingDeadlineLabel(item)} まで</span> : null;
  const salesMeta = isOpen
    ? <>{!dataFresh ? "確認中" : item.availabilityReason === "AVAILABLE" && hasCounts && item.availableSeats !== undefined ? `あと${item.availableSeats}人` : stateLabel}{deadlineLine}{repeats ? <span className="block">この回だけの設定です</span> : null}</>
    : <>新しい予約は入りません{confirmed > 0 ? <span className="block">いまの予約（{confirmed}人）はそのままです</span> : null}</>;
  // The switch is the host's own setting; what travelers can do may still be stopped (確認待ち・満席・締切), and the words say that, not 受付中.
  const salesTitle = !isOpen ? "受付を休止中" : !dataFresh || item.availabilityReason === "AVAILABLE" ? "予約を受付中" : "いまは受け付けていません";
  const productTitle = <span className="min-w-0 [overflow-wrap:anywhere]">{item.experienceTitle}</span>;

  return <div ref={body} className="space-y-6">
    {pane !== "occurrence" ? <div className="space-y-4">
      <button type="button" onClick={() => { setEdit(null); setPane("occurrence"); }} disabled={blocked} aria-label="詳細へ戻る" className={hostActionClass("link", { extra: "disabled:opacity-50" })}>‹ 詳細へ戻る</button>
      <h3 className="text-heading">{PANE_TITLES[pane]}</h3>
    </div> : null}
    {pane === "occurrence" ? <>
      <div className="flex min-w-0 items-center gap-5">
        <OccurrencePhoto cover={product?.cover} title={item.experienceTitle} size="lg" />
        <div className="min-w-0">
          <p className="text-section tabular-nums">{timeLabel(item.startUtc)}–{timeLabel(item.endUtc)}</p>
          {canOpenProduct && !blocked
            ? <Link href={withProvider(productHref, providerId)} className="text-meta flex min-h-11 items-center text-muted underline underline-offset-4 hover:text-ink">{productTitle}</Link>
            : <p className="text-meta text-muted">{productTitle}</p>}
        </div>
      </div>
      <div>
        <HostRow title={salesTitle} meta={salesMeta}
          trailing={canEdit ? <SwitchHit id={`calendar-sales-${item.id}`}><HostSwitch id={`calendar-sales-${item.id}`} aria-label="予約受付" checked={isOpen} disabled={disabled} onChange={(checked) => onSales(checked ? "OPEN" : "CLOSED")} /></SwitchHit> : undefined} />
        {salesChange ? <div className="mb-2 flex flex-wrap items-center gap-x-4 rounded-2xl bg-leaf-pale px-5 text-body text-moss">
          <span role="status" className="py-3">{salesChange.desired === "CLOSED" ? "受付を休止しました" : "受付を再開しました"}</span>
          {!salesChange.undo && item.status === salesChange.desired ? <button type="button" disabled={disabled} onClick={() => onSales(salesChange.previous, true)}
            className="text-action-sm min-h-11 underline underline-offset-4 disabled:opacity-50">元に戻す</button> : null}
        </div> : null}
        {hasCounts ? <HostRow title="予約" trailing={seatsText(item, hasCounts)} meta={held > 0 ? `手続き中 ${held}人` : undefined} href={bookingsHref} /> : null}
        <HostRow title="日時" trailing={item.localStartTime} meta={!canReschedule && hasBookings ? "予約があるため変更できません" : undefined}
          onClick={canReschedule && !disabled ? () => openPane("date") : undefined} />
        {occurrenceRule ? <HostRow title="繰り返し" trailing={repeatLabel(occurrenceRule)} onClick={blocked ? undefined : () => openPane("repeat")} /> : null}
        {channel ? <HostRow title="掲載先" trailing={<StatusPill status={channel} />} onClick={blocked ? undefined : () => openPane("channels")} /> : null}
      </div>
    </> : null}
    {pane === "date" ? <form onSubmit={submitTime} className="grid min-w-0 gap-2">
      {repeats ? <p className="text-body text-muted">この回だけ変わります。繰り返しの設定と、ほかの回はそのままです。</p> : null}
      <fieldset disabled={disabled || !canReschedule} className="grid min-w-0 gap-4 rounded-2xl bg-sand p-5">
        <label className="text-label grid gap-1">日付<input name="localDate" type="date" value={moveDate} min={todayInTokyo()} onChange={(event) => setMove(event.currentTarget.value, moveTime)} required className={CALENDAR_FIELD} /></label>
        <label className="text-label grid gap-1">開始<input name="localStartTime" type="time" value={moveTime} onChange={(event) => setMove(moveDate, event.currentTarget.value)} required className={CALENDAR_FIELD} /></label>
        {moveProblem ? <p role="alert" className="text-body rounded-xl bg-warn-pale px-3 py-2 text-warn">{moveProblem}</p> : null}
        <button type="submit" disabled={moveProblem !== null} className={hostActionClass("outline", { extra: "w-full disabled:opacity-50" })}>保存</button>
      </fieldset>
    </form> : null}
    {pane === "repeat" && occurrenceRule ? <div className="space-y-3">
      <p className="text-body">{repeatLabel(occurrenceRule)}</p>
      {occurrenceRule.endsOn !== occurrenceRule.startsOn ? <p className="text-body">終了日 {occurrenceRule.endsOn ? dateLabel(occurrenceRule.endsOn) : "なし"}</p> : null}
      {canEdit && occurrenceRule.endsOn && occurrenceRule.endsOn !== occurrenceRule.startsOn && occurrenceRule.version !== undefined ? <details>
        <summary className="text-action flex min-h-11 cursor-pointer items-center">終了日を外す</summary>
        <p className="text-body mb-3 text-muted">現在の終了日より先も、同じ曜日と時刻で開催を続けます。</p>
        <button type="button" disabled={disabled} className={hostActionClass("outline", { extra: "disabled:opacity-50" })}
          onClick={() => onCommand({ action: "removeRuleEnd", experienceId: occurrenceRule.experienceId, ruleId: occurrenceRule.id, expectedVersion: occurrenceRule.version }, item.localDate)}>終了日なしにする</button>
      </details> : null}
      {canEndHere ? <div className="space-y-2">
        <button type="button" disabled={disabled} onClick={() => setConfirmingEnd(true)} className={hostActionClass("outline", { extra: "disabled:opacity-50" })}>この日で終わりにする</button>
        <p className="text-meta text-muted">{dateLabel(item.sourceLocalDate)} までで終わり、それより後の開催はなくなります。予約や仮押さえがある日は終わりにできません。</p>
      </div> : null}
    </div> : null}
    {confirmingEnd && occurrenceRule ? <HostConfirmDialog title={`${dateLabel(item.sourceLocalDate)} で終わりにしますか？`}
      description="この日より後の開催はなくなります。この日までの開催と、その予約はそのままです。予約や仮押さえがある日は、終わりにできません。"
      focusRef={stayEnd} stayRef={stayEnd} confirm={<button type="submit" className={DANGER_BUTTON}>この日で終わりにする</button>}
      onConfirm={() => onCommand({ action: "setRuleEnd", experienceId: occurrenceRule.experienceId, ruleId: occurrenceRule.id, expectedVersion: occurrenceRule.version, endsOn: item.sourceLocalDate }, item.localDate)}
      onClose={() => setConfirmingEnd(false)} /> : null}
    {pane === "channels" ? <HostCalendarChannelDetails state={channelState} occurrenceId={item.id} onReload={onReloadChannels} /> : null}
    <div hidden={pane !== "occurrence" && pane !== "airbnb"}>
      <HostAirbnbGoogleSetup key={`${providerId}:${item.experienceId}:${item.id}`} providerId={providerId} productId={item.experienceId} occurrenceId={item.id}
        canManage={data.scope === "MEMBER" && data.google.canManage} onBusyChange={onAirbnbBusy} panelOpen={pane === "airbnb"} locked={blocked}
        onPanelOpen={() => openPane("airbnb")} />
    </div>
    {!canEdit && pane === "occurrence" ? <p className="text-body text-muted">このカレンダーは変更できません</p> : null}
  </div>;
}

export interface HostCalendarDayPanelProps {
  day: string;
  /** False until this range's data is on hand: nothing is claimed about the day (no 「開催はありません」). */
  ready: boolean;
  /** The read failed: the notice says so (with 再読込), and the panel does not also say it is loading. */
  failed: boolean;
  items: readonly Occurrence[];
  selected: Occurrence | null;
  warnedIds: ReadonlySet<string>;
  data: HostCalendarData | null;
  /** The list of the day's occurrences stays pressable only while nothing is being saved. */
  locked: boolean;
  showAdd: boolean;
  /** Why the day cannot be added to (a past day, or no start left before its deadline). */
  addNote?: string | null;
  canAdd: boolean;
  feedback: ReactNode;
  /**
   * Google's state in a sentence, at the foot (#860): where the host looks for it beside the calendar. It is a button to the
   * Google sheet (44px), the same one the header opens, and it stops while a save runs like every other way out of the day.
   */
  google: { readonly line: string; readonly dot: "none" | "ok" | "warn"; readonly disabled: boolean; readonly onOpen: (anchor: HTMLElement) => void } | null;
  onPick: (item: Occurrence) => void;
  onAdd: (anchor: HTMLElement) => void;
  detail: Omit<HostOccurrenceDetailProps, "item" | "data">;
}

/**
 * A switch that scrolls sideways (the day's occurrences, with four or more on a phone) says so (#866): a fade over the edge where more is, and one
 * line with the count. It looks at the scroller inside (`data-host-segmented`); the chosen item is brought into view when the choice changes.
 */
function ScrollHint({ count, chosenKey, children }: { count: number; chosenKey: string; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const scroller = root.current?.querySelector<HTMLElement>("[data-host-segmented]");
    if (!scroller) return;
    const update = () => setEdges({ left: scroller.scrollLeft > 2, right: scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 2 });
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    scroller.addEventListener("scroll", update, { passive: true });
    return () => { observer.disconnect(); scroller.removeEventListener("scroll", update); };
  }, [count]);
  useEffect(() => {
    root.current?.querySelector<HTMLElement>('[data-host-segmented] [aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [chosenKey]);
  const fade = "pointer-events-none absolute inset-y-0 z-10 w-12 from-sand to-transparent";
  return <div ref={root} className="space-y-1">
    <div className="relative">
      {children}
      {edges.left ? <span aria-hidden="true" data-scroll-more="left" className={`${fade} left-0 rounded-l-full bg-gradient-to-r`} /> : null}
      {edges.right ? <span aria-hidden="true" data-scroll-more="right" className={`${fade} right-0 rounded-r-full bg-gradient-to-l`} /> : null}
    </div>
    {edges.left || edges.right ? <p className="text-meta text-muted">この日の開催は{count}件あります。横にすべらせると、続きが見えます。</p> : null}
  </div>;
}

/** The body of the side column / sheet (#839): the day's occurrences (a list when there are several), the chosen one's detail, or 「開催はありません」. */
export function HostCalendarDayPanel({ day, ready, failed, items, selected, warnedIds, data, locked, showAdd, addNote = null, canAdd, feedback, google, onPick, onAdd, detail }: HostCalendarDayPanelProps) {
  return <div className="space-y-6">
    {feedback}
    {!ready || !data ? failed ? null : <p role="status" className="text-body text-muted">読み込んでいます…</p>
      : items.length === 0 ? <HostEmptyState title="開催はありません" text={showAdd ? undefined : addNote ?? "このカレンダーは変更できません"}
        action={showAdd ? <button type="button" aria-haspopup="dialog" disabled={!canAdd} onClick={(event) => onAdd(event.currentTarget)}
          className={hostActionClass("outline", { extra: "disabled:opacity-50" })}>この日に開催を追加</button> : undefined} />
      : <>
        {items.length > 1 ? <div inert={locked} className={locked ? "opacity-55" : undefined}><ScrollHint count={items.length} chosenKey={selected?.id ?? ""}>
          <HostSegmented label={`${dateLabel(day)}の開催`} current={selected?.id ?? ""} onSelect={(id) => { const entry = items.find((candidate) => candidate.id === id); if (entry) onPick(entry); }}
            items={items.map((entry) => ({ key: entry.id, label: `${timeLabel(entry.startUtc)}${items.some((other) => other.experienceId !== entry.experienceId) ? ` ${entry.experienceTitle}` : ""}${warnedIds.has(entry.id) ? " 要確認" : ""}` }))} />
        </ScrollHint></div> : null}
        {selected ? <HostOccurrenceDetail key={`${selected.id}:${detail.editResetKey ?? 0}`} item={selected} data={data} {...detail} /> : null}
      </>}
    {google ? <button type="button" aria-haspopup="dialog" disabled={google.disabled} onClick={(event) => google.onOpen(event.currentTarget)}
      className="text-meta sticky bottom-0 z-10 flex min-h-11 w-full items-center gap-2 border-t border-line bg-canvas text-left text-muted hover:text-ink disabled:opacity-55">
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${google.dot === "ok" ? "bg-moss" : google.dot === "warn" ? "bg-warn" : "bg-line"}`} />
      <span className="min-w-0 flex-1">{google.line}</span>
      <HostIcon name="chevronRight" className="size-4 shrink-0" />
    </button> : null}
  </div>;
}
