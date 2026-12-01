import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { HostCalendarMonthView, type HostCalendarMonthViewProps } from "./HostCalendarMonthView";

vi.mock("next/image", () => ({ default: ({ src, alt, className }: { src: string; alt: string; className?: string }) => createElement("img", { src, alt, className }) }));
vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className }, children as string) }));

type Occurrence = HostCalendarData["occurrences"][number];

function occurrence(day: string, hour: number, over: Partial<Occurrence> = {}): Occurrence {
  const start = `${day}T${String(hour - 9).padStart(2, "0")}:00:00.000Z`;
  const end = `${day}T${String(hour - 7).padStart(2, "0")}:00:00.000Z`;
  return {
    id: `${day}@${hour}`, ruleId: "rule", sourceLocalDate: day, localDate: day, localStartTime: `${hour}:00`, timeZone: "Asia/Tokyo", startUtc: start, endUtc: end,
    durationMinutes: 120, capacity: 8, bookingCutoffMinutes: 120, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, status: "OPEN", rescheduled: false,
    experienceId: "dinner", experienceTitle: "合成の料理体験", availableSeats: 3, availabilityReason: "AVAILABLE", confirmedSeats: 5, heldSeats: 0, canReschedule: true, ...over,
  };
}

const base: HostCalendarMonthViewProps = {
  month: "2026-12-05", today: "2026-12-01", selectedDay: "2026-12-05", occurrences: [], busyIntervals: [], warnedIds: new Set(), cover: () => null,
  multiProduct: false, ready: true, locked: false, canEditSales: true, salesDisabled: false, showAdd: true, canAdd: true,
  onSelectDay: () => undefined, onOpenOccurrence: () => undefined, onSales: () => undefined, onAdd: () => undefined, onOpenDayView: () => undefined, onMove: () => undefined,
};
const render = (props: Partial<HostCalendarMonthViewProps> = {}) => renderToStaticMarkup(createElement(HostCalendarMonthView, { ...base, ...props }));
/** The PC grid is the first half of the markup, the phone grid and list the second. */
const halves = (html: string) => { const cut = html.indexOf('<div class="md:hidden">'); return { pc: html.slice(0, cut), phone: html.slice(cut) }; };

describe("HostCalendarMonthView (#839)", () => {
  it("shows the weeks the month touches, Monday first, in both the PC grid and the phone grid", () => {
    const { pc, phone } = halves(render());
    expect(pc.match(/data-month-day="/g)).toHaveLength(35);
    expect(phone.match(/data-month-day="/g)).toHaveLength(35);
    expect(pc).toContain('data-month-day="2026-11-30"');
    expect(pc).toContain('data-month-day="2027-01-03"');
    expect(render({ month: "2026-08-10" }).match(/data-month-day="/g)).toHaveLength(84);
  });

  it("marks today by an ink circle and the selected day by a ring, and keeps one tab stop in each grid", () => {
    const { pc, phone } = halves(render());
    expect(pc).toContain('aria-current="date"');
    expect(pc).toContain("bg-ink text-canvas");
    expect(pc).toContain("shadow-[inset_0_0_0_2px_var(--color-ink)]");
    expect(pc.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(pc.match(/tabindex="0"/g)).toHaveLength(1);
    expect(phone.match(/tabindex="0"/g)).toHaveLength(1);
    expect(pc).toMatch(/data-month-day="2026-12-05"[^>]*tabindex="0"|tabindex="0"[^>]*data-month-day="2026-12-05"/);
  });

  it("puts the time over the seats (or the state word) on a chip, and a day's chips past three into 「ほか N件」", () => {
    const items = [10, 12, 14, 16, 18].map((hour, index) => occurrence("2026-12-05", hour, index === 1 ? { availabilityReason: "INSUFFICIENT_CAPACITY", confirmedSeats: 8 } : index === 2 ? { status: "CLOSED", availabilityReason: "MANUALLY_CLOSED" } : {}));
    const { pc } = halves(render({ occurrences: items }));
    expect(pc).toContain("5 / 8人");
    expect(pc).toContain(">満席<");
    expect(pc).toContain(">休止<");
    expect(pc).toContain("ほか2件");
    expect(pc).not.toContain('tabular-nums">16:00<');
    expect(pc).not.toContain('tabular-nums">18:00<');
    expect(pc.match(/ほか\d+件/g)).toHaveLength(1);
    // 「ほか N件」 is its own button to the day's view (never nested in the day's button), 44px high, and named for what it does.
    expect(pc).toContain('ほか2件<span class="sr-only">、日表示で見る</span></button>');
    expect(pc.match(/<button/g)).toHaveLength(35 + 1);
    expect(pc).toContain("ほかの回 16:00 5 / 8人、18:00 5 / 8人");
    // A phone's label still names all five.
    expect(halves(render({ occurrences: items })).phone).toContain("16:00 合成の料理体験 5 / 8人、18:00 合成の料理体験 5 / 8人");
  });

  it("names a PC day by its own text (date first, then the figures seen, then the experience and warning), so the name contains what is seen", () => {
    const warned = occurrence("2026-12-06", 18, { id: "warned" });
    const { pc, phone } = halves(render({ occurrences: [occurrence("2026-12-05", 18), warned], warnedIds: new Set(["warned"]) }));
    expect(/<button[^>]*aria-label/.test(pc)).toBe(false);
    expect(pc).toContain('<span class="sr-only">12月5日(土)、</span>');
    expect(pc).toContain('<span class="sr-only">、合成の料理体験</span>');
    expect(pc).toContain('<span class="sr-only">、合成の料理体験、18:00 は掲載先の要確認</span>');
    expect(pc).toContain('<span class="sr-only">、開催なし</span>');
    expect(pc).toContain("bg-warn-pale text-warn");
    expect(pc).toContain(">!<");
    // A phone's day has no text of its own but the date number, so it carries the whole account in its label.
    expect(phone).toContain('aria-label="12月5日(土)、18:00 合成の料理体験 5 / 8人、受付中"');
    expect(phone).toContain("18:00 合成の料理体験 5 / 8人、掲載先の要確認");
  });

  it("shows a Google busy interval as a hatched 「予定あり」 chip on the days it touches", () => {
    const { pc } = halves(render({ busyIntervals: [{ startUtc: "2026-12-02T00:00:00.000Z", endUtc: "2026-12-02T03:00:00.000Z" }] }));
    expect(pc).toContain("予定あり");
    expect(pc).toContain("repeating-linear-gradient");
    expect(pc).toContain("Google の予定あり");
  });

  it("names the experience on a chip only when more than one is shown", () => {
    const items = [occurrence("2026-12-05", 18)];
    expect(halves(render({ occurrences: items })).pc).not.toContain('truncate!">合成の料理体験');
    expect(halves(render({ occurrences: items, multiProduct: true })).pc).toContain('truncate!">合成の料理体験');
  });

  it("says nothing about a day it has no data for (no 「開催なし」, no chips, no empty claim on the phone)", () => {
    const html = render({ ready: false, occurrences: [occurrence("2026-12-05", 18)] });
    const { pc, phone } = halves(html);
    expect(pc).not.toContain("開催なし");
    expect(pc).not.toContain("5 / 8人");
    expect(phone).toContain("読み込んでいます");
    expect(phone).not.toContain("開催はありません");
  });

  it("flags the grid as locked while a save runs, so the cells say they do not move", () => {
    expect(halves(render({ locked: true })).pc.match(/aria-disabled="true"/g)).toHaveLength(35);
    expect(halves(render()).pc).not.toContain("aria-disabled");
  });

  it("gives the phone a dot per day (open, closed or needs a look), written out in the label, and the day's rows with the 受付 switch", () => {
    const open = occurrence("2026-12-05", 18);
    const full = occurrence("2026-12-06", 18, { availabilityReason: "INSUFFICIENT_CAPACITY", confirmedSeats: 8 });
    const check = occurrence("2026-12-07", 18, { availabilityReason: "GOOGLE_SYNC_UNAVAILABLE" });
    const { phone } = halves(render({ occurrences: [open, full, check] }));
    expect(phone).toContain("、受付中\"");
    expect(phone).toContain("、受付していません\"");
    expect(phone).toContain("、要確認あり\"");
    expect(phone).toContain("bg-moss");
    expect(phone).toContain('role="switch"');
    expect(phone).toContain('aria-label="18:00 合成の料理体験の予約受付"');
    expect(phone).toContain("12月5日（土）");
    expect(phone).toContain("5 / 8人");
  });

  it("offers no switch to a viewer, and says the day is empty with one add action only when the host may add", () => {
    const empty = halves(render({ canEditSales: false })).phone;
    expect(empty).not.toContain('role="switch"');
    expect(empty).toContain("開催はありません");
    expect(empty).toContain("この日に開催を追加");
    const noAdd = halves(render({ showAdd: false })).phone;
    expect(noAdd).toContain("開催はありません");
    expect(noAdd).not.toContain("この日に開催を追加");
    expect(halves(render({ canAdd: false })).phone).toMatch(/disabled=""[^>]*>この日に開催を追加|この日に開催を追加/);
  });

  it("tells why a day cannot be added to where the add action would be (#866)", () => {
    const phone = halves(render({ showAdd: false, addNote: "過ぎた日には開催日を追加できません" })).phone;
    expect(phone).toContain("開催はありません");
    expect(phone).toContain("過ぎた日には開催日を追加できません");
    expect(phone).not.toContain("この日に開催を追加");
  });

  it("writes a closed occurrence's seats and its state, and never an OPERATOR's seats", () => {
    const closed = occurrence("2026-12-05", 18, { status: "CLOSED", availabilityReason: "MANUALLY_CLOSED", confirmedSeats: 2 });
    expect(halves(render({ occurrences: [closed] })).phone).toContain("2 / 8人 ・ 休止");
    const operator = occurrence("2026-12-05", 18, { confirmedSeats: undefined, availableSeats: undefined, heldSeats: undefined });
    const { pc, phone } = halves(render({ occurrences: [operator] }));
    expect(pc).toContain("受付中");
    expect(phone).not.toMatch(/\d \/ \d人/);
  });
});
