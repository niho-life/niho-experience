import Image from "next/image";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { nowMs, nextOpenSlot, occurrenceDates, occurrenceInTheWayOnDates, openIntervals, ruleSlotStatus, startMs, windowLabel } from "./add-slot";
import { addDays, dateLabel, minutesLabel, monthStart, weekDays, WEEKDAY_LABELS } from "./calendar-ui";
import { CALENDAR_FIELD, CALENDAR_ICON_BUTTON, HostCalendarDialog } from "./HostCalendarDialog";
import { HostCalendarMonth } from "./HostCalendarMonth";
import { DANGER_BUTTON } from "./HostBookingDialogs";
import { HostConfirmDialog } from "./HostConfirmDialog";
import { consoleButtonClass } from "./host-ui";
import { HostIcon } from "./HostIcon";
import { productTone } from "./HostWeekCalendar";

const WEEKDAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"] as const;
const REPEAT_CHOICES = { ONCE: "1回だけ", WEEKLY: "毎週", DAILY: "毎日", WEEKENDS: "土日", SELECTED_WEEKDAYS: "曜日を選ぶ" } as const;
const TIME_CHOICES = Array.from({ length: 48 }, (_, index) => minutesLabel(index * 30));
const REPEAT_OPTIONS = Object.entries(REPEAT_CHOICES) as [RepeatChoice, string][];
const CHIP = "inline-flex min-h-10 cursor-pointer items-center rounded-full border border-line-strong px-2.5 text-caption  has-checked:border-moss has-checked:bg-leaf-pale has-checked:text-moss has-focus-visible:outline-2 has-focus-visible:outline-moss";

function NumberField({ name, label, value, min, max, step = 1, onChange }: {
  name: string;
  label: string;
  value: string;
  min: number;
  max: number;
  step?: number;
  onChange: (value: string) => void;
}) {
  const nudge = (direction: -1 | 1) => {
    const next = Math.min(max, Math.max(min, Number(value) + direction * step));
    onChange(String(next));
  };
  return <div className="grid min-w-0 gap-1">
    <label htmlFor={`calendar-add-${name}`} className="text-label ">{label}</label>
    <div className="flex items-center gap-0.5">
      <button type="button" aria-label={`${label}を減らす`} onClick={() => nudge(-1)} className={`${CALENDAR_ICON_BUTTON} size-9 border border-line-strong bg-canvas`}>−</button>
      <input id={`calendar-add-${name}`} type="number" name={name} min={min} max={max} step={name === "bookingCutoffHours" ? "any" : 1}
        inputMode={name === "bookingCutoffHours" ? "decimal" : "numeric"} value={value} onChange={(event) => onChange(event.currentTarget.value)}
        required className={`${CALENDAR_FIELD} flex-1 px-1`} />
      <button type="button" aria-label={`${label}を増やす`} onClick={() => nudge(1)} className={`${CALENDAR_ICON_BUTTON} size-9 border border-line-strong bg-canvas`}><HostIcon name="plus" className="size-4" /></button>
    </div>
  </div>;
}

type CalendarWeekday = (typeof WEEKDAYS)[number];
type RepeatChoice = keyof typeof REPEAT_CHOICES;

function weekdayOf(day: string) {
  return WEEKDAYS[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7]!;
}

function addLabel(day: string, recurrence: RepeatChoice, weekdays: readonly CalendarWeekday[]) {
  switch (recurrence) {
    case "ONCE": return `${dateLabel(day).replace("(", "（").replace(")", "）")}に追加`;
    case "WEEKLY": return `毎週 ${WEEKDAY_LABELS[WEEKDAYS.indexOf(weekdayOf(day))]}に追加`;
    case "DAILY": return "毎日追加";
    case "WEEKENDS": return "毎週 土・日に追加";
    case "SELECTED_WEEKDAYS": return weekdays.length ? `毎週 ${WEEKDAYS.flatMap((id, index) => weekdays.includes(id) ? [WEEKDAY_LABELS[index]] : []).join("・")}に追加` : "曜日を選んで追加";
  }
}

function durationLabel(value: string) {
  const minutes = Number(value);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return `${hours ? `${hours}時間` : ""}${remainder || !hours ? `${remainder}分` : ""}`;
}

function ruleDefaults(rule: HostCalendarData["rules"][number] | undefined, startTime?: string) {
  return {
    localStartTime: startTime ?? rule?.localStartTime ?? "10:00",
    durationMinutes: String(rule?.durationMinutes ?? 90),
    capacity: String(rule?.capacity ?? 4),
    cutoffHours: String(rule ? rule.bookingCutoffMinutes / 60 : 2),
  };
}

/** The first day and time the sheet shows (#866): the one asked for if it is still open to booking and free, otherwise the next one that is. */
function firstSlot(data: HostCalendarData, experienceId: string, today: string, startDate: string, startTime: string | undefined) {
  const defaults = ruleDefaults(data.rules.find((rule) => rule.experienceId === experienceId), startTime);
  const slot = nextOpenSlot({
    day: startDate < today ? today : startDate, time: defaults.localStartTime, cutoffMinutes: Math.round(Number(defaults.cutoffHours) * 60),
    durationMinutes: Number(defaults.durationMinutes), now: nowMs(), occupied: openIntervals(data.occurrences, experienceId),
  });
  return { day: slot.day, settings: { ...defaults, localStartTime: slot.time }, moved: slot.moved || startDate < today };
}

export function HostCalendarAddSheet({ data, today, startDate, startTime, initialProduct, anchor, nearSlot, blocked, saving, canEdit, feedback, onSubmit, onClose }: {
  data: HostCalendarData;
  today: string;
  startDate: string;
  startTime?: string;
  initialProduct: string;
  anchor?: HTMLElement;
  nearSlot: boolean;
  blocked: boolean;
  saving: boolean;
  canEdit: boolean;
  feedback: ReactNode;
  onSubmit: (body: Record<string, unknown>, focusDate: string) => void;
  onClose: () => void;
}) {
  const [first] = useState(() => firstSlot(data, initialProduct, today, startDate, startTime));
  const [experienceId, setExperienceId] = useState(initialProduct);
  const [day, setDay] = useState(first.day);
  const [month, setMonth] = useState(monthStart(first.day));
  const [moved, setMoved] = useState(first.moved);
  // Once the host sets the day or the time themselves, switching experience keeps it; until then it follows the experience's own usual time.
  const [touched, setTouched] = useState(false);
  const [endDate, setEndDate] = useState("");
  const [discarding, setDiscarding] = useState(false);
  const stayRef = useRef<HTMLButtonElement>(null);
  const touchSlot = () => { setTouched(true); setMoved(false); };
  const changeDay = (nextDay: string) => { setDay(nextDay); setEndDate((current) => current && current < nextDay ? "" : current); };
  const [recurrence, setRecurrence] = useState<RepeatChoice>("ONCE");
  const [weekdays, setWeekdays] = useState<CalendarWeekday[]>([]);
  const [settings, setSettings] = useState(first.settings);
  const [picker, setPicker] = useState<"date" | "time" | null>(null);
  const dateButton = useRef<HTMLButtonElement>(null);
  const timeButton = useRef<HTMLButtonElement>(null);
  const settingsDetails = useRef<HTMLDetailsElement>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const repeats = recurrence !== "ONCE";
  const product = data.experiences.find(({ id }) => id === experienceId);
  const cutoffMinutes = Math.round(Number(settings.cutoffHours) * 60);
  const cutoffLabel = cutoffMinutes > 0 ? `${durationLabel(String(cutoffMinutes))}前` : "開始";
  const setField = (id: keyof typeof settings, value: string) => { if (id === "localStartTime") touchSlot(); setSettings((current) => ({ ...current, [id]: value })); };
  // What is wrong with the day and time chosen, said before the host presses 追加 (the server refuses only a start that has begun). A repeat is judged
  // by its own occurrence dates (a weekend rule added on a Tuesday starts on Saturday), not by the day it is added from.
  const durationMinutes = Number(settings.durationMinutes);
  const datesToCheck = occurrenceDates(day, recurrence, weekdays).filter((date) => !endDate || date <= endDate);
  const inTheWay = Number.isFinite(durationMinutes) && settings.localStartTime ? occurrenceInTheWayOnDates(datesToCheck, settings.localStartTime, durationMinutes, data.occurrences, experienceId) : null;
  const slot = settings.localStartTime ? ruleSlotStatus(datesToCheck, settings.localStartTime, cutoffMinutes, nowMs()) : "ok";
  const problem = slot === "past" ? "この日時は過ぎています。いまより後の日時にしてください。"
    : slot === "closed" ? `この日時は受付が終わっています（開始の${cutoffLabel}までの受付です）。あとの日時にするか、受付の締切を短くしてください。`
    : inTheWay ? `${inTheWay.localDate === day ? "" : `${dateLabel(inTheWay.localDate)} `}${windowLabel(inTheWay.localStartTime, inTheWay.durationMinutes)} の開催と重なっています。時刻か日付を変えてください。` : null;
  const busyStart = settings.localStartTime && Number.isFinite(durationMinutes) && data.scope === "MEMBER"
    ? data.busyIntervals.some((busy) => Date.parse(busy.startUtc) < startMs(day, settings.localStartTime) + durationMinutes * 60_000 && Date.parse(busy.endUtc) > startMs(day, settings.localStartTime)) : false;

  // A tap outside, Esc or 閉じる would throw the input away: when the host has changed something, ask first (#866).
  const dirty = touched || experienceId !== initialProduct || recurrence !== "ONCE" || weekdays.length > 0 || endDate !== "" || JSON.stringify(settings) !== JSON.stringify(first.settings);
  const requestClose = () => { if (dirty && !blocked) setDiscarding(true); else onClose(); };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canEdit || blocked) return;
    if (problem || ruleSlotStatus(datesToCheck, settings.localStartTime, cutoffMinutes, nowMs()) !== "ok") { setLocalError(problem ?? "この日時は受付が終わっています。あとの日時にしてください。"); return; }
    const endsOn = repeats ? endDate : day;
    const possibleDays = recurrence === "SELECTED_WEEKDAYS" ? weekdays : recurrence === "WEEKENDS" ? ["SATURDAY", "SUNDAY"] : [];
    if (recurrence === "SELECTED_WEEKDAYS" && possibleDays.length === 0) { setLocalError("曜日を選んでください。"); return; }
    const nextDates = Array.from({ length: 7 }, (_, index) => addDays(day, index));
    const focus = possibleDays.length ? nextDates.find((date) => possibleDays.includes(weekdayOf(date))) ?? day : day;
    if (endsOn && focus > endsOn) { setLocalError("終了日までに開催できる曜日を選んでください。"); return; }
    if (!settings.localStartTime || !settings.durationMinutes || !settings.capacity || !settings.cutoffHours) {
      setLocalError("開始時刻と所要時間、定員、受付の締切を入力してください。");
      return;
    }
    setLocalError(null);
    onSubmit({
      action: "createRule", experienceId, rule: {
        timeZone: "Asia/Tokyo", startsOn: day, ...(endsOn ? { endsOn } : {}),
        localStartTime: settings.localStartTime,
        durationMinutes: Number(settings.durationMinutes), capacity: Number(settings.capacity),
        bookingCutoffMinutes: cutoffMinutes,
        busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0,
        recurrence: recurrence === "SELECTED_WEEKDAYS" ? { kind: recurrence, weekdays } : { kind: recurrence === "ONCE" ? "WEEKLY" : recurrence },
      },
    }, focus);
  };

  return <>
  <HostCalendarDialog title="開催日を追加" anchor={anchor} positionBesideAnchor={nearSlot} onClose={requestClose} closeDisabled={blocked}>
    {feedback}
    {localError ? <p role="alert" className="mb-3 bg-warn-pale p-2 text-warn">{localError}</p> : null}
    <form onSubmit={submit} onInvalid={(event) => { if (settingsDetails.current?.contains(event.target as Node)) settingsDetails.current.open = true; }} className="space-y-2">
      <fieldset disabled={blocked} className="grid min-w-0 gap-3">
        {data.experiences.length > 1 ? <fieldset className="min-w-0"><legend className="mb-1 text-label  text-muted">体験</legend>
          <div className="flex flex-wrap gap-1.5">
            {data.experiences.map((product, index) => <label key={product.id} className={["text-label", (`relative inline-flex min-h-11 max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-3   has-focus-visible:outline-2 has-focus-visible:outline-moss ${product.id === experienceId ? "border-moss bg-leaf-pale text-moss" : "border-line-strong"}`)].filter(Boolean).join(" ")}>
              <input className="sr-only" type="radio" name="experienceId" value={product.id} checked={product.id === experienceId} onChange={() => {
                // Untouched: start again from where the sheet was opened, with this experience's usual time and its own openings.
                // Touched: the host's day and time stay, and only the experience's own duration, capacity and deadline follow.
                const next = firstSlot(data, product.id, today, touched ? day : startDate, touched ? settings.localStartTime : startTime);
                setExperienceId(product.id);
                if (touched) setSettings({ ...next.settings, localStartTime: settings.localStartTime });
                else {
                  changeDay(next.day);
                  setMonth(monthStart(next.day));
                  setSettings(next.settings);
                  setMoved(next.moved);
                }
              }} />
              <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${productTone(index).solid}`} />
              <span className="min-w-0 [overflow-wrap:anywhere]">{product.title}</span>
            </label>)}
          </div>
        </fieldset> : product ? <div className="flex min-w-0 items-center gap-2 text-body ">
          {product.cover ? <Image src={product.cover} alt="" width={48} height={36} unoptimized className="h-9 w-12 rounded-lg object-cover" /> :
            <span aria-hidden="true" className="grid h-9 w-12 shrink-0 place-items-center rounded-lg bg-leaf-pale text-moss">{Array.from(product.title)[0]}</span>}
          <span className="min-w-0 [overflow-wrap:anywhere]">{product.title}</span>
        </div> : null}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" aria-expanded={picker === "date"} ref={dateButton}
            onClick={() => setPicker(picker === "date" ? null : "date")}
            className="min-h-12 rounded-xl border border-line-strong px-3 py-1 text-left">
            <span className="block text-action-sm  text-muted">日付</span><strong className="text-action-sm">{dateLabel(day)}</strong>
          </button>
          <div className="flex min-w-0 items-center rounded-xl border border-line-strong pl-2">
            <label className="min-w-0 flex-1 text-label  text-muted">
              <span className="block">開始</span>
              <input name="localStartTime" type="time" required value={settings.localStartTime}
                onChange={(event) => setField("localStartTime", event.currentTarget.value)}
                className="min-h-7 w-full min-w-0 p-0 text-body  text-ink  [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-date-and-time-value]:text-left" />
            </label>
            <button type="button" aria-label="開始時刻の候補（30分刻み）" aria-expanded={picker === "time"} ref={timeButton}
              onClick={() => setPicker(picker === "time" ? null : "time")} className={`${CALENDAR_ICON_BUTTON} size-9`}><HostIcon name="chevronDown" className="size-4" /></button>
          </div>
        </div>
        {picker === "date" ? <div className="rounded-xl border border-line p-1">
          <HostCalendarMonth month={month} onMonth={setMonth} today={today} selectedDate={day} highlightedWeek={weekDays(day)} minDate={today}
            onSelect={(date) => { changeDay(date); touchSlot(); setMonth(monthStart(date)); setPicker(null); dateButton.current?.focus(); }} />
        </div> : null}
        {picker === "time" ? <div role="group" aria-label="開始時刻を選ぶ" className="grid max-h-44 grid-cols-4 gap-1 overflow-y-auto rounded-xl border border-line p-1">
          {TIME_CHOICES.map((time) => <button key={time} type="button" aria-pressed={time === settings.localStartTime}
            onClick={() => { setField("localStartTime", time); setPicker(null); timeButton.current?.focus(); }}
            className={["text-action-sm", (`min-h-10 rounded-lg   tabular-nums ${time === settings.localStartTime ? "bg-leaf-pale text-moss" : "hover:bg-sand"}`)].filter(Boolean).join(" ")}>{time}</button>)}
        </div> : null}
        <fieldset>
          <legend className="mb-1 text-label  text-muted">繰り返し</legend>
          <div className="flex flex-wrap gap-1">
            {REPEAT_OPTIONS.map(([value, label]) => <label key={value} className={CHIP}>
              <input type="radio" name="recurrence" value={value} checked={recurrence === value} onChange={() => setRecurrence(value)} className="sr-only" />{label}
            </label>)}
          </div>
        </fieldset>
        {recurrence === "SELECTED_WEEKDAYS" ? <fieldset className="min-w-0"><legend className="mb-1 text-label  text-muted">曜日</legend>
          <div className="grid grid-cols-7 gap-1">
            {WEEKDAYS.map((id, index) => <label key={id} className="grid min-h-11 min-w-0 cursor-pointer place-items-center rounded-full border border-line-strong text-label  has-checked:border-moss has-checked:bg-leaf-pale has-checked:text-moss has-focus-visible:outline-2 has-focus-visible:outline-moss">
              <input type="checkbox" checked={weekdays.includes(id)} onChange={(event) => {
                const checked = event.currentTarget.checked;
                setWeekdays((current) => checked ? [...current, id] : current.filter((value) => value !== id));
              }} className="sr-only" />{WEEKDAY_LABELS[index]}
            </label>)}
          </div>
        </fieldset> : null}
        {repeats ? <div className="grid gap-1">
          <label className="grid gap-1 text-label ">終了日（任意）<input name="endsOn" type="date" min={day} value={endDate} onChange={(event) => setEndDate(event.currentTarget.value)} className={CALENDAR_FIELD} /></label>
          <p className="text-meta text-muted">{endDate ? `${dateLabel(endDate)} までで終わります。` : "終了日なし（ずっと続きます）。あとから「この日で終わりにする」で終えられます。"}</p>
        </div> : null}
        <details ref={settingsDetails} className="group rounded-xl bg-sand px-3">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 py-1 text-action-sm  [&::-webkit-details-marker]:hidden">
            <span>{durationLabel(settings.durationMinutes)} ・ 定員{settings.capacity}人 ・ {cutoffLabel}まで受付</span>
            <HostIcon name="chevronDown" className="size-4 text-muted group-open:rotate-180" />
          </summary>
          <div className="grid min-w-0 gap-2 pb-3">
            <NumberField name="durationMinutes" label="所要時間（分）" min={1} max={1440} step={15} value={settings.durationMinutes} onChange={(value) => setField("durationMinutes", value)} />
            <NumberField name="capacity" label="定員（人）" min={1} max={1000} value={settings.capacity} onChange={(value) => setField("capacity", value)} />
            <NumberField name="bookingCutoffHours" label="予約受付の締切（開始の何時間前）" min={0} max={8760} value={settings.cutoffHours} onChange={(value) => setField("cutoffHours", value)} />
          </div>
        </details>
      </fieldset>
      <div className="sticky bottom-0 z-10 space-y-2 bg-canvas py-1">
        {moved && !problem ? <p role="status" className="text-meta text-muted">受付の締切に間に合い、ほかの開催と重ならない、次の日時にしました。</p> : null}
        {problem ? <p role="alert" data-add-problem className="text-body rounded-xl bg-warn-pale px-3 py-2 text-warn">{problem}</p> : null}
        {!problem && busyStart ? <p role="status" className="text-meta text-muted">この時間には Google の予定があります。予約は入りません。</p> : null}
        <button type="submit" disabled={blocked || !canEdit || problem !== null || (recurrence === "SELECTED_WEEKDAYS" && weekdays.length === 0)} className={consoleButtonClass("primary", "lg", "w-full disabled:opacity-50")}>{saving ? "保存中…" : addLabel(day, recurrence, weekdays)}</button>
      </div>
    </form>
  </HostCalendarDialog>
  {discarding ? <HostConfirmDialog title="入力を捨てますか？" description="追加の入力は、まだ保存されていません。閉じると、いまの入力は消えます。" focusRef={stayRef} stayRef={stayRef}
    confirm={<button type="submit" className={DANGER_BUTTON}>入力を捨てる</button>} onConfirm={onClose} onClose={() => setDiscarding(false)} /> : null}
  </>;
}
