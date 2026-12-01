import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { HostCalendarAddSheet } from "./HostCalendarAddSheet";

vi.mock("next/image", () => ({ default: ({ src, alt, className }: { src: string; alt: string; className?: string }) => createElement("img", { src, alt, className }) }));

type Occurrence = HostCalendarData["occurrences"][number];
const instant = (day: string, time: string) => new Date(Date.parse(`${day}T${time}:00+09:00`)).toISOString();
function occurrence(day: string, time: string, minutes: number, over: Partial<Occurrence> = {}): Occurrence {
  return {
    id: `rule@${day}-${time}`, ruleId: "rule", sourceLocalDate: day, localDate: day, localStartTime: time, timeZone: "Asia/Tokyo", startUtc: instant(day, time),
    endUtc: new Date(Date.parse(instant(day, time)) + minutes * 60_000).toISOString(), durationMinutes: minutes, capacity: 8, bookingCutoffMinutes: 120,
    busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, status: "OPEN", rescheduled: false, experienceId: "dinner", experienceTitle: "合成の料理体験",
    availableSeats: 3, availabilityReason: "AVAILABLE", confirmedSeats: 5, heldSeats: 0, canReschedule: true, ...over,
  };
}
const rule = { id: "rule", experienceId: "dinner", startsOn: "2026-11-01", recurrence: { kind: "WEEKLY" }, timeZone: "Asia/Tokyo", localStartTime: "10:00", durationMinutes: 60, capacity: 8, bookingCutoffMinutes: 120, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, version: 1 } as unknown as HostCalendarData["rules"][number];
const data = (occurrences: Occurrence[] = [], busyIntervals: HostCalendarData["busyIntervals"] = []): HostCalendarData => ({
  scope: "MEMBER", preview: false, canEdit: true, experiences: [{ id: "dinner", title: "合成の料理体験" }], rules: [rule], occurrences, busyIntervals,
  google: { connected: false, canManage: true, blockingEnabled: false, syncStatus: "STALE" },
});
const render = (over: Partial<Parameters<typeof HostCalendarAddSheet>[0]> = {}, value: HostCalendarData = data()) => renderToStaticMarkup(createElement(HostCalendarAddSheet, {
  data: value, today: "2026-12-01", startDate: "2026-12-01", initialProduct: "dinner", nearSlot: false, blocked: false, saving: false, canEdit: true, feedback: null, onSubmit: () => undefined, onClose: () => undefined, ...over,
}));

describe("HostCalendarAddSheet (#866)", () => {
  // 2026-12-01 18:00 in Japan.
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-01T09:00:00.000Z")); });
  afterEach(() => { vi.useRealTimers(); });

  it("starts from the next time that is still open to booking, and says why it is not the one that was asked for", () => {
    // Today 10:00 (the rule's usual time) has begun: the next open start today is 20:30 (a 2h deadline).
    const html = render();
    expect(html).toContain('name="localStartTime"');
    expect(html).toMatch(/name="localStartTime"[^>]*value="20:30"/);
    expect(html).toContain("受付の締切に間に合い、ほかの開催と重ならない、次の日時にしました");
    expect(html).not.toContain("data-add-problem");
    // A future day at a free, open time is not moved and says nothing.
    const untouched = render({ startDate: "2026-12-03" });
    expect(untouched).toMatch(/name="localStartTime"[^>]*value="10:00"/);
    expect(untouched).not.toContain("次の日時にしました");
    // A past day (the header's button while an old day is selected) starts today.
    expect(render({ startDate: "2026-11-28" })).toMatch(/name="localStartTime"[^>]*value="20:30"/);
  });

  it("starts each experience from its own usual time, and from the day the sheet was opened (a second experience does not inherit the first one's moved time)", () => {
    const tea = { ...rule, id: "tea-rule", experienceId: "tea", localStartTime: "14:00", durationMinutes: 90, bookingCutoffMinutes: 60 } as unknown as HostCalendarData["rules"][number];
    const two: HostCalendarData = { ...data(), experiences: [{ id: "dinner", title: "合成の料理体験" }, { id: "tea", title: "合成の茶会" }], rules: [rule, tea] };
    // Tomorrow: nothing is past, so each shows its own usual time (the first experience's 10:00 is not carried over).
    expect(render({ startDate: "2026-12-03", initialProduct: "dinner" }, two)).toMatch(/name="localStartTime"[^>]*value="10:00"/);
    const tomorrowTea = render({ startDate: "2026-12-03", initialProduct: "tea" }, two);
    expect(tomorrowTea).toMatch(/name="localStartTime"[^>]*value="14:00"/);
    expect(tomorrowTea).not.toContain("次の日時にしました");
    // Tonight each has its own deadline (2h and 1h before) and so its own next start, and says it moved.
    expect(render({ initialProduct: "dinner" }, two)).toMatch(/name="localStartTime"[^>]*value="20:30"/);
    const tonightTea = render({ initialProduct: "tea" }, two);
    expect(tonightTea).toMatch(/name="localStartTime"[^>]*value="19:30"/);
    expect(tonightTea).toContain("次の日時にしました");
  });

  it("goes past an open occurrence of the same experience, and tells a Google event is there without stopping the add", () => {
    const html = render({ startDate: "2026-12-03", startTime: "18:00" }, data([occurrence("2026-12-03", "18:00", 120)]));
    expect(html).toMatch(/name="localStartTime"[^>]*value="20:00"/);
    expect(html).toContain("次の日時にしました");
    const busy = render({ startDate: "2026-12-03", startTime: "18:00" }, data([], [{ startUtc: instant("2026-12-03", "18:30"), endUtc: instant("2026-12-03", "19:00") }]));
    expect(busy).toMatch(/name="localStartTime"[^>]*value="18:00"/);
    expect(busy).toContain("この時間には Google の予定があります。予約は入りません。");
    expect(busy).not.toContain("data-add-problem");
  });

  it("offers the repeat choices in plain words", () => {
    const html = render();
    expect(html).toContain("曜日を選ぶ");
    expect(html).not.toMatch(/>曜日</);
  });
});
