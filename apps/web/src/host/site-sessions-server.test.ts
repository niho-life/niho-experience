import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoreAccessDeniedError, StoreNotFoundError, StoreValidationError, type HostActor, type HostGuestBooking, type HostGuestSession } from "@niho-experience/experience-store";
import type { HostProvider } from "@/lib/host/providers";

/** ホーム and この回 for the bookings made on this site against a stubbed experience store (#285 slice 8b, #107). */
const state = vi.hoisted(() => ({
  config: { guestBookingEnabled: true, guestMailEnabled: true },
  mock: false,
  store: null as null | Record<string, ReturnType<typeof vi.fn>>,
  attendance: null as null | Record<string, ReturnType<typeof vi.fn>>,
  cancellations: null as null | Record<string, ReturnType<typeof vi.fn>>,
  session: null as null | { accessTokenExpiresAt: number },
  providers: { status: "ok", providers: [] } as { status: string; providers?: { id: string; actorId: string; memberRole: string }[] },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: state.config }));
vi.mock("@/lib/experience/store-server", () => ({ guestBookingRepository: () => state.store, bookingAttendance: () => state.attendance, bookingCancellations: () => state.cancellations }));
vi.mock("@/lib/host/server", () => ({ isHostMock: () => state.mock, readHostSession: async () => state.session, loadHostProviders: async () => state.providers }));
vi.mock("@/lib/host/session", () => ({ accessTokenUsable: (session: { accessTokenExpiresAt: number }, now: number) => session.accessTokenExpiresAt > now }));

import { HOST_INVALID_INPUT_TEXT, HOST_SESSION_ENDED_TEXT } from "./errors";
import { isSiteCancelNotDone, SITE_BOOKING_LOAD_FAILED_TEXT, SITE_CANCEL_RESULT_UNKNOWN_TEXT } from "./site-bookings";
import { SITE_BOOKING_OWNER_ONLY_TEXT } from "./site-bookings-server";
import { SITE_ATTENDANCE_FAILED_TEXT, SITE_ATTENDANCE_NOT_CONFIRMED_TEXT, SITE_ATTENDANCE_NOT_STARTED_TEXT } from "./site-sessions";
import { cancelSiteSessionAsOwner, loadSiteHome, loadSiteSession, recordSiteAttendanceAsOwner } from "./site-sessions-server";

const OWNER = { id: "sample-provider", actorId: "sample-niho-user", memberRole: "OWNER" } as HostProvider;
const ACTOR: HostActor = { providerId: "sample-provider", actorId: "sample-niho-user", calendarRoleCeiling: "OWNER" };
const QUERY = { date: "2026-11-01", start: "10:00", experience: "tea", offer: "sample-am" };

const SESSION: HostGuestSession = {
  productId: "tea", productTitle: "Synthetic tea ceremony", offerId: "sample-am", localDate: "2026-11-01", localStartTime: "10:00", timeZone: "Asia/Tokyo",
  startUtc: "2026-11-01T01:00:00.000Z", endUtc: "2026-11-01T02:30:00.000Z", participants: 3, confirmedParticipants: 2, minimumAttendance: null, bookings: 2, paymentReviews: 1,
};
const STORED: HostGuestBooking = {
  publicBookingId: "00000000-0000-4000-8000-000000000285", productId: "tea", productTitle: "Synthetic tea ceremony", offerId: "sample-am", status: "CONFIRMED",
  localDate: "2026-11-01", localStartTime: "10:00", timeZone: "Asia/Tokyo", startUtc: "2026-11-01T01:00:00.000Z", endUtc: "2026-11-01T02:30:00.000Z",
  adultCount: 2, childCount: 0, language: "JA", salesChannel: "SITE", guest: { name: "Sample Guest", phone: "+81 90 0000 0000", note: null, answers: [] },
  currency: "JPY", adultUnitAmount: 4000, childUnitAmount: null, totalAmount: 8000, platformFee: { supportEnabled: false, basisPoints: 1000, amount: 800 },
  saleConditions: { minimumChargeableParticipants: 1, minimumAttendance: null, cancellationWindowMinutesBeforeStart: null, cancellationRefundBasisPoints: 0 },
  providerAmount: 7200, cancellationPolicy: "NONE", bookedAtUtc: "2026-10-31T03:04:00.000Z", paidAtUtc: "2026-10-31T03:06:00.000Z", cancelledAtUtc: null, cancelledBy: null, cancellationReason: null, cancellationNote: null, refundedAmount: 0, refundPendingAmount: 0, refundFailed: false, cancellationRequested: false,
};

const KEY = { productId: "tea", offerId: "sample-am", localDate: "2026-11-01", localStartTime: "10:00" };
const MARK = { publicBookingId: STORED.publicBookingId, status: "ATTENDED", recordedAtUtc: "2026-11-01T01:20:00.000Z" };

beforeEach(() => {
  Object.assign(state.config, { guestBookingEnabled: true, guestMailEnabled: true });
  state.mock = false;
  vi.useRealTimers();
  state.store = {
    listGuestSessionsForHost: vi.fn(async () => [SESSION]),
    listGuestBookingsForSession: vi.fn(async () => [STORED]),
  };
  state.attendance = null;
  state.cancellations = {
    cancelSessionAsHost: vi.fn(async () => ({ outcome: "CANCELLED", repeated: false, bookingIds: [STORED.publicBookingId], refunds: [] })),
    recordRefundSubmission: vi.fn(async () => "SUCCEEDED"),
  };
  state.session = { accessTokenExpiresAt: Date.now() + 3_600_000 };
  state.providers = { status: "ok", providers: [{ id: "sample-provider", actorId: "sample-niho-user", memberRole: "OWNER" }] };
});

describe("loadSiteHome", () => {
  it("reads the OWNER's sessions from the start of today in Japan into today's rows and 次にすること", async () => {
    // 01:30 on 1 November in Japan.
    vi.useFakeTimers({ now: Date.parse("2026-10-31T16:30:00.000Z"), toFake: ["Date"] });
    const load = await loadSiteHome(OWNER);
    expect(state.store?.listGuestSessionsForHost).toHaveBeenCalledWith(ACTOR, { from: "2026-10-31T15:00:00.000Z", limit: 100 });
    expect(load.status).toBe("live");
    if (load.status !== "live") return;
    expect(load.sessions.today.map((row) => [row.title, row.seats, row.bookings, row.phase?.text])).toEqual([["Synthetic tea ceremony", "3名", "2件", "開始前"]]);
    expect(load.sessions.tomorrow).toEqual([]);
    expect(load.todos.map((todo) => [todo.title, todo.action?.href])).toEqual([["確認待ちの支払いがあります", "/host/bookings/session?date=2026-11-01&start=10%3A00&experience=tea&offer=sample-am"]]);
    expect(JSON.stringify(load)).not.toMatch(/@|\+81|Sample Guest/);
  });

  it("lets a COHOST see sessions without the payment todo, keeps EDITOR closed, and says when the DB fails", async () => {
    expect(await loadSiteHome({ ...OWNER, memberRole: "EDITOR" })).toEqual({ status: "closed" });
    expect(await loadSiteHome({ ...OWNER, memberRole: "COHOST" })).toMatchObject({ status: "live", todos: [], sessions: { today: expect.any(Array) } });
    state.store!.listGuestSessionsForHost!.mockRejectedValueOnce(new StoreAccessDeniedError());
    expect(await loadSiteHome(OWNER)).toEqual({ status: "closed" });
    state.store!.listGuestSessionsForHost!.mockRejectedValueOnce(new Error("synthetic outage"));
    expect(await loadSiteHome(OWNER)).toEqual({ status: "error" });
    state.store = null;
    expect(await loadSiteHome(OWNER)).toEqual({ status: "closed" });
  });
});

describe("loadSiteSession", () => {
  it("opens the ordinary preview's same Experience reservation without reading the store", async () => {
    state.mock = true;
    const query = { date: "2026-10-24", start: "18:00", experience: "community-dinner", offer: "offer-dinner" };
    const load = await loadSiteSession({ ...OWNER, id: "sample-provider-kitchen" }, query);
    expect(load).toMatchObject({ status: "live", preview: true, attendance: false, messages: true, session: { bookings: [{ id: "00000000-0000-4000-8000-00000000b101", guest: "Hannah Kim" }] } });
    expect(await loadSiteSession({ ...OWNER, id: "sample-provider-studio" }, query)).toMatchObject({ status: "live", session: null });
    expect(await loadSiteSession({ ...OWNER, memberRole: "EDITOR" }, query)).toEqual({ status: "closed" });
    expect(state.store!.listGuestBookingsForSession).not.toHaveBeenCalled();
  });
  it("reads the session the address names by its snapshot's day and start, with the guests' phones", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-11-01T01:30:00.000Z"), toFake: ["Date"] });
    const load = await loadSiteSession(OWNER, QUERY);
    expect(state.store?.listGuestBookingsForSession).toHaveBeenCalledWith(ACTOR, { productId: "tea", offerId: "sample-am", localDate: "2026-11-01", localStartTime: "10:00" });
    expect(load).toMatchObject({ status: "live", now: "2026-11-01T10:30", attendance: false, session: { date: "2026-11-01", start: "10:00", end: "11:30", title: "Synthetic tea ceremony", capacity: null } });
    expect(load.status === "live" && load.session?.bookings.map((booking) => [booking.guest, booking.phone, booking.language])).toEqual([["Sample Guest", "+81 90 0000 0000", "ja"]]);
    expect(JSON.stringify(load)).not.toMatch(/@/);
  });

  it("finds no session without bookings here or for an address the store cannot read", async () => {
    state.store!.listGuestBookingsForSession!.mockResolvedValueOnce([]);
    expect(await loadSiteSession(OWNER, QUERY)).toMatchObject({ status: "live", session: null });
    state.store!.listGuestBookingsForSession!.mockRejectedValueOnce(new StoreValidationError("offerId must be a stable 1-256 character identifier."));
    expect(await loadSiteSession(OWNER, { ...QUERY, offer: "not an id" })).toMatchObject({ status: "live", session: null });
  });

  it("lets a COHOST see guest PII/reply without attendance or financial data, and fails closed on revocation/outage", async () => {
    const cohost = await loadSiteSession({ ...OWNER, memberRole: "COHOST" }, QUERY);
    expect(cohost).toMatchObject({ status: "live", attendance: false, messages: true, session: { bookings: [{ guest: "Sample Guest", phone: "+81 90 0000 0000", site: { cancellationPolicy: "NONE" } }] } });
    const cohostSite = cohost.status === "live" ? cohost.session?.bookings[0]?.site : null;
    expect(cohostSite).not.toHaveProperty("fee"); expect(cohostSite).not.toHaveProperty("payoutYen"); expect(cohostSite).not.toHaveProperty("cancellation");
    state.store!.listGuestBookingsForSession!.mockRejectedValueOnce(new StoreAccessDeniedError());
    expect(await loadSiteSession(OWNER, QUERY)).toEqual({ status: "closed" });
    state.store!.listGuestBookingsForSession!.mockRejectedValueOnce(new Error("synthetic outage"));
    expect(await loadSiteSession(OWNER, QUERY)).toEqual({ status: "error" });
    state.store = null;
    expect(await loadSiteSession(OWNER, QUERY)).toEqual({ status: "closed" });
  });
});

describe("出欠 of this site's bookings (#107)", () => {
  it("reads the session's marks and capacity with its bookings where attendance is kept", async () => {
    state.attendance = { readSessionForHost: vi.fn(async () => ({ capacity: 8, marks: [MARK] })) };
    const load = await loadSiteSession(OWNER, QUERY);
    expect(state.attendance.readSessionForHost).toHaveBeenCalledWith(ACTOR, KEY);
    expect(load).toMatchObject({ status: "live", attendance: true, session: { capacity: 8 } });
    expect(load.status === "live" && load.session?.bookings.map((booking) => booking.attendance)).toEqual(["attended"]);
    // No bookings here: nothing more to read.
    state.store!.listGuestBookingsForSession!.mockResolvedValueOnce([]);
    expect(await loadSiteSession(OWNER, QUERY)).toMatchObject({ status: "live", session: null, attendance: true });
    expect(state.attendance.readSessionForHost).toHaveBeenCalledTimes(1);
  });

  it("says the guests could not be read when the marks could not be: none is shown as 未記録 by mistake", async () => {
    state.attendance = { readSessionForHost: vi.fn(async () => { throw new Error("synthetic outage"); }) };
    expect(await loadSiteSession(OWNER, QUERY)).toEqual({ status: "error" });
  });

  it("keeps the OWNER's mark and answers what the store kept", async () => {
    state.attendance = { recordAsHost: vi.fn(async () => ({ outcome: "RECORDED", mark: { ...MARK, status: "NO_SHOW" } })) };
    expect(await recordSiteAttendanceAsOwner("sample-provider", STORED.publicBookingId, "no_show")).toEqual({ ok: true, message: "", attendance: "no_show" });
    expect(state.attendance.recordAsHost).toHaveBeenCalledWith(ACTOR, STORED.publicBookingId, "NO_SHOW");
  });

  it("changes nothing before the start by the store's clock, or for a booking no longer confirmed", async () => {
    state.attendance = { recordAsHost: vi.fn(async () => ({ outcome: "NOT_STARTED", mark: null })) };
    expect(await recordSiteAttendanceAsOwner("sample-provider", STORED.publicBookingId, "attended")).toEqual({ ok: false, message: SITE_ATTENDANCE_NOT_STARTED_TEXT });
    state.attendance.recordAsHost!.mockResolvedValueOnce({ outcome: "NOT_CONFIRMED", mark: null });
    expect(await recordSiteAttendanceAsOwner("sample-provider", STORED.publicBookingId, "attended")).toEqual({ ok: false, message: SITE_ATTENDANCE_NOT_CONFIRMED_TEXT });
  });

  it("is the OWNER's with a live sign-in, and says why it failed", async () => {
    state.attendance = { recordAsHost: vi.fn(async () => ({ outcome: "RECORDED", mark: MARK })) };
    state.session = null;
    expect(await recordSiteAttendanceAsOwner("sample-provider", STORED.publicBookingId, "attended")).toEqual({ ok: false, message: HOST_SESSION_ENDED_TEXT });
    state.session = { accessTokenExpiresAt: Date.now() + 3_600_000 };
    state.providers = { status: "ok", providers: [{ id: "sample-provider", actorId: "sample-niho-user", memberRole: "COHOST" }] };
    expect(await recordSiteAttendanceAsOwner("sample-provider", STORED.publicBookingId, "attended")).toEqual({ ok: false, message: SITE_BOOKING_OWNER_ONLY_TEXT });
    state.providers = { status: "ok", providers: [{ id: "sample-provider", actorId: "sample-niho-user", memberRole: "OWNER" }] };
    expect(state.attendance.recordAsHost).not.toHaveBeenCalled();

    for (const [error, message] of [
      [new StoreAccessDeniedError(), SITE_BOOKING_OWNER_ONLY_TEXT],
      [new StoreValidationError("attendance must be ATTENDED or NO_SHOW."), HOST_INVALID_INPUT_TEXT],
      [new StoreNotFoundError("guest booking"), SITE_BOOKING_LOAD_FAILED_TEXT],
      [new Error("synthetic outage"), SITE_ATTENDANCE_FAILED_TEXT],
    ] as const) {
      state.attendance.recordAsHost!.mockRejectedValueOnce(error);
      expect(await recordSiteAttendanceAsOwner("sample-provider", STORED.publicBookingId, "attended")).toEqual({ ok: false, message });
    }
    // The flag is off (or no DB): nothing to keep it in.
    state.attendance = null;
    expect(await recordSiteAttendanceAsOwner("sample-provider", STORED.publicBookingId, "attended")).toEqual({ ok: false, message: SITE_ATTENDANCE_FAILED_TEXT });
  });
});

describe("cancelSiteSessionAsOwner (#865)", () => {
  const input = { commandId: "6f1c2b9e-3a4d-4c5e-8f70-112233445566", reason: "WEATHER" as const, note: "" };
  const cancelledStored: HostGuestBooking = { ...STORED, status: "CANCELLED", cancelledAtUtc: "2026-10-31T10:00:00.000Z", cancelledBy: "HOST", cancellationReason: "WEATHER" };

  it("calls the session off and answers the session as it is now, with how many were cancelled", async () => {
    state.store!.listGuestBookingsForSession!.mockResolvedValueOnce([cancelledStored]);
    const result = await cancelSiteSessionAsOwner("sample-provider", QUERY, input);
    expect(state.cancellations!.cancelSessionAsHost).toHaveBeenCalledExactlyOnceWith(ACTOR, KEY, input);
    expect(result).toMatchObject({ ok: true, cancelled: 1, session: { bookings: [{ status: "cancelled" }] } });
    expect(result.message).toContain("この回を中止し、1 件の予約を取り消しました");
    expect(isSiteCancelNotDone(result.message)).toBe(false);
  });

  it("does not say it failed when the session has been called off and only reading it back failed: the result is not known", async () => {
    state.store!.listGuestBookingsForSession!.mockRejectedValueOnce(new Error("synthetic outage"));
    const result = await cancelSiteSessionAsOwner("sample-provider", QUERY, input);
    expect(result).toEqual({ ok: false, message: SITE_CANCEL_RESULT_UNKNOWN_TEXT });
    expect(result.message).not.toBe(SITE_BOOKING_LOAD_FAILED_TEXT);
    expect(state.cancellations!.cancelSessionAsHost).toHaveBeenCalledOnce();
  });

  it("does not say it failed when the store threw something that is not one of its refusals: the session may be called off and refunded", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.cancellations!.cancelSessionAsHost!.mockRejectedValueOnce(new Error("connection terminated unexpectedly"));
    expect(await cancelSiteSessionAsOwner("sample-provider", QUERY, input)).toEqual({ ok: false, message: SITE_CANCEL_RESULT_UNKNOWN_TEXT });
    expect(state.store!.listGuestBookingsForSession).not.toHaveBeenCalled();
    state.cancellations!.cancelSessionAsHost!.mockRejectedValueOnce(new StoreValidationError("reason"));
    expect((await cancelSiteSessionAsOwner("sample-provider", QUERY, input)).message).toBe(HOST_INVALID_INPUT_TEXT);
    log.mockRestore();
  });

  it("says why nothing was called off, as a caution: the session as it is now has nothing confirmed left", async () => {
    state.cancellations!.cancelSessionAsHost!.mockResolvedValueOnce({ outcome: "NOT_CANCELLABLE", repeated: false, bookingIds: [], refunds: [] });
    state.store!.listGuestBookingsForSession!.mockResolvedValueOnce([cancelledStored]);
    const result = await cancelSiteSessionAsOwner("sample-provider", QUERY, input);
    expect(result).toMatchObject({ ok: true, cancelled: 0, session: { bookings: [{ status: "cancelled" }] } });
    expect(isSiteCancelNotDone(result.message)).toBe(true);
    expect(result.message).toContain("確定している予約がありません");
  });

  it("refuses anyone but the OWNER, and an ended session", async () => {
    expect(await cancelSiteSessionAsOwner("sample-other", QUERY, input)).toEqual({ ok: false, message: SITE_BOOKING_OWNER_ONLY_TEXT });
    state.session = null;
    expect(await cancelSiteSessionAsOwner("sample-provider", QUERY, input)).toEqual({ ok: false, message: HOST_SESSION_ENDED_TEXT });
    expect(state.cancellations!.cancelSessionAsHost).not.toHaveBeenCalled();
  });
});
