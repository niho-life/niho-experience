import { useRef, type KeyboardEvent, type TouchEvent } from "react";
import type { HostCalendarData } from "@/experience/calendar-contract";
import {
  availabilityLabel, dateLabel, dayHeading, dayOccurrences, dayTone, intervalForDay, keyboardDate, minutesLabel, monthStart, monthWeeks, occurrenceChipDetail, occurrenceDayTime,
  occurrenceTone, timeLabel, toneLabel, WEEKDAY_LABELS, type OccurrenceTone,
} from "./calendar-ui";
import { OccurrencePhoto, SwitchHit } from "./HostCalendarDayPanel";
import { HostSwitch } from "./HostSwitch";
import { hostActionClass } from "./host-ui";

type Occurrence = HostCalendarData["occurrences"][number];
type BusyInterval = HostCalendarData["busyIntervals"][number];

/** At most this many chips in a day of the PC grid; the rest are counted (「ほか N件」) and all of them are in the side column. */
const MAX_CHIPS = 3;
const HATCH = "[background-image:repeating-linear-gradient(135deg,transparent,transparent_5px,var(--color-line)_5px,var(--color-line)_6px)]";
const CHIP_TONES: Record<OccurrenceTone, string> = {
  open: "bg-leaf-pale text-ink",
  closed: "bg-sand text-muted",
  attention: "bg-warn-pale text-warn",
};
const DOT_TONES: Record<OccurrenceTone, string> = { open: "bg-moss", closed: "bg-line-strong", attention: "bg-warn" };

export interface HostCalendarMonthViewProps {
  /** Any day of the month shown. */
  month: string;
  today: string;
  selectedDay: string;
  occurrences: readonly Occurrence[];
  busyIntervals: readonly BusyInterval[];
  warnedIds: ReadonlySet<string>;
  cover: (experienceId: string) => string | null | undefined;
  /** More than one experience is shown: the chips name the experience. */
  multiProduct: boolean;
  /** This range's data is on hand. Until then the days are there but say nothing about what happens on them. */
  ready: boolean;
  /** Nothing is moved while a save is running or its result is unknown. */
  locked: boolean;
  /** The occurrence list on phones carries a switch for 受付. */
  canEditSales: boolean;
  salesDisabled: boolean;
  showAdd: boolean;
  /** Why the day cannot be added to (a past day, or no start left before its deadline), where the entrance would be. */
  addNote?: string | null;
  canAdd: boolean;
  /** `open`: the day was chosen on a grid that has no always-open side column to show it in (a tablet), so the day sheet opens too. */
  onSelectDay: (day: string, options: { open: boolean }) => void;
  onOpenOccurrence: (item: Occurrence) => void;
  onSales: (item: Occurrence, desired: "OPEN" | "CLOSED") => void;
  onAdd: (day: string, anchor: HTMLElement) => void;
  /** 「ほか N件」: the day's own view, where every occurrence of it is. */
  onOpenDayView: (day: string) => void;
  onMove: (direction: -1 | 1) => void;
}

function busyOn(day: string, busyIntervals: readonly BusyInterval[]) {
  return busyIntervals.some((item) => intervalForDay(item.startUtc, item.endUtc, day) !== null);
}

/** The date a day's button starts its name with. */
function dateName(day: string, today: string) {
  return dateLabel(day) + (day === today ? "（今日）" : "");
}

/**
 * What a day holds, in words. The phone's one-line label (`withChips` false) says every occurrence in full. The PC cell already shows the time and the
 * figures as its own text, so after it comes only what that text lacks: the experience names, the occurrences hidden behind 「ほか N件」, the warnings, Google.
 */
function dayDetail(day: string, items: readonly Occurrence[], busy: boolean, warnedIds: ReadonlySet<string>, ready: boolean, withChips: boolean) {
  if (!ready) return "";
  const parts: string[] = [];
  if (items.length === 0 && !busy) parts.push("開催なし");
  if (withChips) {
    parts.push(...new Set(items.map((item) => item.experienceTitle)));
    const hidden = items.slice(MAX_CHIPS);
    if (hidden.length > 0) parts.push(`ほかの回 ${hidden.map((item) => `${occurrenceDayTime(item, day)} ${occurrenceChipDetail(item)}`).join("、")}`);
    for (const item of items) if (warnedIds.has(item.id)) parts.push(`${occurrenceDayTime(item, day)} は掲載先の要確認`);
  } else {
    for (const item of items) parts.push(`${occurrenceDayTime(item, day)} ${item.experienceTitle} ${occurrenceChipDetail(item)}${warnedIds.has(item.id) ? "、掲載先の要確認" : ""}`);
  }
  if (busy) parts.push("Google の予定あり");
  return parts.join("、");
}

/**
 * 月 (#839, host-airy-v1 Calendar.html / SpCalendar.html). From md, a Monday-first grid of days with up to three chips each (time over seats or state);
 * on phones, seven columns of a date and one dot (open / closed / needs a look, also written in the label), and under it the chosen day's occurrences with the 受付 switch.
 * Moving the focus is by arrow keys; choosing is by Enter or Space. The side column (lg) or sheet shows the chosen day.
 */
export function HostCalendarMonthView({
  month, today, selectedDay, occurrences, busyIntervals, warnedIds, cover, multiProduct, ready, locked, canEditSales, salesDisabled, showAdd, addNote = null, canAdd, onSelectDay, onOpenOccurrence, onSales, onAdd, onOpenDayView, onMove,
}: HostCalendarMonthViewProps) {
  const weeks = monthWeeks(month);
  const days = weeks.flat();
  const inMonth = monthStart(month).slice(0, 7);
  const tabStop = days.includes(selectedDay) ? selectedDay : days.find((day) => day.startsWith(inMonth))!;
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const lastSwipe = useRef(0);
  const byDay = new Map(days.map((day) => [day, ready ? dayOccurrences(occurrences, day) : []] as const));
  const dayItems = byDay.get(selectedDay) ?? dayOccurrences(occurrences, selectedDay);

  const arrow = (event: KeyboardEvent<HTMLButtonElement>, day: string) => {
    const next = keyboardDate(day, event.key);
    if (!next) return;
    const target = event.currentTarget.closest('[role="group"]')?.querySelector<HTMLButtonElement>(`[data-month-day="${next}"]`);
    if (target) { event.preventDefault(); target.focus(); }
  };
  const stopSwipe = (event: TouchEvent) => {
    const origin = swipe.current;
    const finger = event.changedTouches[0];
    swipe.current = null;
    if (!origin || !finger) return;
    const dx = finger.clientX - origin.x;
    const dy = finger.clientY - origin.y;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4) { lastSwipe.current = Date.now(); onMove(dx < 0 ? 1 : -1); }
  };
  const afterSwipe = () => Date.now() - lastSwipe.current < 350;

  return <section aria-label={`${Number(inMonth.slice(5, 7))}月のカレンダー`} className="min-w-0 pb-12">
    <div className="hidden md:block">
      <div className="grid grid-cols-7" aria-hidden="true">
        {WEEKDAY_LABELS.map((weekday) => <p key={weekday} className="text-meta pb-3 pl-3 text-muted xl:pl-5">{weekday}</p>)}
      </div>
      <div className="grid grid-cols-7" role="group" aria-label="日付を選ぶ">
        {days.map((day) => {
          const items = byDay.get(day)!;
          const busy = ready && busyOn(day, busyIntervals);
          const selected = day === selectedDay;
          const shown = items.slice(0, MAX_CHIPS);
          const rest = items.length - shown.length;
          const out = !day.startsWith(inMonth);
          // The button's name is its own text (date first, the day's figures, then the extras), so what is read always contains what is seen.
          return <div key={day} className={`flex min-w-0 flex-col border-t transition-colors ${selected ? "rounded-2xl border-transparent shadow-[inset_0_0_0_2px_var(--color-ink)]" : "border-line hover:bg-sand/60"}`}>
            <button type="button" data-month-day={day} aria-pressed={selected} aria-current={day === today ? "date" : undefined} aria-disabled={locked || undefined}
              tabIndex={day === tabStop ? 0 : -1} onClick={() => onSelectDay(day, { open: true })} onKeyDown={(event) => arrow(event, day)}
              className="relative flex min-h-28 min-w-0 flex-1 flex-col items-stretch gap-1 p-1.5 text-left xl:p-2">
            <span className="sr-only">{dateName(day, today)}、</span>
            <span className={`text-label grid size-8 place-items-center rounded-full tabular-nums ${day === today ? "bg-ink text-canvas" : out || day < today ? "text-muted" : ""}`}>{Number(day.slice(8))}</span>
            {shown.map((item) => {
              const tone = occurrenceTone(item.availabilityReason, warnedIds.has(item.id));
              return <span key={item.id} className={`text-meta block min-w-0 rounded-xl px-2 py-1.5 xl:px-2.5 ${CHIP_TONES[tone]}`}>
                <b className="font-strong block whitespace-nowrap! tabular-nums">{occurrenceDayTime(item, day)}{tone === "attention" ? <span className="ml-1">!</span> : null}</b>
                <span className="block whitespace-nowrap! tabular-nums">{occurrenceChipDetail(item)}</span>
                {multiProduct ? <span className="block truncate!">{item.experienceTitle}</span> : null}
              </span>;
            })}
            {busy ? <span className={`text-meta block whitespace-nowrap! rounded-xl bg-sand px-2 py-1.5 text-muted xl:px-2.5 ${HATCH}`}>予定あり</span> : null}
            {ready ? <span className="sr-only">、{dayDetail(day, items, busy, warnedIds, ready, true)}</span> : null}
            </button>
            {rest > 0 ? <button type="button" aria-disabled={locked || undefined} onClick={() => onOpenDayView(day)}
              className="text-meta -mt-1 min-h-11 whitespace-nowrap! px-2 pb-1 text-left text-muted underline underline-offset-4 hover:text-ink xl:px-2.5">ほか{rest}件<span className="sr-only">、日表示で見る</span></button> : null}
          </div>;
        })}
      </div>
    </div>

    <div className="md:hidden">
      <div role="group" aria-label="日付を選ぶ" className="-mx-2 grid touch-pan-y grid-cols-7 gap-y-1 text-center" onTouchStart={(event) => {
        const finger = event.touches[0];
        swipe.current = finger && finger.clientX >= 24 && event.touches.length === 1 ? { x: finger.clientX, y: finger.clientY } : null;
      }} onTouchEnd={stopSwipe} onTouchCancel={() => { swipe.current = null; }}
      onClickCapture={(event) => { if (event.detail > 0 && afterSwipe()) { event.stopPropagation(); event.preventDefault(); } }}>
        {WEEKDAY_LABELS.map((weekday) => <p key={weekday} aria-hidden="true" className="text-meta pb-2 text-muted">{weekday}</p>)}
        {days.map((day) => {
          const items = byDay.get(day)!;
          const tone = dayTone(items.map((item) => ({ availabilityReason: item.availabilityReason, warned: warnedIds.has(item.id) })));
          const selected = day === selectedDay;
          const out = !day.startsWith(inMonth);
          const label = `${dateName(day, today)}${ready ? `、${dayDetail(day, items, busyOn(day, busyIntervals), warnedIds, ready, false)}` : ""}`;
          return <button key={day} type="button" data-month-day={day} aria-pressed={selected} aria-current={day === today ? "date" : undefined} aria-disabled={locked || undefined}
            aria-label={tone ? `${label}、${toneLabel(tone)}` : label} tabIndex={day === tabStop ? 0 : -1}
            onClick={() => onSelectDay(day, { open: false })} onKeyDown={(event) => arrow(event, day)}
            className="flex h-14 min-w-0 flex-col items-center gap-0.5">
            <span aria-hidden="true" className={`text-label grid size-10 place-items-center rounded-full tabular-nums ${selected ? "bg-ink text-canvas" : day === today ? "bg-sand" : out ? "text-muted" : ""}`}>{Number(day.slice(8))}</span>
            <span aria-hidden="true" className={`size-1.5 rounded-full ${tone ? DOT_TONES[tone] : "bg-transparent"}`} />
          </button>;
        })}
      </div>
      <section aria-label={`${dayHeading(selectedDay)}の開催`} className="mt-6 border-t border-line pt-7">
        <h2 className="text-section">{dayHeading(selectedDay)}</h2>
        {!ready ? <p role="status" className="text-body mt-5 text-muted">読み込んでいます…</p>
          : dayItems.length === 0 ? <div className="mt-5 space-y-4">
            <p className="text-body text-muted">開催はありません</p>
            {!showAdd && addNote ? <p className="text-meta text-muted">{addNote}</p> : null}
            {showAdd ? <button type="button" aria-haspopup="dialog" disabled={!canAdd} onClick={(event) => onAdd(selectedDay, event.currentTarget)}
              className={hostActionClass("outline", { extra: "disabled:opacity-50" })}>この日に開催を追加</button> : null}
          </div>
          : <ul className="mt-2">
            {dayItems.map((item) => {
              const isOpen = item.status !== "CLOSED";
              const counts = item.confirmedSeats !== undefined;
              return <li key={item.id} className="flex items-center gap-4 border-b border-line py-4 last:border-b-0">
                <button type="button" onClick={() => onOpenOccurrence(item)} aria-disabled={locked || undefined} className="flex min-h-[72px] min-w-0 flex-1 items-center gap-4 text-left">
                  <OccurrencePhoto cover={cover(item.experienceId)} title={item.experienceTitle} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="text-heading block tabular-nums">{timeLabel(item.startUtc)}–{timeLabel(item.endUtc)}</span>
                    <span className="text-meta block text-muted [overflow-wrap:anywhere]">{item.experienceTitle}</span>
                    <span className="text-meta block tabular-nums text-muted">{counts && item.availabilityReason === "AVAILABLE" ? occurrenceChipDetail(item) : counts ? `${item.confirmedSeats} / ${item.capacity}人 ・ ${availabilityLabel(item.availabilityReason)}` : availabilityLabel(item.availabilityReason)}</span>
                    {warnedIds.has(item.id) ? <span className="text-meta block text-warn">掲載先の要確認</span> : null}
                  </span>
                </button>
                {canEditSales ? <SwitchHit id={`calendar-list-sales-${item.id}`}><HostSwitch id={`calendar-list-sales-${item.id}`} aria-label={`${minutesLabel(intervalForDay(item.startUtc, item.endUtc, selectedDay)?.startMinutes ?? 0)} ${item.experienceTitle}の予約受付`}
                  checked={isOpen} disabled={salesDisabled || locked} onChange={(checked) => onSales(item, checked ? "OPEN" : "CLOSED")} /></SwitchHit> : null}
              </li>;
            })}
          </ul>}
      </section>
    </div>
  </section>;
}
