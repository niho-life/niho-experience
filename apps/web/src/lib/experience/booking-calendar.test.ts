import { describe, expect, it } from "vitest";
import { availabilityDays, calendarDayLabel, calendarMonths, dayState, initialCalendarMonth, monthOf, monthWeeks, nearestBookableDays, occurrenceOn, occurrencesOn, shiftDay, shiftMonth, type CalendarOccurrence } from "./booking-calendar";

const at = (date: string, bookable = true, seatsLeft = 4): CalendarOccurrence => ({ date, bookable, seatsLeft, startAt: `${date}T09:00:00Z` });

describe("booking calendar", () => {
  it("has no months, no first month and no states without occurrences", () => {
    expect(calendarMonths([])).toEqual([]);
    expect(initialCalendarMonth([])).toBeNull();
    expect(dayState([], "2026-12-05")).toBe("none");
  });

  it("lists every month from the first occurrence to the last, across a year end", () => {
    expect(calendarMonths([at("2027-02-03"), at("2026-11-30"), at("2026-12-01")])).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  });

  // 開催の無い日の需要 (#965): the experience page's picker opens every month of the days the read speaks for.
  it("with the days a read speaks for, lists their months too, with one occurrence or none at all", () => {
    const days = { first: "2026-12-02", last: "2027-03-01" };
    expect(calendarMonths([at("2026-12-05")], days)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03"]);
    expect(calendarMonths([], days)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03"]);
    // An occurrence outside the days still has its month.
    expect(calendarMonths([at("2027-05-01")], days)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"]);
    expect(calendarMonths([at("2026-12-05")], null)).toEqual(["2026-12"]);
  });

  it("opens the first bookable month, else the first month", () => {
    expect(initialCalendarMonth([at("2026-11-30", false), at("2026-12-05"), at("2027-01-02")])).toBe("2026-12");
    expect(initialCalendarMonth([at("2026-12-05", false), at("2026-11-30", false)])).toBe("2026-11");
  });

  it("tells bookable, unavailable and not offered days apart", () => {
    const occurrences = [at("2026-12-05"), at("2026-12-12", false)];
    expect(dayState(occurrences, "2026-12-05")).toBe("bookable");
    expect(dayState(occurrences, "2026-12-12")).toBe("unavailable");
    expect(dayState(occurrences, "2026-12-13")).toBe("none");
  });

  // 開催枠ごとに offer が分かれる (#638): a day holds one occurrence for each offer held then.
  it("puts the starts of a day in time order and lets the earliest bookable one stand for the day", () => {
    const start = (hour: string, bookable: boolean, seatsLeft: number): CalendarOccurrence => ({ date: "2026-12-05", bookable, seatsLeft, startAt: `2026-12-05T${hour}:00:00Z` });
    const evening = start("09", true, 2);
    const morningFull = start("01", false, 0);
    const noon = start("03", true, 5);
    const other = at("2026-12-06");
    expect(occurrencesOn([evening, other, morningFull, noon], "2026-12-05")).toEqual([morningFull, noon, evening]);
    expect(occurrenceOn([evening, other, morningFull, noon], "2026-12-05")).toBe(noon);
    expect(occurrenceOn([morningFull], "2026-12-05")).toBe(morningFull);
    expect(dayState([morningFull, evening], "2026-12-05")).toBe("bookable");
    expect(occurrencesOn([evening], "2026-12-07")).toEqual([]);
    expect(occurrenceOn([evening], "2026-12-07")).toBeNull();
  });

  // 開催の無い日を押したとき (#965): the nearest open days, before or after it.
  it("finds at most three bookable days nearest a day with nothing on, in date order, the nearer and then the earlier first", () => {
    const occurrences = [at("2026-12-01"), at("2026-12-03"), at("2026-12-04", false), at("2026-12-07"), at("2026-12-07"), at("2026-12-20"), at("2027-01-02")];
    expect(nearestBookableDays(occurrences, "2026-12-05").map((occurrence) => occurrence.date)).toEqual(["2026-12-01", "2026-12-03", "2026-12-07"]);
    // Two as near (the 3rd and the 7th, two days each way): both, and then the earlier of the next.
    expect(nearestBookableDays(occurrences, "2026-12-05", 2).map((occurrence) => occurrence.date)).toEqual(["2026-12-03", "2026-12-07"]);
    expect(nearestBookableDays(occurrences, "2026-12-29").map((occurrence) => occurrence.date)).toEqual(["2026-12-07", "2026-12-20", "2027-01-02"]);
    // A day's earliest bookable start stands for it; a full day is never offered.
    const late = { date: "2026-12-07", bookable: true, seatsLeft: 2, startAt: "2026-12-07T09:00:00Z" };
    const early = { date: "2026-12-07", bookable: true, seatsLeft: 3, startAt: "2026-12-07T01:00:00Z" };
    expect(nearestBookableDays([late, early, at("2026-12-06", false)], "2026-12-05")).toEqual([early]);
    expect(nearestBookableDays([at("2026-12-06", false)], "2026-12-05")).toEqual([]);
  });

  // 開催を読める範囲 (#965): a day with nothing on is known only from the day the read was counted through its window.
  it("knows the days an availability read speaks for, in Tokyo days", () => {
    // 2 Dec 2026, 23:30 UTC is already 3 Dec in Tokyo; 90 days run to 2 Mar 2027.
    expect(availabilityDays("2026-12-02T23:30:00.000Z", 90)).toEqual({ first: "2026-12-03", last: "2027-03-02" });
    expect(availabilityDays("2026-12-02T03:00:00.000Z", 90)).toEqual({ first: "2026-12-02", last: "2027-03-01" });
    expect(availabilityDays(undefined, 90)).toBeNull();
    expect(availabilityDays("not a time", 90)).toBeNull();
    expect(availabilityDays("2026-12-02T03:00:00.000Z", 0)).toBeNull();
  });

  it("moves a day by days and by months, keeping to the month's last day", () => {
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftMonth("2027-01-31", 1)).toBe("2027-02-28");
    expect(shiftMonth("2026-12-15", 1)).toBe("2027-01-15");
    expect(shiftMonth("2027-01-15", -1)).toBe("2026-12-15");
  });

  it("lays a month out from Sunday with the last day of the month and blanks around it", () => {
    // 2026-12-01 is a Tuesday; December has 31 days and ends on a Thursday.
    const weeks = monthWeeks("2026-12", [at("2026-12-31"), at("2026-12-01", false)]);
    expect(weeks).toHaveLength(5);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(weeks[0]!.slice(0, 2)).toEqual([null, null]);
    expect(weeks[0]![2]).toMatchObject({ date: "2026-12-01", day: 1, state: "unavailable" });
    expect(weeks[4]![4]).toMatchObject({ date: "2026-12-31", day: 31, state: "bookable" });
    expect(weeks[4]!.slice(5)).toEqual([null, null]);
  });

  it("starts a month on Sunday without leading blanks", () => {
    // 2026-11-01 is a Sunday.
    expect(monthWeeks("2026-11", [])[0]![0]).toMatchObject({ date: "2026-11-01", state: "none" });
  });

  it("knows leap February", () => {
    const leap = monthWeeks("2028-02", []).flat().filter((day) => day !== null);
    const common = monthWeeks("2027-02", []).flat().filter((day) => day !== null);
    expect(leap.at(-1)?.date).toBe("2028-02-29");
    expect(common.at(-1)?.date).toBe("2027-02-28");
    expect(monthOf("2027-02-29")).toBeNull();
    expect(monthOf("2028-02-29")).toBe("2028-02");
  });

  it("labels English dates without locale-inserted punctuation", () => {
    expect(calendarDayLabel("2026-12-12")).toBe("Sat 12 Dec");
    expect(calendarDayLabel("2026-12-12", "ja")).toBe("12月12日(土)");
  });

  it("ignores dates that are not calendar days", () => {
    expect(calendarMonths([at("2026-13-01"), at("not a date")])).toEqual([]);
    expect(monthWeeks("2026-13", [])).toEqual([]);
  });

  it("does not depend on the browser's time zone", () => {
    const original = process.env.TZ;
    try {
      process.env.TZ = "America/Los_Angeles";
      expect(monthWeeks("2026-12", [])[0]![2]?.date).toBe("2026-12-01");
      process.env.TZ = "Pacific/Kiritimati";
      expect(monthWeeks("2026-12", [])[0]![2]?.date).toBe("2026-12-01");
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });
});
