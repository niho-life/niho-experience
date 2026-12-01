import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ publication: false }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: { get experienceHostPublicationApiEnabled() { return state.publication; } } }));
vi.mock("@niho-experience/experience-store", async () => {
  const actual = await vi.importActual<typeof import("@niho-experience/experience-store")>("@niho-experience/experience-store");
  return { ...actual, evaluateStoredInventories: vi.fn(async (_pool, _providerId, requests: readonly { occurrence: { id: string } }[]) => new Map(requests.map((request) => [request.occurrence.id, { availability: { bookable: false, reason: "INSUFFICIENT_CAPACITY", availableSeats: 0, confirmedSeats: 2, heldSeats: 0 } }]))) };
});

import { readHostCalendar } from "./calendar-read";

describe("operator calendar read model", () => {
  it("keeps an authorized member's new empty calendar usable", async () => {
    const store = {
      listCalendarProducts: vi.fn().mockResolvedValue([]),
      verifyActiveMembership: vi.fn().mockResolvedValue({ role: "OWNER" }),
      getGoogleCalendar: vi.fn().mockResolvedValue(null),
    };
    const data = await readHostCalendar({ query: vi.fn() } as never, store as never,
      { providerId: "provider-a", actorId: "owner-a" }, "2099-01-01", "2099-01-01");
    expect(data).toMatchObject({ scope: "MEMBER", canEdit: true, experiences: [], occurrences: [] });
  });

  it("uses the shared inventory counts for member calendars, including external reservations", async () => {
    const rule = { id: "rule-a", timeZone: "Asia/Tokyo" as const, startsOn: "2099-01-01", endsOn: "2099-01-01", localStartTime: "10:00", durationMinutes: 60,
      capacity: 4, bookingCutoffMinutes: 0, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, recurrence: { kind: "WEEKLY" as const } };
    const store = {
      listCalendarProducts: vi.fn().mockResolvedValue([{ id: "tea", publicTitle: "Synthetic tea", access: { basis: "MEMBER" } }]),
      listSchedule: vi.fn().mockResolvedValue([{ rule: { rule, version: 1 }, overrides: [], salesStates: [] }]),
      verifyActiveMembership: vi.fn().mockResolvedValue({ role: "OWNER" }), getGoogleCalendar: vi.fn().mockResolvedValue(null),
    };
    const pool = { query: vi.fn() };
    const data = await readHostCalendar(pool as never, store as never, { providerId: "provider-a", actorId: "owner-a" }, "2099-01-01", "2099-01-01");
    expect(data.occurrences[0]).toMatchObject({ confirmedSeats: 2, heldSeats: 0, canReschedule: false });
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("says the Google read is current for a week that began before the read window did, and never lets the connection lookup break the calendar (#860)", async () => {
    const now = Date.now();
    const row = {
      providerId: "provider-a", opaqueCalendarId: "calendar-a", blockingEnabled: true, syncStatus: "FRESH" as const, version: 2,
      lastSucceededAtUtc: new Date(now - 5 * 60_000).toISOString(), freshUntilUtc: new Date(now + 20 * 60_000).toISOString(),
      // The window a read left before #834: a day back, 90 days ahead.
      coverageStartUtc: new Date(now - 86_400_000).toISOString(), coverageEndUtc: new Date(now + 90 * 86_400_000).toISOString(),
    };
    const store = {
      listCalendarProducts: vi.fn().mockResolvedValue([]), verifyActiveMembership: vi.fn().mockResolvedValue({ role: "OWNER" }), getGoogleCalendar: vi.fn().mockResolvedValue(row),
    };
    const today = new Date(now + 9 * 3_600_000).toISOString().slice(0, 10);
    const weekStart = new Date(Date.parse(`${today}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("provider_google_connections")) throw new Error("lookup unavailable");
      return { rows: [] };
    });
    const data = await readHostCalendar({ query } as never, store as never, { providerId: "provider-a", actorId: "owner-a" }, weekStart, today);
    expect(data.google).toMatchObject({ connected: true, canManage: true, blockingEnabled: true, syncStatus: "FRESH", lastCheckedAt: row.lastSucceededAtUtc });
    expect(data.google.coveredThrough).toBeUndefined();
    expect(data.google.needsReconnect).toBeUndefined();
    // Past the read's end (90 days ahead), and only then, it names the last day read.
    const far = new Date(Date.parse(`${today}T00:00:00Z`) + 120 * 86_400_000).toISOString().slice(0, 10);
    const beyond = await readHostCalendar({ query } as never, store as never, { providerId: "provider-a", actorId: "owner-a" }, today, far);
    expect(beyond.google).toMatchObject({ syncStatus: "FRESH", coveredThrough: new Date(now + 9 * 3_600_000 + 90 * 86_400_000).toISOString().slice(0, 10) });
  });

  it("reads the owner's cover photos in one query scoped to the current products", async () => {
    state.publication = true;
    const store = {
      listCalendarProducts: vi.fn().mockResolvedValue([
        { id: "tea", publicTitle: "Synthetic tea", access: { basis: "MEMBER" } },
        { id: "pottery", publicTitle: "Synthetic pottery", access: { basis: "MEMBER" } },
      ]),
      listSchedule: vi.fn().mockResolvedValue([]),
      verifyActiveMembership: vi.fn().mockResolvedValue({ role: "OWNER" }),
      getGoogleCalendar: vi.fn().mockResolvedValue(null),
    };
    const pool = { query: vi.fn().mockResolvedValue({ rows: [{ product_id: "tea", asset_id: "synthetic-cover" }] }) };
    try {
      const data = await readHostCalendar(pool as never, store as never,
        { providerId: "provider-a", actorId: "owner-a" }, "2099-01-01", "2099-02-11");
      expect(data.experiences).toEqual([
        { id: "tea", title: "Synthetic tea", cover: "/host/api/products/tea/media/synthetic-cover?providerId=provider-a" },
        { id: "pottery", title: "Synthetic pottery", cover: null },
      ]);
      expect(pool.query).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("experience_product_media_selection"),
        ["provider-a", ["tea", "pottery"], "owner-a"]);

      pool.query.mockClear();
      const restricted = await readHostCalendar(pool as never, store as never,
        { providerId: "provider-a", actorId: "owner-a", calendarRoleCeiling: "EDITOR" }, "2099-01-01", "2099-02-11");
      expect(restricted.experiences.every(({ cover }) => cover === null)).toBe(true);
      expect(pool.query).not.toHaveBeenCalled();
    } finally {
      state.publication = false;
    }
  });

  it("uses reservation data only for canReschedule and omits counts, free seats, busy intervals, and Google identity", async () => {
    const rule = { id: "rule-a", timeZone: "Asia/Tokyo" as const, startsOn: "2099-01-01", endsOn: "2099-01-01", localStartTime: "10:00", durationMinutes: 60,
      capacity: 4, bookingCutoffMinutes: 0, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, recurrence: { kind: "WEEKLY" as const } };
    const store = {
      listCalendarProducts: vi.fn().mockResolvedValue([{ id: "tea", publicTitle: "Synthetic tea", sellerDisplayName: "Synthetic seller", access: { basis: "OPERATOR", version: 1, assignmentLabel: "Teacher" } }]),
      listSchedule: vi.fn().mockResolvedValue([{ rule: { providerId: "provider-a", productId: "tea", rule, version: 1 }, overrides: [], salesStates: [] }]),
      verifyActiveMembership: vi.fn(), getGoogleCalendar: vi.fn(),
    };
    const pool = { query: vi.fn().mockImplementation(async (sql: string) => sql.includes("FROM bookings")
      ? { rows: [{ occurrence_id: "rule-a@2099-01-01", confirmed_seats: "2", held_seats: "0" }] } : { rows: [] }) };
    const data = await readHostCalendar(pool as never, store as never, { providerId: "provider-a", actorId: "operator-a" }, "2099-01-01", "2099-01-01");
    expect(data.scope).toBe("OPERATOR");
    expect(data.busyIntervals).toEqual([]);
    expect(data.google).toEqual({ connected: false, canManage: false, blockingEnabled: false, syncStatus: "STALE" });
    expect(store.getGoogleCalendar).not.toHaveBeenCalled();
    expect(data.occurrences[0]).toMatchObject({ experienceId: "tea", canReschedule: false, availabilityReason: "INSUFFICIENT_CAPACITY" });
    expect(data.occurrences[0]).not.toHaveProperty("confirmedSeats");
    expect(data.occurrences[0]).not.toHaveProperty("heldSeats");
    expect(data.occurrences[0]).not.toHaveProperty("availableSeats");
    expect(JSON.stringify(data)).not.toMatch(/opaque|calendarId|externalAccount/i);
  });
});
