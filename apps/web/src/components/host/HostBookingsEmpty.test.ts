import { describe, expect, it } from "vitest";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { nextSessions } from "./HostBookingsEmpty";

const occurrence = (patch: Record<string, unknown>) => ({ id: "o1", localDate: "2026-12-05", localStartTime: "18:00", durationMinutes: 120, status: "OPEN", experienceTitle: "Dinner", availabilityReason: "AVAILABLE", availableSeats: 8, ...patch }) as unknown as HostCalendarData["occurrences"][number];

describe("the sessions the empty list shows (#838)", () => {
  it("takes the open ones still ahead, nearest first, two at most, with the seats left", () => {
    const data = { occurrences: [
      occurrence({ id: "late", localDate: "2026-12-07" }),
      occurrence({ id: "past", localDate: "2026-11-30" }),
      occurrence({ id: "closed", localDate: "2026-12-04", status: "CLOSED" }),
      occurrence({ id: "full", localDate: "2026-12-04", availabilityReason: "SOLD_OUT", availableSeats: 0 }),
      occurrence({ id: "b", localDate: "2026-12-05", localStartTime: "18:00" }),
      occurrence({ id: "a", localDate: "2026-12-05", localStartTime: "12:00", availableSeats: 3 }),
    ] };
    expect(nextSessions(data, "2026-12-01").map((session) => [session.id, session.seatsLeft])).toEqual([["a", 3], ["b", 8]]);
    expect(nextSessions({ occurrences: [] }, "2026-12-01")).toEqual([]);
  });
});
