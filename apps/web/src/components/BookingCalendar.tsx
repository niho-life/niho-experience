"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { Occurrence } from "@niho-experience/api-client";
import { calendarDayDate, calendarDayLabel, calendarMonths, initialCalendarMonth, monthOf, monthWeeks, nearestBookableDays, occurrencesOn, placesLeftLabel, shiftDay, shiftMonth, type CalendarDay } from "@/lib/experience/booking-calendar";
import { bookingWhenLabel, japanTimeLabel, japanTimeRange } from "@/lib/experience/booking-time";

/*
 * The booking form's date picker (#638, docs/embed.md「旅行者の流れ」): a month of every offer's occurrences, so each 開催枠
 * the host added is a day here. Only a bookable day can be pressed; pressing it chooses that day's earliest bookable start
 * and shows its time (JST) and places left. A day with more than one start asks which. The public booking page and the
 * embedded widget both use it. Failure to read availability shows no grid: the form's own alert says so.
 * The experience page's picker (#965) also lets a day with nothing on be pressed, within the days the read speaks for: it stays
 * grey, says that day has nothing, and offers the nearest open days. Choosing a date stays as it was: only an open day can be booked.
 * The days are one stop for Tab; the arrow keys, Home/End and Page Up/Down move between them (the WAI-ARIA date grid). A day that
 * cannot be pressed still takes the focus, and says it is not available.
 */

type Locale = "en" | "ja";

const WEEKDAYS: Record<Locale, readonly string[]> = { en: ["S", "M", "T", "W", "T", "F", "S"], ja: ["日", "月", "火", "水", "木", "金", "土"] };
const NAV_BUTTON = "grid size-11 place-items-center rounded-full border border-line-strong bg-white text-action disabled:cursor-default disabled:opacity-35";
const DAY = "grid min-h-11 w-full min-w-0 place-items-center rounded-xl text-action-sm";

function dayAriaLabel(day: CalendarDay<Occurrence>, locale: Locale): string {
  const label = calendarDayLabel(day.date, locale);
  const separator = locale === "ja" ? "、" : ", ";
  if (day.state === "bookable") return `${label}${separator}${placesLeftLabel(day.occurrence!.seatsLeft, locale)}`;
  if (day.state === "unavailable") return `${label}${separator}${locale === "ja" ? "予約できません" : "unavailable"}`;
  return `${label}${separator}${locale === "ja" ? "開催なし" : "not offered"}`;
}

/** Why a start of the chosen day cannot be taken, beside its time. */
function closedLabel(occurrence: Occurrence, locale: Locale): string {
  if (occurrence.reason === "FULL") return locale === "ja" ? "満席" : "Full";
  if (occurrence.reason === "CUTOFF") return locale === "ja" ? "受付終了" : "Booking closed";
  return locale === "ja" ? "予約できません" : "Unavailable";
}

export function BookingCalendar({ occurrences, value, offerId, onChange, noteOf, locale = "en", loading = false, failed = false, emptyDay = null, onEmptyDay, emptyDays = null }: {
  /** Every offer's occurrences, as one availability read gave them. */
  occurrences: readonly Occurrence[];
  /** The chosen date and, on it, the chosen offer (its start time). */
  value: string;
  offerId: string;
  onChange: (occurrence: Occurrence) => void;
  /** Said beside each start of a day that has several, e.g. its price when the starts are priced differently. */
  noteOf?: (occurrence: Occurrence) => string | null;
  locale?: Locale;
  loading?: boolean;
  failed?: boolean;
  /** The day with nothing on that was pressed (#965), or null. Only with `onEmptyDay`. */
  emptyDay?: string | null;
  /** Given, a day with nothing on can be pressed too (#965): the parent keeps it as `emptyDay`. */
  onEmptyDay?: (date: string) => void;
  /** The days the availability read speaks for (#965): only there is a day with nothing on known to have nothing. */
  emptyDays?: { readonly first: string; readonly last: string } | null;
}) {
  const ja = locale === "ja";
  const startsName = useId();
  const emptyHint = useId();
  // The month shown belongs to one availability read: a new read opens its own first month again.
  const [viewed, setViewed] = useState<{ readonly occurrences: readonly Occurrence[]; readonly month: string } | null>(null);
  /** The day that holds the grid's one Tab stop, once the guest has moved in it. */
  const [cursor, setCursor] = useState<string | null>(null);
  const dayButtons = useRef(new Map<string, HTMLButtonElement>());
  /** A day to focus once its month is drawn (after a month change, or a nearby date). */
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    const date = focusNext.current;
    if (!date) return;
    const button = dayButtons.current.get(date);
    if (button) { focusNext.current = null; button.focus(); }
  });
  // The experience page's picker (#965) opens every month of the days the read speaks for, even one with nothing on (or no occurrence at all).
  const months = calendarMonths(occurrences, onEmptyDay ? emptyDays : null);
  const shownEmpty = onEmptyDay && !value ? emptyDay : null;
  const focused = value || shownEmpty;
  const selectedMonth = focused ? monthOf(focused) : null;
  const month = viewed?.occurrences === occurrences && months.includes(viewed.month)
    ? viewed.month
    : selectedMonth && months.includes(selectedMonth) ? selectedMonth : initialCalendarMonth(occurrences) ?? months[0] ?? null;

  if (loading) return <p role="status" className="rounded-xl border border-line-strong p-3 text-muted text-meta">{ja ? "日時を読み込み中…" : "Loading dates…"}</p>;
  if (failed) return null;

  const bookableCount = occurrences.filter((occurrence) => occurrence.bookable).length;
  const index = month ? months.indexOf(month) : -1;
  const starts = value ? occurrencesOn(occurrences, value) : [];
  const selected = starts.find((occurrence) => occurrence.offerId === offerId && occurrence.bookable) ?? null;
  const go = (step: -1 | 1) => { const next = months[index + step]; if (next) setViewed({ occurrences, month: next }); };
  const days = month ? monthWeeks(month, occurrences).flat().filter((day): day is CalendarDay<Occurrence> => day !== null) : [];
  // A day with nothing on can be pressed only within the days the read speaks for (#965).
  const canPressEmpty = (day: CalendarDay<Occurrence>) => Boolean(onEmptyDay && emptyDays && day.state === "none" && day.date >= emptyDays.first && day.date <= emptyDays.last);
  const tabStop = [cursor, value, shownEmpty].find((date) => date && days.some((day) => day.date === date))
    ?? days.find((day) => day.state === "bookable")?.date ?? days[0]?.date ?? null;
  /** Moves the focus to a day, opening its month when it is another one that has dates. */
  const focusDay = (date: string) => {
    const target = monthOf(date);
    if (!target || !months.includes(target)) return;
    setCursor(date);
    if (target !== month) setViewed({ occurrences, month: target });
    focusNext.current = date;
    dayButtons.current.get(date)?.focus();
  };
  const moveFrom = (date: string, event: KeyboardEvent<HTMLButtonElement>) => {
    const weekday = calendarDayDate(date).getUTCDay();
    const next = event.key === "ArrowRight" ? shiftDay(date, 1) : event.key === "ArrowLeft" ? shiftDay(date, -1)
      : event.key === "ArrowDown" ? shiftDay(date, 7) : event.key === "ArrowUp" ? shiftDay(date, -7)
        : event.key === "Home" ? shiftDay(date, -weekday) : event.key === "End" ? shiftDay(date, 6 - weekday)
          : event.key === "PageDown" ? shiftMonth(date, 1) : event.key === "PageUp" ? shiftMonth(date, -1) : null;
    if (!next) return;
    event.preventDefault();
    focusDay(next);
  };
  const nearest = shownEmpty ? nearestBookableDays(occurrences, shownEmpty) : [];
  const emptyLine = shownEmpty ? ja ? `${calendarDayLabel(shownEmpty, locale)}は開催がありません。` : `Not running on ${calendarDayLabel(shownEmpty, locale)}.` : null;

  return <div className="grid min-w-0 grid-cols-1 gap-3 text-body">
    {bookableCount === 0 ? <p role="status" className="rounded-xl bg-sand p-3 text-muted text-meta">{occurrences.length === 0 && onEmptyDay && emptyDays
      ? ja ? "この期間の開催日は、まだありません。" : "No dates are scheduled yet."
      : ja ? "現在、予約できる日程はありません。" : "No dates are open for booking right now."}</p> : null}
    {month ? <div className="min-w-0 rounded-xl border border-line-strong p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <button type="button" className={NAV_BUTTON} aria-label={ja ? "前の月" : "Previous month"} disabled={index <= 0} onClick={() => go(-1)}>‹</button>
        <strong className="text-label" aria-live="polite">{new Intl.DateTimeFormat(ja ? "ja-JP" : "en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(calendarDayDate(`${month}-01`))}</strong>
        <button type="button" className={NAV_BUTTON} aria-label={ja ? "次の月" : "Next month"} disabled={index >= months.length - 1} onClick={() => go(1)}>›</button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS[locale].map((weekday, position) => <span key={position} aria-hidden="true" className="py-1 text-muted text-caption">{weekday}</span>)}
        {monthWeeks(month, occurrences).flat().map((day, position) => {
          if (!day) return <span key={`blank-${position}`} aria-hidden="true" />;
          // A day with nothing on stays grey; it only shows it can be pressed on hover, and a ring once pressed (#965).
          const empty = canPressEmpty(day);
          const pressable = day.state === "bookable" || empty;
          const pressed = day.state === "bookable" ? day.date === value : empty && day.date === shownEmpty;
          const look = day.state === "bookable"
            ? pressed ? "bg-ink text-white" : "cursor-pointer bg-leaf-pale text-ink hover:bg-leaf"
            : day.state === "unavailable" ? "text-muted line-through"
              : !empty ? "text-muted opacity-50"
                : pressed ? "text-muted ring-1 ring-inset ring-line-strong" : "cursor-pointer text-muted opacity-50 hover:bg-sand hover:opacity-100";
          return <button key={day.date} type="button" className={`${DAY} ${look}`}
            ref={(element) => { if (element) dayButtons.current.set(day.date, element); else dayButtons.current.delete(day.date); }}
            tabIndex={day.date === tabStop ? 0 : -1} aria-disabled={pressable ? undefined : true} aria-pressed={pressable ? pressed : undefined}
            aria-label={dayAriaLabel(day, locale)} aria-describedby={empty && bookableCount > 0 ? emptyHint : undefined}
            onFocus={() => setCursor(day.date)} onKeyDown={(event) => moveFrom(day.date, event)}
            onClick={() => { if (!pressable || pressed) return; if (day.occurrence && day.state === "bookable") onChange(day.occurrence); else onEmptyDay?.(day.date); }}>{day.day}</button>;
        })}
      </div>
      <p className="mx-0.5 mt-2.5 flex flex-wrap gap-x-3.5 gap-y-1 text-muted text-caption">
        <span><i aria-hidden="true" className="mr-1.5 inline-block size-3 rounded-[4px] border border-leaf bg-leaf-pale align-[-1px]" />{ja ? "予約できる日" : "Available"}</span>
        <span><i aria-hidden="true" className="mr-1.5 inline-block size-3 rounded-[4px] border border-line-strong bg-white align-[-1px]" />{ja ? "満席・開催なし" : "Full or not offered"}</span>
        {/* With no open day there is nothing nearby to show: a day with nothing on can still be pressed, without the promise. */}
        {onEmptyDay && emptyDays && bookableCount > 0 ? <span id={emptyHint}>{ja ? "開催の無い日を押すと、前後の開催日を案内します" : "Tap a day with nothing on to see the nearest dates"}</span> : null}
      </p>
    </div> : null}
    {/* Always in the page, so every choice is read out: the day, the start chosen on it, and that other starts exist. */}
    <p className="sr-only" aria-live="polite">{emptyLine ? `${emptyLine}${nearest.length ? ja
      ? `前後の開催日は${nearest.map((occurrence) => calendarDayLabel(occurrence.date, locale)).join("、")}です。`
      : ` Nearby dates: ${nearest.map((occurrence) => calendarDayLabel(occurrence.date, locale)).join(", ")}.` : ""}` : selected ? ja
      ? `選択中：${bookingWhenLabel(selected, locale)}、${placesLeftLabel(selected.seatsLeft, locale)}。${starts.length > 1 ? `この日の開始時刻は${starts.length}つあります。` : ""}`
      : `Selected: ${bookingWhenLabel(selected, locale)}, ${placesLeftLabel(selected.seatsLeft, locale)}.${starts.length > 1 ? ` ${starts.length} start times that day.` : ""}` : ""}</p>
    {emptyLine ? <div data-calendar-empty-day className="grid gap-2 rounded-xl bg-sand px-3 py-2.5 text-meta">
      <p>{emptyLine}</p>
      {nearest.length ? <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted">{ja ? "前後の開催日" : "Nearby dates"}</span>
        {/* Choosing one moves to it in the calendar: its month opens and the focus goes to its day (the notice goes away). */}
        {nearest.map((occurrence) => <button key={occurrence.date} type="button" onClick={() => { onChange(occurrence); focusDay(occurrence.date); }} className="min-h-11 rounded-full border border-line-strong bg-white px-4 hover:bg-leaf-pale text-action-sm">{calendarDayLabel(occurrence.date, locale)}</button>)}
      </div> : null}
    </div> : bookableCount > 0 ? selected
      ? starts.length > 1
        ? <div role="radiogroup" aria-label={ja ? `${calendarDayLabel(selected.date, locale)}の開始時刻` : `Start time on ${calendarDayLabel(selected.date, locale)}`} className="grid grid-cols-1 gap-2 rounded-xl bg-sand px-3 py-2.5 text-meta">
          <p><b>{calendarDayLabel(selected.date, locale)}</b> · {ja ? "開始時刻を選んでください" : "Choose a start time"}</p>
          {starts.map((occurrence) => {
            const note = occurrence.bookable ? noteOf?.(occurrence) ?? null : null;
            return <label key={`${occurrence.offerId}|${occurrence.startAt}`} className={`flex min-h-11 items-center gap-2.5 ${occurrence.bookable ? "cursor-pointer" : "text-muted"}`}>
              <input type="radio" name={startsName} className="size-4 shrink-0" checked={occurrence.offerId === selected.offerId} disabled={!occurrence.bookable} onChange={() => onChange(occurrence)} />
              <span className="min-w-0 wrap-anywhere">{japanTimeRange(occurrence.startAt, occurrence.endAt, locale)} · {occurrence.bookable ? placesLeftLabel(occurrence.seatsLeft, locale) : closedLabel(occurrence, locale)}{note ? ` · ${note}` : ""}</span>
            </label>;
          })}
        </div>
        : <p className="rounded-xl bg-sand px-3 py-2.5 text-meta"><b>{calendarDayLabel(selected.date, locale)}</b> · {japanTimeLabel(selected.startAt, selected.endAt, locale)} · {placesLeftLabel(selected.seatsLeft, locale)}</p>
      : <p className="text-muted text-meta">{ja ? "日にちを選ぶと、開始時刻と残りの席数が出ます。" : "Choose a date to see the time and the places left."}</p>
      : null}
  </div>;
}
