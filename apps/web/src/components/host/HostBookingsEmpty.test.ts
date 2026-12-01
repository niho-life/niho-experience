import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { cutoffText, HostBookingsEmptyView, nextSessions } from "./HostBookingsEmpty";

vi.mock("next/link", () => ({ default: ({ href, children, className, ...rest }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className, ...rest }, children as string) }));

const occurrence = (patch: Record<string, unknown>) => ({ id: "o1", localDate: "2026-12-05", localStartTime: "18:00", durationMinutes: 120, status: "OPEN", experienceTitle: "Dinner", availabilityReason: "AVAILABLE", availableSeats: 8, bookingCutoffMinutes: 120, ...patch }) as unknown as HostCalendarData["occurrences"][number];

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

describe("when an open session stops taking bookings (#865)", () => {
  it("counts the cutoff back from the start on the session's own clock, over midnight too", () => {
    expect(cutoffText("2026-12-05", "18:00", 120)).toBe("受付は 12/5 16:00 まで");
    expect(cutoffText("2026-12-05", "09:30", 24 * 60)).toBe("受付は 12/4 09:30 まで");
    expect(cutoffText("2026-12-01", "01:00", 180)).toBe("受付は 11/30 22:00 まで");
    expect(cutoffText("2027-01-01", "10:00", 2 * 24 * 60 + 90)).toBe("受付は 12/30 08:30 まで");
    expect(cutoffText("2026-12-05", "18:00", 0)).toBe("受付は開始まで");
  });

  it("is on each open session the empty list shows, beside its time", () => {
    const sessions = nextSessions({ occurrences: [occurrence({ id: "a" })] }, "2026-12-01");
    const html = renderToStaticMarkup(createElement(HostBookingsEmptyView, { next: { status: "done", sessions }, providerId: null, cover: null, ownerPublishedExperience: null })).replace(/<!-- -->/g, "");
    expect(html).toContain("18:00 – 20:00 ・ 受付は 12/5 16:00 まで");
    expect(html).toContain("あと8人");
  });
});
