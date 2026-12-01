import { describe, expect, it } from "vitest";
import {
  addMonths, availabilityLabel, busyIntervalLabelForDay, calendarTimeRange, dateInMonth, dayHeading, dayOccurrences, dayTone, intervalForDay, keyboardDate, monthGrid, monthWeeks,
  movedDate, occurrenceChipDetail, occurrenceDayTime, occurrenceTone, overlapLayout, parseCalendarView, rangeKey, todayInTokyo, toneLabel, viewContains, viewMonthNumber,
  viewRange, weekDays, weekLabel, weekStart,
} from "./calendar-ui";

describe("host calendar date model", () => {
  it("keeps month boundaries and Tokyo's day independent from the browser zone", () => {
    expect(monthGrid("2026-03-15").slice(0, 8)).toEqual([
      "2026-02-23", "2026-02-24", "2026-02-25", "2026-02-26", "2026-02-27", "2026-02-28", "2026-03-01", "2026-03-02",
    ]);
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-01");
    expect(dateInMonth("2026-01-31", "2026-02-01")).toBe("2026-02-28");
    expect(todayInTokyo(new Date("2026-01-01T15:01:00.000Z"))).toBe("2026-01-02");
  });

  it("clips Google busy intervals to the selected JST day", () => {
    expect(busyIntervalLabelForDay("2026-03-01T14:00:00.000Z", "2026-03-02T02:00:00.000Z", "2026-03-02")).toBe("00:00–11:00");
    expect(busyIntervalLabelForDay("2026-03-01T00:00:00.000Z", "2026-03-03T00:00:00.000Z", "2026-03-02")).toBe("終日");
    expect(busyIntervalLabelForDay("2026-03-02T15:00:00.000Z", "2026-03-02T16:00:00.000Z", "2026-03-02")).toBeNull();
    expect(intervalForDay("2026-03-01T14:00:00.000Z", "2026-03-02T02:00:00.000Z", "2026-03-02")).toEqual({ startMinutes: 0, endMinutes: 660 });
  });

  it("keeps a seven-day week correct across month and year boundaries", () => {
    expect(weekStart("2026-11-01")).toBe("2026-10-26");
    expect(weekDays("2026-11-01")).toEqual(["2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31", "2026-11-01"]);
    expect(weekLabel("2026-11-01")).toBe("2026年10月26日–11月1日");
    expect(weekLabel("2027-01-01")).toBe("2026年12月28日–2027年1月3日");
  });

  it("extends the visible hours for real early and late data", () => {
    expect(calendarTimeRange([])).toEqual({ startMinutes: 540, endMinutes: 1260 });
    expect(calendarTimeRange([{ startMinutes: 435, endMinutes: 510 }, { startMinutes: 1190, endMinutes: 1275 }])).toEqual({ startMinutes: 420, endMinutes: 1320 });
  });

  it("places colliding events side by side and resets after a collision group", () => {
    const layout = overlapLayout([
      { id: "a", startMinutes: 600, endMinutes: 720 },
      { id: "b", startMinutes: 660, endMinutes: 690 },
      { id: "c", startMinutes: 720, endMinutes: 780 },
    ]);
    expect(layout.get("a")).toEqual({ column: 0, columns: 2 });
    expect(layout.get("b")).toEqual({ column: 1, columns: 2 });
    expect(layout.get("c")).toEqual({ column: 0, columns: 1 });
  });

  it("moves a focused date with calendar keys", () => {
    expect(keyboardDate("2026-03-01", "ArrowLeft")).toBe("2026-02-28");
    expect(keyboardDate("2026-03-01", "ArrowDown")).toBe("2026-03-08");
    expect(keyboardDate("2026-03-01", "Enter")).toBeNull();
  });

  it("translates internal availability reasons to host-facing states", () => {
    expect(availabilityLabel("AVAILABLE")).toBe("受付中");
    expect(availabilityLabel("INSUFFICIENT_CAPACITY")).toBe("満席");
    expect(availabilityLabel("GROUP_RESERVED")).toBe("予約あり");
    expect(availabilityLabel("RESOURCE_INACTIVE")).toBe("休止");
    expect(availabilityLabel("RESOURCE_BUSY")).toBe("予定あり");
    expect(availabilityLabel("GOOGLE_SYNC_UNAVAILABLE")).toBe("確認待ち");
    expect(availabilityLabel("RESOURCE_GOOGLE_UNAVAILABLE")).toBe("確認待ち");
    expect(availabilityLabel("EXTERNAL_RESERVATION_READ_UNAVAILABLE")).toBe("確認待ち");
    expect(availabilityLabel("RESOURCE_GOOGLE_BUSY")).toBe("予定あり");
  });
});

describe("host calendar month view model (#839)", () => {
  it("takes the view from the URL only when it is one of the three", () => {
    expect(parseCalendarView("month")).toBe("month");
    expect(parseCalendarView("week")).toBe("week");
    expect(parseCalendarView("day")).toBe("day");
    expect(parseCalendarView("year")).toBeNull();
    expect(parseCalendarView("")).toBeNull();
    expect(parseCalendarView(null)).toBeNull();
    expect(parseCalendarView(undefined)).toBeNull();
  });

  it("lays a month out in whole Monday-first weeks, five or six of them", () => {
    const december = monthWeeks("2026-12-15");
    expect(december).toHaveLength(5);
    expect(december[0]![0]).toBe("2026-11-30");
    expect(december.at(-1)![6]).toBe("2027-01-03");
    expect(monthWeeks("2027-02-10")).toHaveLength(4);
    expect(monthWeeks("2026-02-10")).toHaveLength(5);
    expect(monthWeeks("2026-08-10")).toHaveLength(6);
    expect(monthWeeks("2026-08-10")[0]![0]).toBe("2026-07-27");
    for (const week of monthWeeks("2027-05-02")) expect(week).toHaveLength(7);
  });

  it("loads the weeks a month shows, never more than the data API accepts (89 days apart)", () => {
    const range = viewRange("month", "2026-08-31");
    expect(range).toEqual({ from: "2026-07-27", to: "2026-09-06" });
    for (const month of ["2026-01-01", "2026-02-01", "2026-08-01", "2027-05-01", "2028-02-29"]) {
      const { from, to } = viewRange("month", month);
      expect((Date.parse(to) - Date.parse(from)) / 86_400_000).toBeLessThan(89);
      expect((Date.parse(to) - Date.parse(from)) / 86_400_000).toBeLessThanOrEqual(41);
    }
    expect(viewRange("week", "2026-12-05")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(viewRange("day", "2026-12-05")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(rangeKey(viewRange("month", "2026-12-05"))).toBe("2026-11-30:2027-01-03");
  });

  it("moves a month to the same day number (or the month's last day), a week by 7 and a day by 1", () => {
    expect(movedDate("month", "2026-01-31", 1)).toBe("2026-02-28");
    expect(movedDate("month", "2026-03-15", -1)).toBe("2026-02-15");
    expect(movedDate("month", "2026-12-05", 1)).toBe("2027-01-05");
    expect(movedDate("week", "2026-12-05", 1)).toBe("2026-12-12");
    expect(movedDate("day", "2026-12-31", 1)).toBe("2027-01-01");
  });

  it("names the month of the page and knows when it already shows today", () => {
    expect(viewMonthNumber("month", "2026-12-05")).toBe(12);
    expect(viewMonthNumber("week", "2026-11-30")).toBe(12);
    expect(viewMonthNumber("week", "2026-12-28")).toBe(12);
    expect(viewMonthNumber("day", "2026-12-01")).toBe(12);
    expect(viewContains("month", "2026-12-28", "2026-12-01")).toBe(true);
    expect(viewContains("month", "2027-01-02", "2026-12-01")).toBe(false);
    expect(viewContains("week", "2026-12-06", "2026-12-01")).toBe(true);
    expect(viewContains("week", "2026-12-07", "2026-12-01")).toBe(false);
    expect(viewContains("day", "2026-12-02", "2026-12-01")).toBe(false);
  });

  const item = (id: string, startUtc: string, endUtc: string, availabilityReason: Parameters<typeof occurrenceTone>[0] = "AVAILABLE", confirmedSeats?: number) => ({ id, startUtc, endUtc, availabilityReason, confirmedSeats, capacity: 8 });

  it("heads the side column with the date and its weekday", () => {
    expect(dayHeading("2026-12-05")).toBe("12月5日（土）");
    expect(dayHeading("2027-01-03")).toBe("1月3日（日）");
  });

  it("lists the occurrences of a day by start, including one that runs past midnight into it", () => {
    const evening = item("b", "2026-12-05T09:00:00.000Z", "2026-12-05T11:00:00.000Z");
    const morning = item("a", "2026-12-05T01:00:00.000Z", "2026-12-05T03:00:00.000Z");
    const overnight = item("n", "2026-12-04T14:00:00.000Z", "2026-12-04T16:30:00.000Z");
    const other = item("o", "2026-12-06T09:00:00.000Z", "2026-12-06T11:00:00.000Z");
    expect(dayOccurrences([evening, morning, overnight, other], "2026-12-05").map(({ id }) => id)).toEqual(["n", "a", "b"]);
    expect(dayOccurrences([evening, morning, overnight, other], "2026-12-07")).toEqual([]);
    expect(occurrenceDayTime(evening, "2026-12-05")).toBe("18:00");
    expect(occurrenceDayTime(overnight, "2026-12-04")).toBe("23:00");
    expect(occurrenceDayTime(overnight, "2026-12-05")).toBe("前日から");
  });

  it("writes seats only for an open occurrence whose seats the host may see, and a state word for the rest", () => {
    expect(occurrenceChipDetail(item("a", "", "", "AVAILABLE", 5))).toBe("5 / 8人");
    expect(occurrenceChipDetail(item("a", "", "", "AVAILABLE"))).toBe("受付中");
    expect(occurrenceChipDetail(item("a", "", "", "INSUFFICIENT_CAPACITY", 8))).toBe("満席");
    expect(occurrenceChipDetail(item("a", "", "", "MANUALLY_CLOSED", 2))).toBe("休止");
    expect(occurrenceChipDetail(item("a", "", "", "GOOGLE_SYNC_UNAVAILABLE"))).toBe("確認待ち");
  });

  it("marks a day open, closed or in need of a look, and says so in words", () => {
    expect(occurrenceTone("AVAILABLE")).toBe("open");
    expect(occurrenceTone("INSUFFICIENT_CAPACITY")).toBe("closed");
    expect(occurrenceTone("MANUALLY_CLOSED")).toBe("closed");
    expect(occurrenceTone("GOOGLE_BUSY")).toBe("closed");
    expect(occurrenceTone("GOOGLE_SYNC_UNAVAILABLE")).toBe("attention");
    expect(occurrenceTone("EXTERNAL_RESERVATION_UNRESOLVED")).toBe("attention");
    expect(occurrenceTone("AVAILABLE", true)).toBe("attention");
    expect(dayTone([])).toBeNull();
    expect(dayTone([{ availabilityReason: "INSUFFICIENT_CAPACITY" }])).toBe("closed");
    expect(dayTone([{ availabilityReason: "INSUFFICIENT_CAPACITY" }, { availabilityReason: "AVAILABLE" }])).toBe("open");
    expect(dayTone([{ availabilityReason: "AVAILABLE" }, { availabilityReason: "AVAILABLE", warned: true }])).toBe("attention");
    expect(toneLabel("open")).toBe("受付中");
    expect(toneLabel("closed")).toBe("受付していません");
    expect(toneLabel("attention")).toBe("要確認あり");
  });
});
