import { useEffect, useState } from "react";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { addMonths, dateLabel, keyboardDate, monthGrid, monthLabel, WEEKDAY_LABELS } from "./calendar-ui";
import { CALENDAR_ICON_BUTTON } from "./HostCalendarDialog";
import { HostIcon } from "./HostIcon";

export function HostCalendarMonth({ month, onMonth, today, selectedDate, highlightedWeek, occurrenceDates, minDate, onSelect }: {
  month: string;
  onMonth: (month: string) => void;
  today: string;
  selectedDate?: string;
  highlightedWeek?: readonly string[];
  occurrenceDates?: ReadonlySet<string>;
  minDate?: string;
  onSelect: (day: string) => void;
}) {
  return <div>
    <div className="text-body flex items-center justify-between ">
      <button type="button" onClick={() => onMonth(addMonths(month, -1))} aria-label="前の月" className={CALENDAR_ICON_BUTTON}><HostIcon name="chevronLeft" /></button>
      <span aria-live="polite">{monthLabel(month)}</span>
      <button type="button" onClick={() => onMonth(addMonths(month, 1))} aria-label="次の月" className={CALENDAR_ICON_BUTTON}><HostIcon name="chevronRight" /></button>
    </div>
    <div className="grid grid-cols-7 text-center" role="group" aria-label="日付を選ぶ">
      {WEEKDAY_LABELS.map((weekday) => <span key={weekday} aria-hidden="true" className="py-1 text-meta text-muted">{weekday}</span>)}
      {monthGrid(month).map((day) => {
        const active = day === selectedDate;
        const inWeek = highlightedWeek?.includes(day);
        const hasOccurrence = occurrenceDates?.has(day);
        return <button key={day} type="button" data-month-day={day}
          disabled={minDate !== undefined && day < minDate}
          aria-label={`${dateLabel(day)}${hasOccurrence ? "、開催あり" : ""}`}
          aria-current={day === today ? "date" : undefined}
          aria-pressed={active}
          onClick={() => onSelect(day)}
          onKeyDown={(event) => {
            const next = keyboardDate(day, event.key);
            if (!next) return;
            const target = event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-month-day="${next}"]:not(:disabled)`);
            if (target) { event.preventDefault(); target.focus(); }
          }}
          className={["text-action-sm", (`relative min-h-11 min-w-0 rounded-lg   tabular-nums hover:bg-sand disabled:text-muted ${active ? "bg-ink text-canvas hover:bg-ink" : inWeek ? "bg-leaf-pale" : day.slice(0, 7) !== month.slice(0, 7) ? "text-muted" : ""}`)].filter(Boolean).join(" ")}>
          {Number(day.slice(8))}
          {hasOccurrence ? <span aria-hidden="true" className={`absolute bottom-1 left-1/2 size-1.5 -translate-x-1/2 rounded-full ${active ? "bg-leaf" : "bg-moss"}`} /> : null}
        </button>;
      })}
    </div>
  </div>;
}

export function useHostCalendarMonthDates({ apiPath, providerId, month, selectedProducts }: {
  apiPath: string;
  providerId: string;
  month: string;
  selectedProducts: readonly string[] | null;
}): ReadonlySet<string> {
  const [result, setResult] = useState<{ month: string; occurrences: HostCalendarData["occurrences"] }>();
  useEffect(() => {
    const controller = new AbortController();
    const days = monthGrid(month);
    const url = new URL(apiPath, location.origin);
    url.search = new URLSearchParams({ providerId, fromDate: days[0]!, toDate: days[41]! }).toString();
    void fetch(url, { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then((response) => response.ok ? response.json() as Promise<HostCalendarData> : null)
      .then((calendar) => {
        if (!controller.signal.aborted) setResult({ month, occurrences: calendar?.occurrences ?? [] });
      })
      .catch(() => { if (!controller.signal.aborted) setResult({ month, occurrences: [] }); });
    return () => controller.abort();
  }, [apiPath, month, providerId]);

  return new Set(result?.month === month ? result.occurrences
    .filter((item) => selectedProducts === null || selectedProducts.includes(item.experienceId))
    .map((item) => item.localDate) : []);
}
