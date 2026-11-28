import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  role: "OWNER" as "OWNER" | "OPERATOR",
  save: vi.fn(),
  refresh: vi.fn(),
  sync: vi.fn(),
  getStatus: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: { hostConsoleEnabled: true } }));
vi.mock("@/lib/experience/calendar-actor", () => ({ calendarActor: async () => mocks.role === "OWNER"
  ? { actor: { providerId: "provider-a", nihoUserId: "owner-a", calendarRoleCeiling: "OWNER" }, access: { kind: "MEMBER", nihoRole: "OWNER" } }
  : { actor: { providerId: "provider-a", nihoUserId: "operator-a", calendarScope: "OPERATOR" }, access: { kind: "OPERATOR", assignments: [] } } }));
vi.mock("@/lib/experience/resource-google", () => ({ refreshProviderGoogleBusyCalendarSnapshot: mocks.refresh }));
vi.mock("@/lib/experience/google-connection", () => ({ syncGoogleBusy: mocks.sync }));
vi.mock("@niho-experience/experience-store", async () => {
  const actual = await vi.importActual<typeof import("@niho-experience/experience-store")>("@niho-experience/experience-store");
  return { ...actual, ResourceGoogleRepository: class { saveProviderBusyCalendar = mocks.save; } };
});
vi.mock("@/lib/experience/store-server", () => ({
  experiencePool: () => ({}),
  experienceStore: () => ({ getGoogleCalendar: mocks.getStatus }),
}));
vi.mock("@/lib/host/relay", () => ({ mutationFromSameOrigin: (_method: string, headers: Headers) => headers.get("origin") === "https://experience.example" && headers.get("sec-fetch-site") === "same-origin" }));
vi.mock("@/lib/host/server", () => ({
  hostNotFound: () => new Response(null, { status: 404 }), isHostMock: () => false, siteOrigin: () => "https://experience.example",
  noStoreJson: (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "private, no-store" } }),
}));

import { GET, PUT } from "./route";

const commandId = "00000000-0000-4000-8000-000000000123";
const input = { providerId: "provider-a", calendarId: "private-calendar", expectedCalendarId: "primary-calendar", commandId };
const put = (body: unknown, headers: Record<string, string> = {}) => new NextRequest("https://experience.example/host/calendar/google/busy-calendar", {
  method: "PUT", headers: { origin: "https://experience.example", "sec-fetch-site": "same-origin", "content-type": "application/json", ...headers }, body: JSON.stringify(body),
});

describe("provider Google busy-calendar route", () => {
  beforeEach(() => {
    vi.clearAllMocks(); mocks.role = "OWNER";
    mocks.refresh.mockResolvedValue({
      connectionGeneration: 1, selectedCalendarId: "primary-calendar",
      calendars: [{ id: "private-calendar", name: "予約確認用", primary: false }],
    });
    mocks.save.mockResolvedValue({ selectedCalendarId: "private-calendar", changed: true, repeated: false });
    mocks.getStatus.mockResolvedValue({ syncStatus: "FRESH", freshUntilUtc: new Date(Date.now() + 60_000).toISOString() });
  });

  it("returns freshly listed calendars only to the OWNER", async () => {
    const response = await GET(new NextRequest("https://experience.example/host/calendar/google/busy-calendar?providerId=provider-a"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ selectedCalendarId: "primary-calendar", calendars: [{ id: "private-calendar", name: "予約確認用" }] });
    mocks.role = "OPERATOR";
    expect((await GET(new NextRequest("https://experience.example/host/calendar/google/busy-calendar?providerId=provider-a"))).status).toBe(403);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("requires same-origin and an exact bounded command before saving", async () => {
    expect((await PUT(put(input, { origin: "https://evil.example", "sec-fetch-site": "cross-site" }))).status).toBe(403);
    mocks.role = "OPERATOR";
    expect((await PUT(put(input))).status).toBe(403);
    mocks.role = "OWNER";
    expect((await PUT(put({ ...input, extra: true }))).status).toBe(400);
    expect((await PUT(put({ ...input, calendarId: "x".repeat(9_000) }))).status).toBe(413);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("refreshes inventory, saves idempotently, and reports a fail-closed sync result", async () => {
    mocks.sync.mockRejectedValue(new Error("Google unavailable"));
    mocks.getStatus.mockResolvedValue({ syncStatus: "FAILED", freshUntilUtc: null });
    const response = await PUT(put(input));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ selectedCalendarId: "private-calendar", changed: true, syncFresh: false });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ calendarRoleCeiling: "OWNER" }), {
      calendarId: "private-calendar", expectedCalendarId: "primary-calendar",
    }, commandId);
    expect(mocks.sync).toHaveBeenCalledTimes(1);
  });
});
