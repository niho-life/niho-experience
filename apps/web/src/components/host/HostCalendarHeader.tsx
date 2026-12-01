import { useState } from "react";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { addDays, dateLabel, monthStart, viewContains, viewMonthNumber, weekLabel, type CalendarView } from "./calendar-ui";
import { CALENDAR_ICON_BUTTON, HostCalendarDialog } from "./HostCalendarDialog";
import { HostCalendarMonth, useHostCalendarMonthDates } from "./HostCalendarMonth";
import { CompactProviderMenu } from "./HostNav";
import { HostIcon } from "./HostIcon";
import { HostSegmented } from "./HostSegmented";
import { consoleButtonClass, hostActionClass } from "./host-ui";
import { productTone } from "./HostWeekCalendar";
import styles from "./host-calendar.module.css";

export function googleCalendarLabel(google: HostCalendarData["google"]): string {
  if (!google.connected) return "未接続";
  return google.syncStatus === "FRESH" ? "接続中" : "要確認";
}

function MonthPicker({ apiPath, providerId, anchor, initialMonth, today, selectedDate, days, selectedProducts, onSelect, onClose }: {
  apiPath: string;
  providerId: string;
  anchor: HTMLElement;
  initialMonth: string;
  today: string;
  selectedDate?: string;
  days: readonly string[];
  selectedProducts: readonly string[] | null;
  onSelect: (day: string) => void;
  onClose: () => void;
}) {
  const [month, setMonth] = useState(initialMonth);
  const dates = useHostCalendarMonthDates({ apiPath, providerId, month, selectedProducts });
  return <HostCalendarDialog title="月のカレンダー" layout="popover" anchor={anchor} onClose={onClose}>
    <HostCalendarMonth month={month} onMonth={setMonth} today={today} selectedDate={selectedDate} highlightedWeek={days} occurrenceDates={dates} onSelect={onSelect} />
  </HostCalendarDialog>;
}

function ExperienceFilter({ experiences, anchor, selectedProducts, showTones, onApply, onClose }: {
  experiences: HostCalendarData["experiences"];
  /** The earlier screens color each experience; the host's airy screens do not, so no dot. */
  showTones: boolean;
  anchor: HTMLElement;
  selectedProducts: readonly string[] | null;
  onApply: (products: readonly string[] | null) => void;
  onClose: () => void;
}) {
  const [selection, setSelection] = useState(() => selectedProducts ?? experiences.map(({ id }) => id));
  return <HostCalendarDialog title="体験で絞り込む" anchor={anchor} positionBesideAnchor={false} onClose={onClose}>
    <div className="divide-y divide-line border-y border-line">
      {experiences.map((experience, index) => <label key={experience.id} className="flex min-h-12 items-center gap-2 px-1 text-label">
        {showTones ? <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${productTone(index).solid}`} /> : null}
        <strong className="min-w-0 flex-1 [overflow-wrap:anywhere]">{experience.title}</strong>
        <input type="checkbox" checked={selection.includes(experience.id)} onChange={(event) => {
          const checked = event.currentTarget.checked;
          setSelection((current) => checked ? [...current, experience.id] : current.filter((id) => id !== experience.id));
        }} className="size-5 shrink-0 accent-moss" />
      </label>)}
    </div>
    <button type="button" onClick={() => onApply(selection.length === experiences.length ? null : selection)}
      className={showTones ? consoleButtonClass("primary", "lg", "mt-3 w-full") : hostActionClass("outline", { extra: "mt-3 w-full" })}>表示</button>
  </HostCalendarDialog>;
}

interface HeaderProps {
  title: string;
  apiPath: string;
  providerId: string;
  data: HostCalendarData | null;
  view: CalendarView;
  days: readonly string[];
  day: string;
  today: string;
  selectedProducts: readonly string[] | null;
  google: HostCalendarData["google"] | null;
  canAdd: boolean;
  /** A save is running or its result is unknown: the date, the view and the filter do not move. */
  navLocked: boolean;
  onFilter: (products: readonly string[] | null) => void;
  onView: (view: CalendarView) => void;
  onMove: (direction: -1 | 1) => void;
  onDate: (day: string) => void;
  onGoogle: (anchor: HTMLElement) => void;
  onAdd: (anchor: HTMLElement) => void;
}

const VIEW_ITEMS = [{ key: "month", label: "月" }, { key: "week", label: "週" }, { key: "day", label: "日" }] as const;
const PAGER_LABELS = { month: ["前の月", "次の月"], week: ["前の週", "次の週"], day: ["前の日", "次の日"] } as const;

/**
 * ホストのカレンダーの頭（#839、host-airy-v1）: 「12月」（押すと月から日を選ぶ）・前後・今日、月/週/日（HostSegmented）、絞り込み・Google・開催日を追加。
 * 保存中・結果不明（navLocked）の間は、日付・表示・絞り込みを動かさず、Google の入口も押せない（押すと「同じ内容で再送」が消えるため）。
 */
function AiryCalendarHeader({ title, apiPath, providerId, data, view, days, day, today, selectedProducts, google, canAdd, navLocked, onFilter, onView, onMove, onDate, onGoogle, onAdd }: HeaderProps) {
  const [popover, setPopover] = useState<{ kind: "month" | "filter"; anchor: HTMLElement } | null>(null);
  const month = monthStart(view === "week" ? addDays(days[0]!, 3) : day);
  const atToday = viewContains(view, day, today);
  const [previous, next] = PAGER_LABELS[view];
  return <div className="relative flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-2 pb-1.5 sm:gap-y-3 sm:px-6 sm:pt-4 sm:pb-3 lg:pt-6 lg:pb-4 xl:px-12">
    <h1 className="sr-only">{title}</h1>
    <div className="mr-auto flex items-center gap-1">
      <button type="button" aria-haspopup="dialog" aria-expanded={popover?.kind === "month"} disabled={navLocked} onClick={(event) => setPopover({ kind: "month", anchor: event.currentTarget })}
        className="text-title flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap pr-3 disabled:opacity-55">
        {viewMonthNumber(view, day)}月<HostIcon name="chevronDown" className="size-5" />
      </button>
      <span className="sr-only" aria-live="polite">{view === "week" ? weekLabel(day) : view === "day" ? dateLabel(day) : `${month.slice(0, 4)}年${Number(month.slice(5, 7))}月`}</span>
      <div className={styles.pager} role="group" aria-label="日付の移動">
        <button type="button" disabled={navLocked} onClick={() => onMove(-1)} aria-label={previous} className={CALENDAR_ICON_BUTTON}><HostIcon name="chevronLeft" className="size-5" /></button>
        <button type="button" disabled={navLocked} onClick={() => onMove(1)} aria-label={next} className={CALENDAR_ICON_BUTTON}><HostIcon name="chevronRight" className="size-5" /></button>
      </div>
      {!atToday ? <button type="button" disabled={navLocked} onClick={() => onDate(today)} className={hostActionClass("outline", { small: true, extra: "ml-2 max-md:hidden disabled:opacity-55" })}>今日</button> : null}
    </div>
    <div inert={navLocked} className={`order-last w-full sm:order-none sm:w-auto ${navLocked ? "opacity-55" : ""}`}>
      <HostSegmented label="カレンダーの表示" current={view} items={VIEW_ITEMS} onSelect={(key) => onView(key as CalendarView)} />
    </div>
    <div className="flex items-center gap-1 md:gap-3">
      {data && data.experiences.length > 1 ? <button type="button" aria-haspopup="dialog" aria-label={selectedProducts === null ? "絞り込み" : "絞り込み中"} disabled={navLocked}
        aria-expanded={popover?.kind === "filter"} onClick={(event) => setPopover({ kind: "filter", anchor: event.currentTarget })} className={CALENDAR_ICON_BUTTON}>
        <HostIcon name="settings" />
        {selectedProducts !== null ? <span aria-hidden="true" className="absolute top-1.5 right-1.5 size-2 rounded-full bg-moss ring-2 ring-canvas" /> : null}
      </button> : null}
      {google ? <button type="button" aria-haspopup="dialog" aria-label={`Google カレンダー、${googleCalendarLabel(google)}`} disabled={navLocked} onClick={(event) => onGoogle(event.currentTarget)}
        className={CALENDAR_ICON_BUTTON}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-5">
          <path d="M10 13.5a4 4 0 0 0 6 .4l4-4a4 4 0 0 0-5.7-5.7l-2 2m1.7 4.3a4 4 0 0 0-6-.4l-4 4a4 4 0 0 0 5.7 5.7l2-2" />
        </svg>
        {google.connected ? <span aria-hidden="true" className={`absolute top-1.5 right-1.5 size-2 rounded-full ring-2 ring-canvas ${google.syncStatus === "FRESH" ? "bg-moss" : "bg-warn"}`} /> : null}
      </button> : null}
      <button type="button" aria-haspopup="dialog" disabled={!canAdd} onClick={(event) => onAdd(event.currentTarget)}
        className={hostActionClass("primary", { extra: "max-md:size-11 max-md:px-0 disabled:opacity-40" })}>
        <HostIcon name="plus" className="size-5" /><span className="max-md:sr-only">開催日を追加</span>
      </button>
      {title === "カレンダー" ? <div className="md:hidden [&:empty]:hidden"><CompactProviderMenu /></div> : null}
    </div>
    {!atToday ? <button type="button" disabled={navLocked} onClick={() => onDate(today)} className="text-action-sm fixed bottom-[calc(var(--host-tabbar)+0.75rem)] left-1/2 z-20 min-h-11 -translate-x-1/2 rounded-full border border-line bg-canvas px-5 shadow-[var(--shadow-card)] disabled:opacity-55 md:hidden">今日</button> : null}
    {popover?.kind === "month" ? <MonthPicker apiPath={apiPath} providerId={providerId} anchor={popover.anchor} initialMonth={month}
      today={today} selectedDate={view === "week" ? undefined : day} days={days} selectedProducts={selectedProducts}
      onSelect={(date) => { onDate(date); setPopover(null); }} onClose={() => setPopover(null)} /> : null}
    {popover?.kind === "filter" && data ? <ExperienceFilter experiences={data.experiences} anchor={popover.anchor} selectedProducts={selectedProducts} showTones={false}
      onApply={(products) => { onFilter(products); setPopover(null); }} onClose={() => setPopover(null)} /> : null}
  </div>;
}

export function HostCalendarHeader({ airy, ...props }: HeaderProps & { airy: boolean }) {
  return airy ? <AiryCalendarHeader {...props} /> : <LegacyCalendarHeader {...props} />;
}

function LegacyCalendarHeader({ title, apiPath, providerId, data, view, days, day, today, selectedProducts, google, canAdd, onFilter, onView, onMove, onDate, onGoogle, onAdd }: HeaderProps) {
  const [popover, setPopover] = useState<{ kind: "month" | "filter"; anchor: HTMLElement } | null>(null);
  const month = monthStart(view === "week" ? addDays(days[0]!, 3) : day);
  const atToday = view === "week" ? days.includes(today) : day === today;
  return <div className="relative flex shrink-0 items-center justify-between gap-1 border-b border-line px-2 py-1 md:px-5 md:py-3">
    <h1 className={["text-title", (title === "カレンダー" ? "sr-only" : "min-w-0   ")].filter(Boolean).join(" ")}>{title}</h1>
    <div className="flex items-center gap-1 md:gap-2">
      <button type="button" aria-haspopup="dialog" aria-expanded={popover?.kind === "month"} onClick={(event) => setPopover({ kind: "month", anchor: event.currentTarget })}
        className="flex min-h-11 shrink-0 items-center gap-0.5 whitespace-nowrap text-action    ">
        {Number(month.slice(5, 7))}月<HostIcon name="chevronDown" className="size-4 max-[360px]:size-3.5 md:size-5" />
      </button>
      <span className="sr-only" aria-live="polite">{view === "week" ? weekLabel(day) : dateLabel(day)}</span>
      <div className={styles.pager} role="group" aria-label="日付の移動">
        <button type="button" onClick={() => onMove(-1)} aria-label={view === "week" ? "前の週" : "前の日"} className={CALENDAR_ICON_BUTTON}><HostIcon name="chevronLeft" className="size-4" /></button>
        <button type="button" onClick={() => onMove(1)} aria-label={view === "week" ? "次の週" : "次の日"} className={CALENDAR_ICON_BUTTON}><HostIcon name="chevronRight" className="size-4" /></button>
      </div>
      {!atToday ? <button type="button" onClick={() => onDate(today)} className="hidden min-h-11 shrink-0 rounded-full border border-line-strong px-3 text-action-sm  md:block">今日</button> : null}
    </div>
    <div className="flex shrink-0 items-center gap-1 max-[360px]:gap-0 md:gap-2">
      <div role="group" aria-label="カレンダーの表示" className="flex rounded-full bg-sand p-0.5">
        {(["week", "day"] as const).map((option) => <button key={option} type="button" aria-pressed={view === option} onClick={() => onView(option)}
          className={["text-action-sm", (`min-h-9 min-w-8 rounded-full  max-[360px]:min-w-7  md:min-w-10 ${view === option ? "bg-canvas shadow-sm" : "text-muted"}`)].filter(Boolean).join(" ")}>{option === "week" ? "週" : "日"}</button>)}
      </div>
      {data && data.experiences.length > 1 ? <button type="button" aria-haspopup="dialog" aria-label={selectedProducts === null ? "絞り込み" : "絞り込み中"}
        aria-expanded={popover?.kind === "filter"} onClick={(event) => setPopover({ kind: "filter", anchor: event.currentTarget })} className={CALENDAR_ICON_BUTTON}>
        <HostIcon name="settings" />
        {selectedProducts !== null ? <span aria-hidden="true" className="absolute top-1.5 right-1.5 size-2 rounded-full bg-moss ring-2 ring-canvas" /> : null}
      </button> : null}
      {google ? <button type="button" aria-haspopup="dialog" aria-label={`Google カレンダー、${googleCalendarLabel(google)}`} onClick={(event) => onGoogle(event.currentTarget)} className={CALENDAR_ICON_BUTTON}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-5">
          <path d="M10 13.5a4 4 0 0 0 6 .4l4-4a4 4 0 0 0-5.7-5.7l-2 2m1.7 4.3a4 4 0 0 0-6-.4l-4 4a4 4 0 0 0 5.7 5.7l2-2" />
        </svg>
        {google.connected ? <span aria-hidden="true" className={`absolute top-1.5 right-1.5 size-2 rounded-full ring-2 ring-canvas ${google.syncStatus === "FRESH" ? "bg-moss" : "bg-warn"}`} /> : null}
      </button> : null}
      <button type="button" aria-haspopup="dialog" aria-label="開催日を追加" disabled={!canAdd} onClick={(event) => onAdd(event.currentTarget)}
        className="grid size-11 shrink-0 place-items-center rounded-full bg-leaf text-ink hover:bg-leaf/80 disabled:opacity-40"><HostIcon name="plus" className="size-6" /></button>
      {title === "カレンダー" ? <div className="md:hidden [&:empty]:hidden"><CompactProviderMenu /></div> : null}
    </div>
    {!atToday ? <button type="button" onClick={() => onDate(today)} className="fixed bottom-[calc(var(--host-tabbar)+0.75rem)] left-1/2 z-20 min-h-11 -translate-x-1/2 rounded-full border border-line bg-canvas px-5 text-action-sm  shadow-[var(--shadow-card)] md:hidden">今日</button> : null}
    {popover?.kind === "month" ? <MonthPicker apiPath={apiPath} providerId={providerId} anchor={popover.anchor} initialMonth={month}
      today={today} selectedDate={view === "day" ? day : undefined} days={days} selectedProducts={selectedProducts}
      onSelect={(date) => { onDate(date); setPopover(null); }} onClose={() => setPopover(null)} /> : null}
    {popover?.kind === "filter" && data ? <ExperienceFilter experiences={data.experiences} anchor={popover.anchor} selectedProducts={selectedProducts} showTones
      onApply={(products) => { onFilter(products); setPopover(null); }} onClose={() => setPopover(null)} /> : null}
  </div>;
}
