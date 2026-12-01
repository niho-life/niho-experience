import { describe, expect, it } from "vitest";
import { type Interval, bookingDeadlineLabel, canAddOnDay, deadlineMs, monthDayTimeLabel, nextOpenSlot, occurrenceDates, occurrenceInTheWay, occurrenceInTheWayOnDates, openIntervals, ruleSlotStatus, slotStatus, startMs, windowLabel } from "./add-slot";

// 2026-12-01 18:00 in Japan.
const NOW = Date.parse("2026-12-01T18:00:00+09:00");

describe("add-slot (#866)", () => {
  it("says whether a start has begun, or only its booking deadline has passed", () => {
    expect(slotStatus("2026-12-01", "10:00", 120, NOW)).toBe("past");
    expect(slotStatus("2026-12-01", "18:00", 0, NOW)).toBe("past");
    // 19:00 with a 2h deadline closed at 17:00; 20:00 closes at 18:00 (now): closed. 20:30 is still open.
    expect(slotStatus("2026-12-01", "19:00", 120, NOW)).toBe("closed");
    expect(slotStatus("2026-12-01", "20:00", 120, NOW)).toBe("closed");
    expect(slotStatus("2026-12-01", "20:30", 120, NOW)).toBe("ok");
    expect(slotStatus("2026-12-02", "10:00", 120, NOW)).toBe("ok");
    expect(slotStatus("2026-11-30", "23:59", 0, NOW)).toBe("past");
    expect(deadlineMs("2026-12-05", "18:00", 120)).toBe(Date.parse("2026-12-05T16:00:00+09:00"));
  });

  it("writes the booking deadline of an occurrence the way the bookings screen does, in Japan time", () => {
    expect(bookingDeadlineLabel({ startUtc: "2026-12-05T09:00:00.000Z", bookingCutoffMinutes: 120 })).toBe("12/5 16:00");
    expect(bookingDeadlineLabel({ startUtc: "2026-12-05T09:00:00.000Z", bookingCutoffMinutes: 0 })).toBe("12/5 18:00");
    expect(bookingDeadlineLabel({ startUtc: "2026-12-05T15:30:00.000Z", bookingCutoffMinutes: 60 })).toBe("12/5 23:30");
    expect(monthDayTimeLabel(Date.parse("2027-01-05T08:05:00+09:00"))).toBe("1/5 08:05");
    expect(windowLabel("18:00", 120)).toBe("18:00–20:00");
    expect(windowLabel("23:00", 90)).toBe("23:00–00:30");
  });

  it("offers the add entrance only on a day that still has a time before its deadline: not a past day, not a day whose times are all closed", () => {
    expect(canAddOnDay("2026-11-30", "2026-12-01", 120, NOW)).toBe(false);
    expect(canAddOnDay("2026-12-02", "2026-12-01", 120, NOW)).toBe(true);
    expect(canAddOnDay("2026-12-01", "2026-12-01", 120, NOW)).toBe(true);
    // 23:15 with a 2h deadline: nothing left today (the last start, 23:30, closed at 21:30).
    const late = Date.parse("2026-12-01T23:15:00+09:00");
    expect(canAddOnDay("2026-12-01", "2026-12-01", 120, late)).toBe(false);
    expect(canAddOnDay("2026-12-02", "2026-12-01", 120, late)).toBe(true);
    // With no deadline the evening is still there.
    expect(canAddOnDay("2026-12-01", "2026-12-01", 0, late)).toBe(true);
  });

  it("keeps a free, open time as it is, and otherwise moves to the next open one", () => {
    const base = { cutoffMinutes: 120, durationMinutes: 60, now: NOW, occupied: [] as Interval[] };
    expect(nextOpenSlot({ ...base, day: "2026-12-03", time: "10:00" })).toEqual({ day: "2026-12-03", time: "10:00", moved: false });
    // Today at 10:00 has passed: the next open start the same day (20:30 closes at 18:30).
    expect(nextOpenSlot({ ...base, day: "2026-12-01", time: "10:00" })).toEqual({ day: "2026-12-01", time: "20:30", moved: true });
    // A past day goes to the next day that has an open time, at the time that was asked for.
    expect(nextOpenSlot({ ...base, day: "2026-11-28", time: "10:00" })).toEqual({ day: "2026-12-01", time: "20:30", moved: true });
    // Late in the evening there is nothing left today: tomorrow, at the asked-for time.
    expect(nextOpenSlot({ ...base, now: Date.parse("2026-12-01T23:15:00+09:00"), day: "2026-12-01", time: "10:00" })).toEqual({ day: "2026-12-02", time: "10:00", moved: true });
  });

  it("skips an open occurrence of the same product (the server would refuse it) and goes on to the next free start", () => {
    const base = { cutoffMinutes: 120, durationMinutes: 90, now: NOW };
    const occupied = [{ startMs: startMs("2026-12-03", "18:00"), endMs: startMs("2026-12-03", "20:00") }];
    expect(nextOpenSlot({ ...base, day: "2026-12-03", time: "18:00", occupied })).toEqual({ day: "2026-12-03", time: "20:00", moved: true });
    // 17:00 for 90 minutes runs into the 18:00 one, and so does every start until it ends.
    expect(nextOpenSlot({ ...base, day: "2026-12-03", time: "17:00", occupied })).toEqual({ day: "2026-12-03", time: "20:00", moved: true });
    // Occupied all day: tomorrow, at the time that was asked for.
    const all = [{ startMs: startMs("2026-12-03", "00:00"), endMs: startMs("2026-12-04", "00:00") }];
    expect(nextOpenSlot({ ...base, day: "2026-12-03", time: "10:00", occupied: all })).toEqual({ day: "2026-12-04", time: "10:00", moved: true });
  });

  it("names the open occurrence of the same experience that is in the way; a paused one, another experience's, or one that only touches is not", () => {
    const item = (over: Record<string, unknown>) => ({
      id: "o", ruleId: "r", sourceLocalDate: "2026-12-03", localDate: "2026-12-03", localStartTime: "18:00", timeZone: "Asia/Tokyo" as const,
      startUtc: "2026-12-03T09:00:00.000Z", endUtc: "2026-12-03T11:00:00.000Z", durationMinutes: 120, capacity: 8, bookingCutoffMinutes: 120,
      busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, status: "OPEN" as const, rescheduled: false, experienceId: "dinner", experienceTitle: "合成の料理体験",
      availableSeats: 3, availabilityReason: "AVAILABLE" as const, confirmedSeats: 5, heldSeats: 0, canReschedule: true, ...over,
    });
    const list = [item({}), item({ id: "p", status: "CLOSED", startUtc: "2026-12-04T09:00:00.000Z", endUtc: "2026-12-04T11:00:00.000Z" }), item({ id: "t", experienceId: "tea", startUtc: "2026-12-05T09:00:00.000Z", endUtc: "2026-12-05T11:00:00.000Z" })];
    expect(occurrenceInTheWay("2026-12-03", "19:00", 60, list, "dinner")?.id).toBe("o");
    expect(occurrenceInTheWay("2026-12-03", "20:00", 60, list, "dinner")).toBeNull();
    expect(occurrenceInTheWay("2026-12-03", "16:00", 120, list, "dinner")).toBeNull();
    expect(occurrenceInTheWay("2026-12-04", "18:00", 60, list, "dinner")).toBeNull();
    expect(occurrenceInTheWay("2026-12-05", "18:00", 60, list, "dinner")).toBeNull();
    expect(openIntervals(list, "dinner")).toHaveLength(1);
  });

  it("lists a repeat's own occurrence dates: a weekend rule added on a Tuesday starts on Saturday, a weekly one on the same weekday", () => {
    // 2026-12-01 is a Tuesday.
    expect(occurrenceDates("2026-12-01", "ONCE", [])).toEqual(["2026-12-01"]);
    expect(occurrenceDates("2026-12-01", "WEEKENDS", []).slice(0, 4)).toEqual(["2026-12-05", "2026-12-06", "2026-12-12", "2026-12-13"]);
    expect(occurrenceDates("2026-12-01", "WEEKLY", [])).toEqual(["2026-12-01", "2026-12-08", "2026-12-15"]);
    expect(occurrenceDates("2026-12-01", "SELECTED_WEEKDAYS", ["WEDNESDAY", "THURSDAY"]).slice(0, 3)).toEqual(["2026-12-02", "2026-12-03", "2026-12-09"]);
    expect(occurrenceDates("2026-12-01", "SELECTED_WEEKDAYS", [])).toEqual([]);
    expect(occurrenceDates("2026-12-01", "DAILY", [])).toHaveLength(15);
  });

  it("judges a repeat by the occurrences it will have: today's passed time is skipped for the next matching day, and only a repeat with nothing left is refused", () => {
    // Tuesday 18:00; 10:00 today has begun.
    const status = (repeat: Parameters<typeof occurrenceDates>[1], weekdays: string[], time: string, day = "2026-12-01") => ruleSlotStatus(occurrenceDates(day, repeat, weekdays), time, 120, NOW);
    // The two cases that were refused wrongly: weekends from a Tuesday evening, and Wed/Thu.
    expect(status("WEEKENDS", [], "10:00")).toBe("ok");
    expect(status("SELECTED_WEEKDAYS", ["WEDNESDAY", "THURSDAY"], "10:00")).toBe("ok");
    // Today matches and its time has passed: the next matching day counts.
    expect(status("DAILY", [], "10:00")).toBe("ok");
    expect(status("WEEKLY", [], "10:00")).toBe("ok");
    // Only one date, and it is past (or closed): refused, and which one it is.
    expect(status("ONCE", [], "10:00")).toBe("past");
    expect(status("ONCE", [], "19:00")).toBe("closed");
    expect(status("ONCE", [], "20:30")).toBe("ok");
    // No weekday chosen: another check's to make.
    expect(status("SELECTED_WEEKDAYS", [], "10:00")).toBe("ok");
  });

  it("looks for an overlap on the dates the repeat will have, not on the day it is added from", () => {
    const item = (day: string) => ({
      id: day, ruleId: "r", sourceLocalDate: day, localDate: day, localStartTime: "18:00", timeZone: "Asia/Tokyo" as const, startUtc: new Date(startMs(day, "18:00")).toISOString(),
      endUtc: new Date(startMs(day, "20:00")).toISOString(), durationMinutes: 120, capacity: 8, bookingCutoffMinutes: 120, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0,
      status: "OPEN" as const, rescheduled: false, experienceId: "dinner", experienceTitle: "合成の料理体験", availableSeats: 3, availabilityReason: "AVAILABLE" as const,
      confirmedSeats: 0, heldSeats: 0, canReschedule: true,
    });
    const tuesday = [item("2026-12-01")];
    // An occurrence on the Tuesday the sheet is opened from does not matter to a Wed/Thu repeat at the same time...
    expect(occurrenceInTheWayOnDates(occurrenceDates("2026-12-01", "SELECTED_WEEKDAYS", ["WEDNESDAY", "THURSDAY"]), "18:00", 120, tuesday, "dinner")).toBeNull();
    // ...but one on a Wednesday does.
    expect(occurrenceInTheWayOnDates(occurrenceDates("2026-12-01", "SELECTED_WEEKDAYS", ["WEDNESDAY", "THURSDAY"]), "19:00", 60, [item("2026-12-02")], "dinner")?.localDate).toBe("2026-12-02");
    expect(occurrenceInTheWayOnDates(["2026-12-01"], "19:00", 60, tuesday, "dinner")?.localDate).toBe("2026-12-01");
  });
});
