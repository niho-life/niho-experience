import { NextRequest } from "next/server";
import { StoreConflictError } from "@niho-experience/experience-store";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  role: "OWNER" as "OWNER" | "EDITOR" | "VIEWER",
  saveRule: vi.fn(),
  listSchedule: vi.fn(),
  reschedule: vi.fn(),
  shorten: vi.fn(),
  salesState: vi.fn(),
  resolveProduct: vi.fn(),
  poolQuery: vi.fn(),
  getGoogleCalendar: vi.fn().mockResolvedValue(null),
  readCalendar: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: { hostConsoleEnabled: true } }));
vi.mock("@/lib/experience/calendar-actor", () => ({ calendarActor: async () => ({ actor: { providerId: "provider-1", nihoUserId: "user-1" }, access: { kind: "MEMBER", nihoRole: mocks.role } }) }));
vi.mock("@/lib/experience/store-server", () => ({
  experiencePool: () => ({ query: mocks.poolQuery }),
  experienceStore: () => ({ getGoogleCalendar: mocks.getGoogleCalendar, saveScheduleRule: mocks.saveRule, listSchedule: mocks.listSchedule, saveOccurrenceOverride: mocks.reschedule, shortenScheduleRule: mocks.shorten, setOccurrenceSalesState: mocks.salesState, resolveScheduleRuleProduct: mocks.resolveProduct }),
}));
vi.mock("@/lib/experience/google-connection", () => ({ syncGoogleBusy: vi.fn() }));
vi.mock("@/lib/experience/calendar-read", () => ({ readHostCalendar: mocks.readCalendar }));
vi.mock("@/lib/host/relay", () => ({ mutationFromSameOrigin: () => true }));
vi.mock("@/lib/host/server", () => ({
  hostNotFound: () => new Response(null, { status: 404 }),
  isHostMock: () => false,
  noStoreJson: (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "private, no-store" } }),
  siteOrigin: () => "https://experience.example",
}));

import { GET, POST } from "./route";

const COMMAND = "00000000-0000-4000-8000-000000000111";
const recurringRule = {
  id: "rule-1", timeZone: "Asia/Tokyo", startsOn: "2099-01-01",
  localStartTime: "18:00", durationMinutes: 120, capacity: 8, bookingCutoffMinutes: 2880,
  busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, recurrence: { kind: "WEEKENDS" },
};
const request = (body: unknown) => new NextRequest("https://experience.example/host/calendar/data", {
  method: "POST",
  headers: { origin: "https://experience.example", "sec-fetch-site": "same-origin", "content-type": "application/json" },
  body: JSON.stringify({ providerId: "provider-1", ...body as object }),
});

describe("host calendar read range", () => {
  it("accepts a 42-day month picker window and caps the range at 89 days apart", async () => {
    mocks.readCalendar.mockResolvedValue({ canEdit: true, google: {} });
    const read = (toDate: string) => GET(new NextRequest(`https://experience.example/host/calendar/data?providerId=provider-1&fromDate=2099-01-01&toDate=${toDate}`));
    expect((await read("2099-02-11")).status).toBe(200);
    expect(mocks.readCalendar).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.anything(), "2099-01-01", "2099-02-11");
    expect((await read("2099-03-31")).status).toBe(200);
    expect((await read("2099-04-01")).status).toBe(400);
  });
});

describe("host calendar mutation route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.role = "OWNER";
    mocks.poolQuery.mockResolvedValue({ rows: [{ product_id: "experience-1" }] });
    // Like the store: a caller's `beforeWrite` runs for a new command (the real one skips it for a resend), and may refuse.
    mocks.saveRule.mockImplementation(async (...args: unknown[]) => { (args[5] as { beforeWrite?: () => void } | undefined)?.beforeWrite?.(); return { aggregateId: COMMAND, version: 1, repeated: false }; });
    mocks.reschedule.mockImplementation(async (...args: unknown[]) => { (args[6] as { beforeWrite?: () => void } | undefined)?.beforeWrite?.(); return { aggregateId: "rule-1@2099-01-01", version: 2, repeated: false }; });
    mocks.salesState.mockResolvedValue({ aggregateId: "rule-1@2099-01-01", version: 3, repeated: false });
    mocks.resolveProduct.mockResolvedValue("experience-1");
  });

  it("keeps NIHO VIEWER read-only before touching the Experience store", async () => {
    mocks.role = "VIEWER";
    const response = await POST(request({ action: "setSalesState", commandId: COMMAND, occurrenceId: "rule-1@2099-01-01", expectedVersion: null, desiredState: "CLOSED" }));
    expect(response.status).toBe(403);
    expect(mocks.salesState).not.toHaveBeenCalled();
  });

  it("uses the browser UUID as both create identity and idempotency command", async () => {
    const body = { action: "createRule", commandId: COMMAND, experienceId: "experience-1", rule: { timeZone: "Asia/Tokyo", startsOn: "2099-01-01", endsOn: "2099-01-01", localStartTime: "10:00", durationMinutes: 60, capacity: 4, bookingCutoffMinutes: 120, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, recurrence: { kind: "WEEKLY" } } };
    expect((await POST(request(body))).status).toBe(201);
    expect(mocks.saveRule).toHaveBeenCalledWith(expect.anything(), "experience-1", expect.objectContaining({ id: COMMAND }), null, COMMAND, expect.anything());
    mocks.saveRule.mockResolvedValue({ aggregateId: COMMAND, version: 1, repeated: true });
    expect((await POST(request(body))).status).toBe(200);
  });

  it("routes reopen to the orthogonal sales state and leaves timing untouched", async () => {
    const response = await POST(request({ action: "setSalesState", commandId: COMMAND, occurrenceId: "rule-1@2099-01-01", expectedVersion: 2, desiredState: "OPEN" }));
    expect(response.status).toBe(200);
    expect(mocks.salesState).toHaveBeenCalledWith(expect.anything(), "experience-1", "rule-1", { occurrenceId: "rule-1@2099-01-01", desiredState: "OPEN" }, 2, COMMAND);
    expect(mocks.reschedule).not.toHaveBeenCalled();
  });

  it("removes only the end date from the existing rule and uses its observed version", async () => {
    mocks.listSchedule.mockResolvedValue([{ rule: { rule: { ...recurringRule, endsOn: "2099-02-01" }, version: 7 } }]);
    const body = { action: "removeRuleEnd", commandId: COMMAND, experienceId: "experience-1", ruleId: "rule-1", expectedVersion: 7 };
    expect((await POST(request(body))).status).toBe(200);
    expect(mocks.listSchedule).toHaveBeenCalledWith(expect.anything(), "experience-1");
    expect(mocks.saveRule).toHaveBeenCalledWith(expect.anything(), "experience-1", recurringRule, 7, COMMAND);
  });

  it("rejects turning a one-day rule into a permanent recurrence", async () => {
    mocks.listSchedule.mockResolvedValue([{ rule: { rule: { ...recurringRule, endsOn: recurringRule.startsOn }, version: 7 } }]);
    const body = { action: "removeRuleEnd", commandId: COMMAND, experienceId: "experience-1", ruleId: "rule-1", expectedVersion: 7 };
    expect((await POST(request(body))).status).toBe(400);
    expect(mocks.saveRule).not.toHaveBeenCalled();
  });

  it("rejects missing or non-v4 commands", async () => {
    expect((await POST(request({ action: "createRule", experienceId: "experience-1", rule: {} }))).status).toBe(400);
    expect((await POST(request({ action: "createRule", commandId: "not-a-uuid", experienceId: "experience-1", rule: {} }))).status).toBe(400);
    expect(mocks.saveRule).not.toHaveBeenCalled();
  });

  it("refuses a start that has already begun, when adding and when moving, through the store's beforeWrite (#866)", async () => {
    const jst = (offsetMinutes: number) => { const at = new Date(Date.now() + 9 * 3_600_000 + offsetMinutes * 60_000).toISOString(); return { date: at.slice(0, 10), time: at.slice(11, 16) }; };
    const past = jst(-30);
    const create = (when: { date: string; time: string }) => ({ action: "createRule", commandId: COMMAND, experienceId: "experience-1",
      rule: { timeZone: "Asia/Tokyo", startsOn: when.date, endsOn: when.date, localStartTime: when.time, durationMinutes: 60, capacity: 4, bookingCutoffMinutes: 0, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, recurrence: { kind: "WEEKLY" } } });
    const refused = await POST(request(create(past)));
    expect(refused.status).toBe(400);
    // The same shape as every other 400 (an older screen reads `error`), with the reason beside it.
    expect(await refused.json()).toEqual({ error: "invalid_input", reason: "PAST_START" });
    expect((await POST(request(create(jst(90))))).status).toBe(201);

    const move = (when: { date: string; time: string }) => ({ action: "rescheduleOccurrence", commandId: COMMAND, occurrenceId: "rule-1@2099-01-01", expectedVersion: null, localDate: when.date, localStartTime: when.time });
    const movedBack = await POST(request(move(past)));
    expect(movedBack.status).toBe(400);
    expect(await movedBack.json()).toEqual({ error: "invalid_input", reason: "PAST_START" });
    expect((await POST(request(move(jst(90))))).status).toBe(200);
    // Only the host's own entrance asks: the end date can still be taken off a rule that started long ago.
    mocks.listSchedule.mockResolvedValue([{ rule: { rule: { ...recurringRule, startsOn: "2020-01-01", endsOn: "2099-02-01" }, version: 7 } }]);
    expect((await POST(request({ action: "removeRuleEnd", commandId: COMMAND, experienceId: "experience-1", ruleId: "rule-1", expectedVersion: 7 }))).status).toBe(200);
  });

  it("judges a repeat by its first occurrence still to come, not by startsOn: a weekend rule added on a Tuesday evening is fine, today's passed time is skipped, and a rule with nothing left is refused (#866)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // Tuesday 2026-12-01, 18:00 in Japan.
      vi.setSystemTime(new Date("2026-12-01T09:00:00.000Z"));
      const create = (rule: Record<string, unknown>) => POST(request({ action: "createRule", commandId: COMMAND, experienceId: "experience-1",
        rule: { timeZone: "Asia/Tokyo", startsOn: "2026-12-01", localStartTime: "10:00", durationMinutes: 60, capacity: 4, bookingCutoffMinutes: 120, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, ...rule } }));
      // Starts on Saturday: 10:00 today has nothing to do with it.
      expect((await create({ recurrence: { kind: "WEEKENDS" } })).status).toBe(201);
      expect((await create({ recurrence: { kind: "SELECTED_WEEKDAYS", weekdays: ["WEDNESDAY", "THURSDAY"] } })).status).toBe(201);
      // Today matches and its time has passed: the next matching day is the start.
      expect((await create({ recurrence: { kind: "DAILY" } })).status).toBe(201);
      expect((await create({ recurrence: { kind: "WEEKLY" }, endsOn: "2026-12-09" })).status).toBe(201);
      // Nothing left: the only matching day is today, and its time has begun (a Tuesday rule that ends before the next Tuesday).
      for (const rule of [{ recurrence: { kind: "WEEKLY" }, endsOn: "2026-12-01" }, { recurrence: { kind: "DAILY" }, endsOn: "2026-12-01" }, { recurrence: { kind: "WEEKLY" }, endsOn: "2026-12-07" }]) {
        const refused = await create(rule);
        expect(refused.status, JSON.stringify(rule)).toBe(400);
        expect(await refused.json()).toEqual({ error: "invalid_input", reason: "PAST_START" });
      }
      // A time still ahead today is fine.
      expect((await create({ recurrence: { kind: "WEEKLY" }, endsOn: "2026-12-01", localStartTime: "21:00" })).status).toBe(201);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says why a change was refused, keeping `error` as it was for older screens (#866)", async () => {
    const body = { action: "createRule", commandId: COMMAND, experienceId: "experience-1", rule: { timeZone: "Asia/Tokyo", startsOn: "2099-01-01", endsOn: "2099-01-01", localStartTime: "18:00", durationMinutes: 120, capacity: 4, bookingCutoffMinutes: 0, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, recurrence: { kind: "WEEKLY" } } };
    const overlap = { reason: "OVERLAP" as const, with: { localDate: "2099-01-01", localStartTime: "19:00", durationMinutes: 60, sameRule: false } };
    mocks.saveRule.mockRejectedValueOnce(new StoreConflictError("overlaps", overlap));
    const overlapped = await POST(request(body));
    expect(overlapped.status).toBe(409);
    expect(await overlapped.json()).toEqual({ error: "conflict", ...overlap });
    mocks.reschedule.mockRejectedValueOnce(new StoreConflictError("held", { reason: "HAS_RESERVATIONS", scope: "OCCURRENCE" }));
    const held = await POST(request({ action: "rescheduleOccurrence", commandId: COMMAND, occurrenceId: "rule-1@2099-01-01", expectedVersion: 1, localDate: "2099-01-02", localStartTime: "10:00" }));
    expect(held.status).toBe(409);
    expect(await held.json()).toEqual({ error: "conflict", reason: "HAS_RESERVATIONS", scope: "OCCURRENCE" });
    // A conflict that carries no reason answers exactly as before.
    mocks.saveRule.mockRejectedValueOnce(new StoreConflictError("other"));
    const plain = await POST(request(body));
    expect(plain.status).toBe(409);
    expect(await plain.json()).toEqual({ error: "conflict" });
  });

  it("ends a repeat on a day with the stored rule and the version the screen saw, and says which day a booking is on when it refuses (#866)", async () => {
    mocks.listSchedule.mockResolvedValue([{ rule: { rule: { ...recurringRule }, version: 4 } }]);
    mocks.shorten.mockResolvedValue({ aggregateId: "rule-1", version: 5, repeated: false });
    const body = { action: "setRuleEnd", commandId: COMMAND, experienceId: "experience-1", ruleId: "rule-1", expectedVersion: 4, endsOn: "2099-02-01" };
    const response = await POST(request(body));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: "rule-1", version: 5 });
    expect(mocks.shorten).toHaveBeenCalledWith(expect.anything(), "experience-1", { ...recurringRule, endsOn: "2099-02-01" }, 4, COMMAND);

    mocks.shorten.mockRejectedValueOnce(new StoreConflictError("held", { reason: "HAS_RESERVATIONS", scope: "AFTER_END", firstLocalDate: "2099-03-05" }));
    const refused = await POST(request(body));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "conflict", reason: "HAS_RESERVATIONS", scope: "AFTER_END", firstLocalDate: "2099-03-05" });

    // A rule that is not there, a bad date or version: not sent to the store.
    mocks.shorten.mockClear();
    mocks.listSchedule.mockResolvedValue([]);
    expect((await POST(request(body))).status).toBe(404);
    expect((await POST(request({ ...body, endsOn: "tomorrow" }))).status).toBe(400);
    expect((await POST(request({ ...body, expectedVersion: 0 }))).status).toBe(400);
    expect((await POST(request({ ...body, expectedVersion: null }))).status).toBe(400);
    expect(mocks.shorten).not.toHaveBeenCalled();
  });
});
