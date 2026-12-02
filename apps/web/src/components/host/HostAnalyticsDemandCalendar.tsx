"use client";

import { useState } from "react";
import type { DemandDay, DemandMonth } from "@/host/analytics-insights";
import { HostSegmented } from "./HostSegmented";

/*
 * 日程の需要の月の表示（#947）：選ばれた日の濃淡（開催のある日。濃いほど多い。日ごとに人数も書く）と、開催の有無（斜線は開催なし、点線は満席）。
 * 開催なし・満席の日は、濃淡の代わりに模様にする（濃い日でも印が消えないように）。ファクトなので、注意の色（茶・赤）は使わない。人数は字で書く。
 * 色だけで伝えない：人数は字で、開催なし・満席は模様と、読み上げの文で。今月と来月を切り替える（はじめは選ばれた日の多い月）。
 */

const LEVEL: Readonly<Record<DemandDay["level"], string>> = {
  0: "bg-canvas",
  1: "bg-leaf-pale",
  2: "bg-leaf/60",
  3: "bg-leaf",
  4: "bg-moss text-canvas",
};
const NONE = "bg-[repeating-linear-gradient(135deg,var(--color-canvas)_0_5px,var(--color-line)_5px_8px)] text-ink outline-1 -outline-offset-1 outline-dashed outline-muted";
const FULL = "bg-sand text-ink outline-2 -outline-offset-2 outline-dotted outline-ink";
const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"] as const;

function Cell({ day }: { day: DemandDay | null }) {
  if (!day) return <td />;
  const look = day.state === "none" ? NONE : day.state === "full" ? FULL : LEVEL[day.level];
  return (
    <td className="p-0.5">
      {/* 過ぎた日は薄い地に灰色の字（濃淡も開催の印も付けない。足せない日なので） */}
      <span className={`flex h-12 flex-col items-center justify-center rounded-[10px] tabular-nums ${day.past ? "bg-sand text-muted" : look}`}>
        <span className="sr-only">{day.label}</span>
        <span aria-hidden="true" className="text-meta">{day.day}</span>
        {day.count ? <span aria-hidden="true" className="text-caption">{day.count}</span> : null}
      </span>
    </td>
  );
}

export function HostAnalyticsDemandCalendar({ months }: { months: readonly DemandMonth[] }) {
  const total = (month: DemandMonth) => month.cells.reduce((sum, day) => sum + (day?.count ?? 0), 0);
  const busiest = [...months].sort((a, b) => total(b) - total(a))[0]?.key ?? months[0]?.key ?? "";
  const [current, setCurrent] = useState(busiest);
  const month = months.find((entry) => entry.key === current) ?? months[0];
  if (!month) return null;
  const weeks: (DemandDay | null)[][] = [];
  for (let index = 0; index < month.cells.length; index += 7) weeks.push(month.cells.slice(index, index + 7));
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <HostSegmented label="表示する月" current={month.key} items={months.map((entry) => ({ key: entry.key, label: entry.label }))} onSelect={setCurrent} />
        <p className="text-meta text-muted">濃いほど多く選ばれた日（数は人数）・斜線は開催なし・点線は満席</p>
      </div>
      <table className="w-full table-fixed border-collapse text-center">
        <caption className="sr-only">{month.label}の選ばれた日</caption>
        <thead>
          <tr>{WEEKDAYS.map((weekday) => <th key={weekday} scope="col" className="text-nav pb-1 text-muted">{weekday}</th>)}</tr>
        </thead>
        <tbody>
          {weeks.map((week, index) => (
            <tr key={index}>
              {Array.from({ length: 7 }, (_, column) => <Cell key={column} day={week[column] ?? null} />)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
