import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoreAccessDeniedError, StoreConflictError, StoreNotFoundError, StoreValidationError, type HostActor, type HostGuestBooking } from "@niho-experience/experience-store";
import type { HostProvider } from "@/lib/host/providers";

/** 予約's bookings made on this site against a stubbed experience store and NIHO provider list (#285 slice 8). */
const state = vi.hoisted(() => ({
  store: null as null | Record<string, ReturnType<typeof vi.fn>>,
  translateStore: null as null | Record<string, ReturnType<typeof vi.fn>>,
  cancellations: null as null | Record<string, ReturnType<typeof vi.fn>>,
  submit: null as null | ReturnType<typeof vi.fn<(...args: unknown[]) => Promise<unknown>>>,
  session: null as null | { nihoUserId: string; accessTokenExpiresAt: number },
  providers: { status: "ok", providers: [] } as { status: string; providers?: Pick<HostProvider, "id" | "memberRole">[] },
  mock: false,
  config: { apiMode: "http", hostConsoleEnabled: true, guestBookingEnabled: true, guestMailEnabled: true, experienceTranslateApiEnabled: false },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: state.config }));
vi.mock("@/lib/experience/store-server", () => ({ guestBookingRepository: () => state.store, translateSiteBookingRepository: () => state.translateStore, bookingCancellations: () => state.cancellations }));
vi.mock("@niho-experience/experience-payments", () => ({ submitBookingRefund: (...args: unknown[]) => state.submit!(...args) }));
vi.mock("@/lib/host/server", () => ({ readHostSession: async () => state.session, loadHostProviders: async () => state.providers, isHostMock: () => state.mock }));
vi.mock("@/lib/host/session", () => ({ accessTokenUsable: (session: { accessTokenExpiresAt: number }, now: number) => session.accessTokenExpiresAt > now }));

import { HOST_INVALID_INPUT_TEXT, HOST_SESSION_ENDED_TEXT } from "./errors";
import { isSiteCancelNotDone, SITE_BOOKING_LOAD_FAILED_TEXT, SITE_CANCEL_RESULT_UNKNOWN_TEXT, siteBooking, siteBookingNotCancelledText } from "./site-bookings";
import { cancelSiteBookingAsOwner, loadMoreSiteBookings, loadSiteBookings, SITE_BOOKING_OWNER_ONLY_TEXT } from "./site-bookings-server";

const OWNER = { id: "sample-provider", actorId: "sample-niho-user", memberRole: "OWNER" } as HostProvider;
const ACTOR: HostActor = { providerId: "sample-provider", actorId: "sample-niho-user", calendarRoleCeiling: "OWNER" };
const BOOKING_ID = "00000000-0000-4000-8000-000000000285";
const OTHER_ID = "00000000-0000-4000-8000-000000000286";

const STORED: HostGuestBooking = {
  publicBookingId: BOOKING_ID, productId: "tea", productTitle: "Synthetic tea ceremony", offerId: "sample-am", status: "CONFIRMED",
  localDate: "2026-11-05", localStartTime: "10:00", timeZone: "Asia/Tokyo", startUtc: "2026-11-05T01:00:00.000Z", endUtc: "2026-11-05T02:30:00.000Z",
  adultCount: 1, childCount: 0, language: "EN", salesChannel: "SITE", guest: { name: "Sample Guest", phone: "+81 90 0000 0000", note: null, answers: [] },
  currency: "JPY", adultUnitAmount: 4000, childUnitAmount: null, totalAmount: 4000, platformFee: { supportEnabled: false, basisPoints: 1000, amount: 400 },
  saleConditions: { minimumChargeableParticipants: 1, minimumAttendance: null, cancellationWindowMinutesBeforeStart: null, cancellationRefundBasisPoints: 0 },
  providerAmount: 3600, cancellationPolicy: "NONE", bookedAtUtc: "2026-10-31T03:04:00.000Z", paidAtUtc: "2026-10-31T03:06:00.000Z", cancelledAtUtc: null, cancelledBy: null, cancellationReason: null, cancellationNote: null, refundedAmount: 0, refundPendingAmount: 0, refundFailed: false, cancellationRequested: false,
};
const REFUND = {
  refundId: "7f1c2b9e-3a4d-4c5e-8f70-112233445566", publicBookingId: BOOKING_ID, connectedAccountId: "acct_SampleA0001", stripePaymentRef: "pi_SampleA0001",
  kind: "FULL", amount: 4000, currency: "JPY", refundApplicationFee: true,
};
const OTHER: HostGuestBooking = { ...STORED, publicBookingId: OTHER_ID, localDate: "2026-12-05", startUtc: "2026-12-05T01:00:00.000Z", endUtc: "2026-12-05T02:30:00.000Z" };

beforeEach(() => {
  vi.useRealTimers();
  state.mock = false;
  state.store = {
    listGuestBookingsForHost: vi.fn(async () => ({ bookings: [STORED], nextCursor: null })),
    getGuestBookingForHost: vi.fn(async () => OTHER),
  };
  state.translateStore = null;
  Object.assign(state.config, { apiMode: "http", hostConsoleEnabled: true, guestBookingEnabled: true, guestMailEnabled: true, experienceTranslateApiEnabled: false });
  state.cancellations = {
    cancelAsHost: vi.fn(async () => ({ outcome: "CANCELLED", repeated: false, bookingIds: [BOOKING_ID], refunds: [REFUND] })),
    recordRefundSubmission: vi.fn(async () => "SUCCEEDED"),
  };
  state.submit = vi.fn(async () => ({ kind: "accepted", stripeRefundRef: "re_test_Sample1", status: "succeeded", failureCode: null }));
  vi.stubEnv("EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY", "sk_test_synthetic_platform_key_only");
  state.session = { nihoUserId: "sample-niho-user", accessTokenExpiresAt: Date.now() + 60_000 };
  state.providers = { status: "ok", providers: [OWNER, { id: "sample-other", memberRole: "EDITOR" }] };
});

describe("loadSiteBookings", () => {
  it("lists the OWNER's bookings from the start of today in Japan, with the experiences they name and no address or phone", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-10-31T16:00:00.000Z"), toFake: ["Date"] });
    const load = await loadSiteBookings(OWNER, null);
    expect(load).toMatchObject({ status: "live", requestedMissing: false, nextCursor: null, today: "2026-11-01", experiences: [{ id: "tea", title: "Synthetic tea ceremony" }] });
    expect(load.status === "live" && load.bookings.map((booking) => [booking.id, booking.guest, booking.phone, booking.site?.payoutYen])).toEqual([[BOOKING_ID, "Sample Guest", null, 3600]]);
    expect(state.store?.listGuestBookingsForHost).toHaveBeenCalledWith(ACTOR, { from: "2026-10-31T15:00:00.000Z", limit: 100 });
    expect(state.store?.getGuestBookingForHost).not.toHaveBeenCalled();
    expect(JSON.stringify(load)).not.toMatch(/@|\+81/);
  });

  it("adds the booking `?booking=` names when the first page does not hold it, and marks one that is not the provider's", async () => {
    const opened = await loadSiteBookings(OWNER, OTHER_ID);
    expect(opened.status === "live" && opened.bookings.map((booking) => booking.id)).toEqual([BOOKING_ID, OTHER_ID]);
    expect(state.store?.getGuestBookingForHost).toHaveBeenCalledWith(ACTOR, OTHER_ID);
    // Already on the list: not read again.
    await loadSiteBookings(OWNER, BOOKING_ID);
    expect(state.store?.getGuestBookingForHost).toHaveBeenCalledTimes(1);
    for (const error of [new StoreNotFoundError("guest booking"), new StoreValidationError("publicBookingId must be a UUID.")]) {
      state.store!.getGuestBookingForHost!.mockRejectedValueOnce(error);
      expect(await loadSiteBookings(OWNER, "not-a-booking")).toMatchObject({ status: "live", requestedMissing: true, bookings: [expect.objectContaining({ id: BOOKING_ID })] });
    }
  });

  it("sales OFFでも通訳flagがONなら既存予約をread-onlyで表示し、guest actionsとpaginationを閉じる", async () => {
    state.store = null;
    state.translateStore = {
      listGuestBookingsForHost: vi.fn(async () => ({ bookings: [STORED], nextCursor: "hidden-next-page" })),
      getGuestBookingForHost: vi.fn(async () => OTHER),
    };
    Object.assign(state.config, { guestBookingEnabled: false, guestMailEnabled: false, experienceTranslateApiEnabled: true });

    const load = await loadSiteBookings(OWNER, BOOKING_ID);

    expect(load).toMatchObject({ status: "live", readOnly: true, canCancel: false, messages: false, nextCursor: null, bookings: [expect.objectContaining({ id: BOOKING_ID })] });
    expect(state.translateStore.listGuestBookingsForHost).toHaveBeenCalledWith(ACTOR, { from: expect.any(String), limit: 100 });
    expect(state.translateStore.getGuestBookingForHost).not.toHaveBeenCalled();
  });

  it("lets a COHOST read/reply without financial details, keeps EDITOR closed, and honors fresh DB revocation", async () => {
    expect(await loadSiteBookings({ ...OWNER, memberRole: "EDITOR" }, null)).toEqual({ status: "closed" });
    const cohost = await loadSiteBookings({ ...OWNER, memberRole: "COHOST" }, null);
    expect(cohost).toMatchObject({ status: "live", messages: true, canCancel: false, bookings: [{ guest: "Sample Guest", phone: null, site: { cancellationPolicy: "NONE" } }] });
    expect(cohost.status === "live" ? cohost.bookings[0]?.site : null).not.toHaveProperty("fee");
    expect(cohost.status === "live" ? cohost.bookings[0]?.site : null).not.toHaveProperty("payoutYen");
    expect(cohost.status === "live" ? cohost.bookings[0]?.site : null).not.toHaveProperty("cancellation");
    expect(JSON.stringify(cohost)).not.toMatch(/payoutYen|supportEnabled|refundPendingYen/);
    state.store!.listGuestBookingsForHost!.mockRejectedValueOnce(new StoreAccessDeniedError());
    expect(await loadSiteBookings(OWNER, null)).toEqual({ status: "closed" });
    state.store = null;
    expect(await loadSiteBookings(OWNER, null)).toEqual({ status: "closed" });
  });

  it("uses the same Experience preview for ordinary sign-in and the explicit scenario, scoped to its provider", async () => {
    state.mock = true;
    const kitchen = { ...OWNER, id: "sample-provider-kitchen" };
    const preview = await loadSiteBookings(kitchen, null);
    expect(preview).toMatchObject({ status: "live", preview: true, messages: true, nextCursor: null, today: "2026-10-21", requestedMissing: false });
    expect(preview.status === "live" && preview.bookings.map((booking) => booking.status)).toEqual(["confirmed", "cancelled", "confirmed", "cancelled", "payment_review", "cancelled", "confirmed"]);
    expect(preview.status === "live" && preview.bookings.every((booking) => booking.site?.fee && booking.phone === null)).toBe(true);
    expect(await loadSiteBookings(kitchen, "00000000-0000-4000-8000-0000000000ff")).toMatchObject({ status: "live", requestedMissing: true });
    expect(await loadSiteBookings({ ...OWNER, id: "sample-provider-studio" }, null)).toMatchObject({ status: "live", bookings: [] });
    expect(await loadSiteBookings({ ...OWNER, memberRole: "EDITOR" }, null)).toEqual({ status: "closed" });
    expect(state.store?.listGuestBookingsForHost).not.toHaveBeenCalled();
  });

  it("says the bookings could not be read when the DB fails, and hands on the cursor of the rest", async () => {
    state.store!.listGuestBookingsForHost!.mockRejectedValueOnce(new Error("synthetic outage"));
    expect(await loadSiteBookings(OWNER, null)).toEqual({ status: "error" });
    state.store!.getGuestBookingForHost!.mockRejectedValueOnce(new Error("synthetic outage"));
    expect(await loadSiteBookings(OWNER, OTHER_ID)).toEqual({ status: "error" });
    state.store!.listGuestBookingsForHost!.mockResolvedValueOnce({ bookings: [STORED], nextCursor: "sample-cursor" });
    expect(await loadSiteBookings(OWNER, null)).toMatchObject({ status: "live", nextCursor: "sample-cursor" });
  });
});

describe("loadMoreSiteBookings", () => {
  it("reads the next page from the cursor as the OWNER", async () => {
    state.store!.listGuestBookingsForHost!.mockResolvedValueOnce({ bookings: [OTHER], nextCursor: null });
    const page = await loadMoreSiteBookings("sample-provider", "sample-cursor");
    expect(page).toMatchObject({ ok: true, nextCursor: null, experiences: [{ id: "tea" }] });
    expect(page.ok && page.bookings.map((booking) => booking.id)).toEqual([OTHER_ID]);
    expect(state.store?.listGuestBookingsForHost).toHaveBeenCalledWith(ACTOR, { cursor: "sample-cursor", limit: 100 });
  });

  it("refuses without a usable session, for anyone but the OWNER, and says why a read failed", async () => {
    state.session = null;
    expect(await loadMoreSiteBookings("sample-provider", "c")).toEqual({ ok: false, message: HOST_SESSION_ENDED_TEXT });
    state.cancellations = {
    cancelAsHost: vi.fn(async () => ({ outcome: "CANCELLED", repeated: false, bookingIds: [BOOKING_ID], refunds: [REFUND] })),
    recordRefundSubmission: vi.fn(async () => "SUCCEEDED"),
  };
  state.submit = vi.fn(async () => ({ kind: "accepted", stripeRefundRef: "re_test_Sample1", status: "succeeded", failureCode: null }));
  vi.stubEnv("EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY", "sk_test_synthetic_platform_key_only");
  state.session = { nihoUserId: "sample-niho-user", accessTokenExpiresAt: Date.now() + 60_000 };
    expect(await loadMoreSiteBookings("sample-other", "c")).toEqual({ ok: false, message: SITE_BOOKING_OWNER_ONLY_TEXT });
    state.providers = { status: "error" };
    expect(await loadMoreSiteBookings("sample-provider", "c")).toEqual({ ok: false, message: SITE_BOOKING_LOAD_FAILED_TEXT });
    state.providers = { status: "ok", providers: [OWNER] };
    const failures: [Error, string][] = [
      [new StoreAccessDeniedError(), SITE_BOOKING_OWNER_ONLY_TEXT],
      [new StoreValidationError("cursor is invalid."), HOST_INVALID_INPUT_TEXT],
      [new Error("synthetic outage"), SITE_BOOKING_LOAD_FAILED_TEXT],
    ];
    for (const [error, message] of failures) {
      state.store!.listGuestBookingsForHost!.mockRejectedValueOnce(error);
      expect(await loadMoreSiteBookings("sample-provider", "c")).toEqual({ ok: false, message });
    }
    state.store = null;
    expect(await loadMoreSiteBookings("sample-provider", "c")).toEqual({ ok: false, message: SITE_BOOKING_LOAD_FAILED_TEXT });
  });
});

describe("cancelSiteBookingAsOwner (#285 slice 7)", () => {
  const input = { commandId: "6f1c2b9e-3a4d-4c5e-8f70-112233445566", reason: "WEATHER" as const, note: "Typhoon" };

  it("cancels as the OWNER, sends the full refund to Stripe and answers the booking as it is now", async () => {
    state.store!.getGuestBookingForHost!.mockResolvedValueOnce({ ...STORED, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z", cancelledBy: "HOST", cancellationReason: "WEATHER", refundedAmount: 4000 });
    const result = await cancelSiteBookingAsOwner("sample-provider", BOOKING_ID, input);
    expect(state.cancellations!.cancelAsHost).toHaveBeenCalledExactlyOnceWith(ACTOR, BOOKING_ID, input);
    expect(state.submit).toHaveBeenCalledExactlyOnceWith({ refund: REFUND, platformStripeKey: "sk_test_synthetic_platform_key_only" });
    expect(state.cancellations!.recordRefundSubmission).toHaveBeenCalledWith(REFUND.refundId, expect.objectContaining({ kind: "accepted" }));
    expect(result).toMatchObject({ ok: true, booking: { id: BOOKING_ID, status: "cancelled", refundedYen: 4000 } });
    expect(result.message).toContain("全額返金します");
  });

  it("says so, with the reason from the booking as it is now, when it can no longer be cancelled, and refuses anyone but the OWNER", async () => {
    state.cancellations!.cancelAsHost!.mockResolvedValueOnce({ outcome: "NOT_CANCELLABLE", repeated: false, bookingIds: [], refunds: [] });
    const refused = await cancelSiteBookingAsOwner("sample-provider", BOOKING_ID, input);
    // The booking is read back (the screen replaces it), and the message is a caution's, not a success's.
    expect(refused).toMatchObject({ ok: true, booking: { id: OTHER_ID }, message: siteBookingNotCancelledText(siteBooking(OTHER)) });
    expect(isSiteCancelNotDone(refused.message)).toBe(true);
    // Already cancelled (by the guest, meanwhile): that is the reason given.
    state.cancellations!.cancelAsHost!.mockResolvedValueOnce({ outcome: "NOT_CANCELLABLE", repeated: false, bookingIds: [], refunds: [] });
    state.store!.getGuestBookingForHost!.mockResolvedValueOnce({ ...OTHER, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z", cancelledBy: "GUEST" });
    expect((await cancelSiteBookingAsOwner("sample-provider", BOOKING_ID, input)).message).toContain("すでに取り消されています");
    expect(state.submit).not.toHaveBeenCalled();
    expect(await cancelSiteBookingAsOwner("sample-other", BOOKING_ID, input)).toEqual({ ok: false, message: SITE_BOOKING_OWNER_ONLY_TEXT });
    state.cancellations!.cancelAsHost!.mockRejectedValueOnce(new StoreAccessDeniedError());
    expect(await cancelSiteBookingAsOwner("sample-provider", BOOKING_ID, input)).toEqual({ ok: false, message: SITE_BOOKING_OWNER_ONLY_TEXT });
    state.cancellations!.cancelAsHost!.mockRejectedValueOnce(new StoreValidationError("reason"));
    expect(await cancelSiteBookingAsOwner("sample-provider", BOOKING_ID, input)).toEqual({ ok: false, message: HOST_INVALID_INPUT_TEXT });
    state.cancellations!.cancelAsHost!.mockRejectedValueOnce(new StoreConflictError("command"));
    expect((await cancelSiteBookingAsOwner("sample-provider", BOOKING_ID, input)).ok).toBe(false);
    state.session = null;
    expect(await cancelSiteBookingAsOwner("sample-provider", BOOKING_ID, input)).toEqual({ ok: false, message: HOST_SESSION_ENDED_TEXT });
    expect(state.cancellations!.cancelAsHost).toHaveBeenCalledTimes(5);
  });

  it("does not say it failed when the store threw something that is not one of its refusals: it may have been cancelled and refunded", async () => {
    // A connection that broke around the commit: neither "取り消せませんでした" nor the entry again.
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.cancellations!.cancelAsHost!.mockRejectedValueOnce(new Error("connection terminated unexpectedly"));
    expect(await cancelSiteBookingAsOwner("sample-provider", BOOKING_ID, input)).toEqual({ ok: false, message: SITE_CANCEL_RESULT_UNKNOWN_TEXT });
    expect(state.submit).not.toHaveBeenCalled();
    expect(state.store!.getGuestBookingForHost).not.toHaveBeenCalled();
    // The store's refusals, which come before anything is done, keep their own words (and the cancellation is not unknown).
    for (const error of [new StoreAccessDeniedError(), new StoreValidationError("reason"), new StoreNotFoundError("booking"), new StoreConflictError("command")]) {
      state.cancellations!.cancelAsHost!.mockRejectedValueOnce(error);
      const refused = await cancelSiteBookingAsOwner("sample-provider", BOOKING_ID, input);
      expect(refused.ok).toBe(false);
      expect(refused.message).not.toBe(SITE_CANCEL_RESULT_UNKNOWN_TEXT);
    }
    log.mockRestore();
  });

  it("keeps a cancellation that has run when sending its refund goes wrong: the refund stays requested and the host is not told it failed", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.store!.getGuestBookingForHost!.mockResolvedValueOnce({ ...STORED, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z", cancelledBy: "HOST", cancellationReason: "WEATHER", refundPendingAmount: 4000 });
    // Stripe cannot be reached, and Stripe's answer cannot be recorded: each is kept inside the refund step.
    state.submit!.mockRejectedValueOnce(new Error("stripe down"));
    expect(await cancelSiteBookingAsOwner("sample-provider", BOOKING_ID, input)).toMatchObject({ ok: true, booking: { status: "cancelled" } });
    state.submit!.mockResolvedValueOnce({ kind: "accepted", stripeRefundRef: "re_test_Sample1", status: "pending", failureCode: null });
    state.cancellations!.recordRefundSubmission!.mockRejectedValueOnce(new Error("store down"));
    state.store!.getGuestBookingForHost!.mockResolvedValueOnce({ ...STORED, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z", cancelledBy: "HOST", cancellationReason: "WEATHER", refundPendingAmount: 4000 });
    expect(await cancelSiteBookingAsOwner("sample-provider", BOOKING_ID, input)).toMatchObject({ ok: true, booking: { status: "cancelled" } });
    log.mockRestore();
  });

  it("answers the result is not known when anything still comes out of the refund step after the cancellation ran", async () => {
    // The refund step's own log is the only thing left that can throw: make it.
    const log = vi.spyOn(console, "error").mockImplementationOnce(() => { throw new Error("log sink down"); }).mockImplementation(() => undefined);
    state.submit!.mockRejectedValueOnce(new Error("stripe down"));
    const result = await cancelSiteBookingAsOwner("sample-provider", BOOKING_ID, input);
    expect(result).toEqual({ ok: false, message: SITE_CANCEL_RESULT_UNKNOWN_TEXT });
    expect(state.cancellations!.cancelAsHost).toHaveBeenCalledOnce();
    // Nothing read the booking after a refund step that came out wrong: the host reads the state.
    expect(state.store!.getGuestBookingForHost).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("does not say it failed when the cancellation has run and only the booking could not be read back: the result is not known", async () => {
    state.store!.getGuestBookingForHost!.mockRejectedValueOnce(new Error("synthetic outage"));
    const result = await cancelSiteBookingAsOwner("sample-provider", BOOKING_ID, input);
    // The command ran once and its refund went to Stripe: the host is not told "予約を読み込めませんでした" and invited to try again.
    expect(result).toEqual({ ok: false, message: SITE_CANCEL_RESULT_UNKNOWN_TEXT });
    expect(result.message).toContain("返金されている場合があります");
    expect(state.cancellations!.cancelAsHost).toHaveBeenCalledExactlyOnceWith(ACTOR, BOOKING_ID, input);
    expect(state.submit).toHaveBeenCalledOnce();
  });
});
