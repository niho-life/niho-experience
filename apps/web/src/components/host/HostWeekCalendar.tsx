import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type TouchEvent } from "react";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { availabilityLabel, calendarTimeRange, compactAvailabilityLabel, dateLabel, intervalForDay, minutesLabel, occurrenceChipDetail, occurrenceTone, overlapLayout, timeLabel, WEEKDAY_LABELS, type DayInterval } from "./calendar-ui";
import { HostIcon } from "./HostIcon";

type Occurrence = HostCalendarData["occurrences"][number];
type BusyInterval = HostCalendarData["busyIntervals"][number];
const HIT_HEIGHT = 44;
/** ホストの画面（#839、host-airy-v1 CalendarWeek.html）: 1 時間 72px、枠は 3 行（時刻・体験名・人数か状態）が切れない高さ。 */
const AIRY_HOUR_HEIGHT = 72;
const AIRY_MIN_FRAME = 56;
/** 携帯の週は 7 列が細く、枠は時刻と人数の 2 行だけ。1 画面に収まる高さ（従来どおりコンテナから決める）に、この最小の枠を置く。 */
const AIRY_PHONE_MIN_FRAME = 48;
const AIRY_THREE_LINES = 80;
const HATCH = "[background-image:repeating-linear-gradient(135deg,transparent,transparent_5px,var(--color-line)_5px,var(--color-line)_6px)]";

const PRODUCT_TONES = [
  { outline: "border-moss text-moss", pale: "bg-leaf-pale", solid: "bg-moss" },
  { outline: "border-info text-info", pale: "bg-info-pale", solid: "bg-info" },
  { outline: "border-warn text-warn", pale: "bg-warn-pale", solid: "bg-warn" },
  { outline: "border-ink-soft text-ink", pale: "bg-sand", solid: "bg-ink-soft" },
  { outline: "border-danger text-danger", pale: "bg-danger-pale", solid: "bg-danger" },
] as const;

export function productTone(index: number) {
  return PRODUCT_TONES[index % PRODUCT_TONES.length]!;
}

interface CalendarSlot extends DayInterval {
  readonly id: string;
  readonly item: Occurrence;
}

function slotsForDay(day: string, occurrences: readonly Occurrence[]): CalendarSlot[] {
  return occurrences.flatMap((item) => {
    const interval = intervalForDay(item.startUtc, item.endUtc, day);
    return interval ? [{ ...interval, id: item.id, item }] : [];
  });
}

function slotGroups(slots: readonly CalendarSlot[], minMinutes: number): CalendarSlot[][] {
  const groups: CalendarSlot[][] = [];
  let groupEnd = -1;
  for (const slot of [...slots].sort((a, b) => a.startMinutes - b.startMinutes || a.endMinutes - b.endMinutes)) {
    if (slot.startMinutes >= groupEnd) groups.push([]);
    groups.at(-1)!.push(slot);
    groupEnd = Math.max(groupEnd, slot.endMinutes, slot.startMinutes + minMinutes);
  }
  return groups;
}

function slotStyle(item: Occurrence, index: number) {
  const tone = productTone(index);
  switch (item.availabilityReason) {
    case "AVAILABLE": return `${tone.outline} ${(item.confirmedSeats ?? 0) > 0 || (item.heldSeats ?? 0) > 0 ? tone.pale : "bg-canvas"}`;
    case "INSUFFICIENT_CAPACITY":
    case "GROUP_RESERVED": return `${tone.outline} ${tone.solid} !text-white`;
    case "MANUALLY_CLOSED":
    case "RESOURCE_INACTIVE": return "border-dashed border-line-strong bg-sand text-ink";
    case "BOOKING_CUTOFF_REACHED": return "border-line-strong bg-canvas text-muted";
    case "GOOGLE_BUSY":
    case "RESOURCE_BUSY":
    case "RESOURCE_GOOGLE_BUSY": return `${tone.outline} bg-sand ${HATCH}`;
    default: return "border-warn bg-warn-pale text-warn";
  }
}

/** 枠の面。濃い緑の枠線はやめ、受付中は leaf-pale の面、止まっているものは sand、確認が要るものは warn-pale。色だけでなく文字（時刻・人数か状態）でも伝える。 */
function airySlotStyle(item: Occurrence, warned: boolean) {
  if (occurrenceTone(item.availabilityReason, warned) === "attention") return "bg-warn-pale text-warn";
  switch (item.availabilityReason) {
    case "AVAILABLE": return "bg-leaf-pale text-ink";
    case "GOOGLE_BUSY":
    case "RESOURCE_BUSY":
    case "RESOURCE_GOOGLE_BUSY": return `bg-sand text-muted ${HATCH}`;
    default: return "bg-sand text-muted";
  }
}

const AIRY_SLOT_CLASS = "absolute z-[2] flex min-w-0 flex-col justify-start overflow-hidden rounded-2xl px-0.5 py-1 text-left text-meta tabular-nums hover:brightness-[0.97] focus-visible:z-10 md:px-3 md:py-2";
const SLOT_CLASS = "absolute z-[2] flex min-w-0 flex-col justify-center overflow-hidden rounded-md border-[1.5px] px-px text-left text-meta   tabular-nums hover:brightness-[0.96] focus-visible:z-10 md:rounded-lg md:px-2 ";

export function HostWeekCalendar({ airy = false, selectedId = null, locked = false, days, selectedDay, view, today, occurrences, busyIntervals, productIndexes, warnedIds, showAdd, canAdd, onAdd, onOpen, onMove, onSelectDay }: {
  /** The host's screen (#839). False keeps the earlier look, which the admin screen still uses. */
  airy?: boolean;
  selectedId?: string | null;
  /** A save is running or its result is unknown: nothing here moves to another occurrence or day. */
  locked?: boolean;
  days: readonly string[];
  selectedDay: string;
  view: "week" | "day";
  today: string;
  occurrences: readonly Occurrence[];
  busyIntervals: readonly BusyInterval[];
  productIndexes: ReadonlyMap<string, number>;
  warnedIds: ReadonlySet<string>;
  showAdd: boolean;
  canAdd: boolean;
  onAdd: (day: string, time: string, anchor: HTMLElement) => void;
  onOpen: (item: Occurrence, anchor: HTMLElement) => void;
  onMove: (direction: -1 | 1) => void;
  onSelectDay: (day: string) => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const lastSwipe = useRef(0);
  const [hourHeight, setHourHeight] = useState(48);
  const [roomy, setRoomy] = useState(false);
  const hit = !airy ? HIT_HEIGHT : roomy ? AIRY_MIN_FRAME : AIRY_PHONE_MIN_FRAME;
  const [now, setNow] = useState<Date | null>(null);
  const [activeCell, setActiveCell] = useState<{ day: string; minutes: number; mode: "hover" | "press" } | null>(null);
  const isWeek = view === "week";
  const viewDays = useMemo(() => isWeek ? days : [selectedDay], [days, isWeek, selectedDay]);
  const calendar = useMemo(() => viewDays.map((day) => ({
    day,
    slots: slotsForDay(day, occurrences),
    busy: busyIntervals.flatMap((item) => {
      const interval = intervalForDay(item.startUtc, item.endUtc, day);
      return interval ? [interval] : [];
    }),
  })), [busyIntervals, occurrences, viewDays]);
  const range = calendarTimeRange(calendar.flatMap(({ slots, busy }) => [...slots, ...busy]));
  const top = (minutes: number) => ((minutes - range.startMinutes) / 60) * hourHeight;
  const height = (slot: DayInterval) => Math.max(hit, top(slot.endMinutes) - top(slot.startMinutes) - 2);
  const firstTop = airy ? Math.min(Infinity, ...calendar.flatMap(({ slots }) => slots.map((slot) => top(slot.startMinutes)))) : Infinity;
  const scrolled = useRef(false);
  const lastSlotEdge = Math.max(0, ...calendar.flatMap(({ slots }) => slots.map((slot) => top(slot.startMinutes) + height(slot))));
  const gridHeight = Math.max(top(range.endMinutes) + 10, lastSlotEdge);
  const hours = Array.from({ length: (range.endMinutes - range.startMinutes) / 60 + 1 }, (_, index) => range.startMinutes + index * 60);
  const halfHours = Array.from({ length: (range.endMinutes - range.startMinutes) / 30 }, (_, index) => range.startMinutes + index * 30);
  const nowLabel = now ? timeLabel(now.toISOString()) : null;
  const nowMinutes = nowLabel ? Number(nowLabel.slice(0, 2)) * 60 + Number(nowLabel.slice(3)) : null;

  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const wide = window.matchMedia("(min-width: 768px)");
    // The host's screen opens a taller hour from md (three-line frames); a phone keeps the week on one screen.
    const resize = () => {
      const tall = airy && wide.matches;
      setRoomy(tall);
      setHourHeight(tall ? AIRY_HOUR_HEIGHT : Math.max(42, Math.floor((element.clientHeight - 20) / 12)));
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, [airy]);
  // Open on the first occurrence of the week, not on the empty morning above it (once; after that the host's own scrolling stays).
  useEffect(() => {
    if (!airy || scrolled.current || !Number.isFinite(firstTop)) return;
    scrolled.current = true;
    scroll.current?.scrollTo({ top: Math.max(0, firstTop - 24) });
  }, [airy, firstTop]);
  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 30_000);
    const initial = window.setTimeout(() => setNow(new Date()), 0);
    return () => { window.clearInterval(interval); window.clearTimeout(initial); };
  }, []);

  const stopSwipe = (event: TouchEvent) => {
    const origin = touchStart.current;
    const finger = event.changedTouches[0];
    touchStart.current = null;
    if (!origin || !finger) return;
    const dx = finger.clientX - origin.x;
    const dy = finger.clientY - origin.y;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      lastSwipe.current = Date.now();
      setActiveCell(null);
      onMove(dx < 0 ? 1 : -1);
    }
  };

  const occurrenceButton = (slot: CalendarSlot, day: string, placement: CSSProperties, className: string) => {
    const { item } = slot;
    const state = availabilityLabel(item.availabilityReason);
    const warned = warnedIds.has(item.id);
    const fullTime = `${timeLabel(item.startUtc)}–${timeLabel(item.endUtc)}`;
    const compactState = item.availabilityReason === "AVAILABLE" && item.confirmedSeats !== undefined ? `${item.confirmedSeats}/${item.capacity}` : compactAvailabilityLabel(item.availabilityReason);
    // `truncate!`: the host screens set `text-wrap: pretty` on every text-meta (globals.css), which would undo the plain `truncate`'s nowrap.
    if (airy) {
      const frameHeight = Number(placement.height);
      const selected = item.id === selectedId;
      const detail = occurrenceChipDetail(item);
      return <button type="button" key={slot.id} aria-pressed={selected} aria-disabled={locked || undefined} onClick={(event) => onOpen(item, event.currentTarget)}
        className={`${AIRY_SLOT_CLASS} ${airySlotStyle(item, warned)} ${selected ? "shadow-[inset_0_0_0_2px_var(--color-ink)]" : ""} ${className}`} style={placement}>
        <span className="sr-only">{dateLabel(day)}</span>
        <span className="text-meta font-strong block max-w-full overflow-hidden whitespace-nowrap! md:text-label">{isWeek ? minutesLabel(slot.startMinutes) : fullTime}{warned ? <span aria-hidden="true" className="ml-1">!</span> : null}</span>
        <span className={frameHeight >= AIRY_THREE_LINES ? "text-meta block max-w-full truncate!" : "sr-only"}>{item.experienceTitle}</span>
        <span className="text-meta font-strong block max-w-full truncate!">{isWeek ? <><span className="md:hidden">{compactState}</span><span className="hidden md:inline">{detail}</span></> : detail}</span>
        <span className="sr-only">{isWeek ? `${fullTime} ` : ""}{state}</span>
        {warned ? <span className="sr-only">掲載先の要確認</span> : null}
      </button>;
    }
    return <button type="button" key={slot.id} onClick={(event) => onOpen(item, event.currentTarget)}
      className={`${SLOT_CLASS} ${slotStyle(item, productIndexes.get(item.experienceId) ?? 0)} ${className}`} style={placement}>
      <span className="sr-only">{dateLabel(day)}</span>
      <span className="max-w-full whitespace-nowrap">{isWeek ? <><span className="md:hidden">{minutesLabel(slot.startMinutes)}</span><span className="hidden md:inline">{fullTime}</span></> : fullTime}</span>
      {isWeek ? <span className="text-caption max-w-full whitespace-nowrap md:hidden">{compactState}</span> : null}
      <span className={`max-w-full truncate ${isWeek ? "sr-only md:not-sr-only" : "block"}`}>{item.experienceTitle}</span>
      <span className={`max-w-full truncate ${isWeek ? "sr-only md:not-sr-only" : "block"}`}>
        {state}{compactState !== state ? ` ・ ${compactState}` : ""}
      </span>
      {isWeek ? <span className="sr-only md:hidden">{fullTime}</span> : null}
      {warned ? <>
        <span aria-hidden="true" className="absolute top-0 right-0 grid size-3 place-items-center rounded-bl bg-warn-pale text-action-sm text-warn md:size-4">!</span>
        <span className="sr-only">掲載先の要確認</span>
      </> : null}
    </button>;
  };

  return <section aria-label={isWeek ? "週カレンダー" : `${dateLabel(selectedDay)}の日カレンダー`} className={`flex min-h-0 min-w-0 flex-1 flex-col${airy ? " px-2 sm:px-6 xl:px-12" : ""}`}
    onTouchStart={(event) => {
      const finger = event.touches[0];
      touchStart.current = finger && finger.clientX >= 24 && event.touches.length === 1 ? { x: finger.clientX, y: finger.clientY } : null;
    }} onTouchEnd={stopSwipe} onTouchCancel={() => { touchStart.current = null; }}
    onClickCapture={(event) => { if (event.detail > 0 && Date.now() - lastSwipe.current < 350) { event.stopPropagation(); event.preventDefault(); } }}>
    <div role="group" aria-label="日を選ぶ" className={`grid shrink-0 border-b border-line ${isWeek ? "grid-cols-[36px_repeat(7,minmax(0,1fr))] md:grid-cols-[62px_repeat(7,minmax(0,1fr))]" : airy ? "grid-cols-7 px-4 md:px-14" : "grid-cols-7 px-2 md:px-14"}`}>
      {isWeek ? <span aria-hidden="true" /> : null}
      {days.map((day, index) => <button key={day} type="button" data-calendar-day={day} onClick={() => { setActiveCell(null); onSelectDay(day); }} aria-disabled={locked || undefined}
        aria-label={`${WEEKDAY_LABELS[index]} ${Number(day.slice(8))}、${dateLabel(day)}の日表示`} aria-pressed={isWeek ? undefined : day === selectedDay} aria-current={day === today ? "date" : undefined}
        className={airy
          ? `flex min-h-[60px] flex-col items-center justify-center gap-0.5 py-1 hover:bg-sand/60 md:min-h-[72px] md:gap-1 md:py-2 ${isWeek ? "border-l border-line" : ""}`
          : `flex min-h-[52px] flex-col items-center justify-center gap-0.5 hover:bg-sand md:min-h-11 md:flex-row md:gap-2 ${isWeek ? "border-l border-line" : ""}`}>
        <span aria-hidden="true" className={airy ? "text-meta text-muted" : "text-action-sm text-muted"}>{WEEKDAY_LABELS[index]}</span>
        {airy
          ? <strong className={`text-label grid size-8 place-items-center rounded-full tabular-nums md:text-heading md:size-10 ${day === today ? "bg-ink text-canvas" : !isWeek && day === selectedDay ? "shadow-[inset_0_0_0_2px_var(--color-ink)]" : ""}`}>{Number(day.slice(8))}</strong>
          : <strong className={["text-action", (`grid size-7 place-items-center rounded-full  tabular-nums ${!isWeek && day === selectedDay ? "bg-ink text-canvas" : day === today ? "bg-leaf-pale text-moss" : ""}`)].filter(Boolean).join(" ")}>{Number(day.slice(8))}</strong>}
      </button>)}
    </div>
    <div ref={scroll} data-calendar-scroll role="region" aria-label="時間帯をスクロール" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain focus-visible:outline-offset-[-3px]">
      <div className={`grid pt-2.5 ${isWeek ? "grid-cols-[36px_repeat(7,minmax(0,1fr))] md:grid-cols-[62px_repeat(7,minmax(0,1fr))]" : "grid-cols-[50px_minmax(0,1fr)] pr-3 md:grid-cols-[62px_minmax(0,1fr)] md:pr-6"}`}>
        <div aria-hidden="true" className="relative" style={{ height: gridHeight }}>
          {hours.map((minutes) => <span key={minutes} className="absolute right-1 -translate-y-1/2 text-meta  text-muted tabular-nums md:right-2 " style={{ top: top(minutes) }}>{minutesLabel(minutes)}</span>)}
        </div>
        {calendar.map(({ day, slots, busy }) => {
          const minMinutes = (hit / hourHeight) * 60;
          const layout = overlapLayout(slots.map((slot) => ({ ...slot, endMinutes: Math.max(slot.endMinutes, slot.startMinutes + minMinutes) })));
          const addSlots = showAdd ? halfHours.filter((minutes) => {
            const time = minutesLabel(minutes);
            const inFuture = Date.parse(`${day}T${time}:00+09:00`) > (now?.valueOf() ?? Date.now());
            return inFuture && ![...slots, ...busy].some((slot) => slot.startMinutes < minutes + 30 && slot.endMinutes > minutes);
          }) : [];
          return <div key={day} className={`relative touch-pan-y border-l border-line ${day === today && !airy ? "bg-leaf-pale/50" : ""}`} style={{
            height: gridHeight, backgroundImage: "linear-gradient(to bottom, var(--color-line) 1px, transparent 1px)", backgroundSize: `100% ${hourHeight}px`,
          }}>
            {addSlots.map((minutes, index) => {
              const active = activeCell?.day === day && activeCell.minutes === minutes;
              const time = minutesLabel(minutes);
              const open = (event: MouseEvent<HTMLButtonElement>) => {
                if (!canAdd) return;
                if (active || event.detail === 0) onAdd(day, time, event.currentTarget);
                else {
                  setActiveCell({ day, minutes, mode: "press" });
                  if (event.currentTarget !== document.activeElement) event.currentTarget.focus({ preventScroll: true });
                }
              };
              return <button type="button" key={minutes} data-calendar-cell={`${day}T${time}`} tabIndex={index === 0 || active ? 0 : -1}
                aria-label={`${dateLabel(day)} ${time}に開催日を追加`} aria-disabled={!canAdd} onClick={open}
                onPointerEnter={(event) => { if (canAdd && event.pointerType === "mouse") setActiveCell({ day, minutes, mode: "hover" }); }}
                onPointerLeave={() => { if (active && activeCell?.mode === "hover") setActiveCell(null); }}
                onKeyDown={(event) => {
                  if (!canAdd) return;
                  const direction = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
                  if (!direction) return;
                  const next = addSlots[index + direction];
                  if (next === undefined) return;
                  event.preventDefault();
                  setActiveCell({ day, minutes: next, mode: "press" });
                  event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-calendar-cell="${day}T${minutesLabel(next)}"]`)?.focus();
                }}
                className={["text-action-sm", (`absolute inset-x-0 grid place-content-center justify-items-center rounded-md text-center    tabular-nums focus-visible:z-[3] focus-visible:bg-leaf-pale ${active ? "z-[3] bg-leaf text-ink md:bg-leaf-pale md:text-moss" : ""}`)].filter(Boolean).join(" ")}
                style={{ top: top(minutes), height: active ? HIT_HEIGHT : hourHeight / 2 }}>
                {active ? <><HostIcon name="plus" className="size-4" />{time}</> : null}
              </button>;
            })}
            {busy.map((interval, index) => <div key={index} role="note" aria-label={`${dateLabel(day)} ${minutesLabel(interval.startMinutes)}–${minutesLabel(interval.endMinutes)} 予定あり`}
              className={["text-meta", (`pointer-events-none absolute inset-x-0 z-[1] overflow-hidden bg-sand px-px pt-1 text-center    text-muted md:px-2 md:text-left  ${HATCH}`)].filter(Boolean).join(" ")}
              style={{ top: top(interval.startMinutes), height: top(interval.endMinutes) - top(interval.startMinutes) }}>予定あり</div>)}
            {slots.map((slot) => {
              const placement = layout.get(slot.id)!;
              return occurrenceButton(slot, day, {
                top: top(slot.startMinutes), height: height(slot),
                left: `calc(${placement.column / placement.columns * 100}% + 2px)`,
                width: `calc(${100 / placement.columns}% - 4px)`,
              }, isWeek ? "hidden md:flex" : "");
            })}
            {isWeek ? slotGroups(slots, minMinutes).map((group) => {
              const first = group[0]!;
              const size = { top: top(first.startMinutes), height: Math.max(...group.map((slot) => top(slot.startMinutes) + height(slot))) - top(first.startMinutes), left: 1, right: 1 };
              return group.length === 1 ? occurrenceButton(first, day, size, "md:hidden") :
                <button type="button" key={first.id} aria-label={`${dateLabel(day)} ${minutesLabel(first.startMinutes)} ${group.length}件の日表示`}
                  onClick={() => onSelectDay(day)} className={`${airy ? `${AIRY_SLOT_CLASS} items-center bg-leaf-pale text-ink` : `${SLOT_CLASS} items-center border-moss bg-leaf-pale text-moss`} md:hidden`} style={size}>
                  <span>{minutesLabel(first.startMinutes)}</span><span>{group.length}件</span>
                </button>;
            }) : null}
            {day === today && nowMinutes !== null && nowMinutes >= range.startMinutes && nowMinutes <= range.endMinutes ?
              <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 z-[4] border-t-2 border-ink before:absolute before:-top-1 before:-left-0.5 before:size-1.5 before:rounded-full before:bg-ink" style={{ top: top(nowMinutes) }} /> : null}
          </div>;
        })}
      </div>
    </div>
  </section>;
}
