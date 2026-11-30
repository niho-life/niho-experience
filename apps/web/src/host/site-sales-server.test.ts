import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoreAccessDeniedError, StoreError, type HostSaleEntry } from "@niho-experience/experience-store";

/** 売上 and ホーム's month of bookings made on this site, against a stubbed experience store (#91). */
const state = vi.hoisted(() => ({
  mock: false,
  store: null as null | { listGuestSalesForHost: ReturnType<typeof vi.fn>; listSalesForHost: ReturnType<typeof vi.fn> },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/experience/store-server", () => ({ hostSalesRepository: () => state.store }));
vi.mock("@/lib/host/server", () => ({ isHostMock: () => state.mock }));
vi.mock("./site-bookings-server", () => ({ ownerActor: (provider: { id: string; actorId: string }) => ({ providerId: provider.id, actorId: provider.actorId, calendarRoleCeiling: "OWNER" }) }));

import { loadSiteHomeMonth, loadSiteSales } from "./site-sales-server";
import { SITE_SALES_HOME_SCOPE_TEXT } from "./site-sales";

const OWNER = { id: "sample-provider", actorId: "sample-niho-user", memberRole: "OWNER" } as const;
const SESSION = { mockScenario: undefined };
const ACTOR = { providerId: "sample-provider", actorId: "sample-niho-user", calendarRoleCeiling: "OWNER" };
const PAYMENT: HostSaleEntry = {
  key: "payment:00000000-0000-4000-8000-000000000001", kind: "PAYMENT", amount: 7500, currency: "JPY", occurredAtUtc: "2026-11-02T01:00:00.000Z",
  publicBookingId: "00000000-0000-4000-8000-000000000001", productTitle: "Synthetic walk", bookingStatus: "CONFIRMED", localDate: "2026-11-05",
  localStartTime: "10:00", adultCount: 2, childCount: 1, guestName: "Sample Guest", platformFeeAmount: 750, providerAmount: 6750, feeEstimated: false, refund: null,
};
const NOVEMBER = { from: "2026-10-31T15:00:00.000Z", to: "2026-11-30T15:00:00.000Z" };
const SIX_MONTHS = { from: "2026-05-31T15:00:00.000Z", to: NOVEMBER.to };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-11-20T03:00:00.000Z"), toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  state.mock = false;
  const read = { entries: [PAYMENT], firstEntryAtUtc: "2026-09-20T03:00:00.000Z" };
  state.store = {
    listGuestSalesForHost: vi.fn(async () => read),
    listSalesForHost: vi.fn(async () => ({ ...read, platform: { firstDate: null, entries: [] } })),
  };
});

describe("売上 from the experience DB", () => {
  it("reads six months as the OWNER and picks the requested month's rows", async () => {
    const load = await loadSiteSales(OWNER, SESSION, "2026-10");
    expect(state.store!.listSalesForHost).toHaveBeenCalledExactlyOnceWith(ACTOR, SIX_MONTHS, []);
    expect(load).toMatchObject({ status: "live", page: { label: "2026年10月", earlier: null, later: null, rows: [] } });
    expect(load.status === "live" && load.page.chart).toHaveLength(6);
    expect(load.status === "live" && load.page.chart.at(-1)?.received).toBe(6750);
  });

  it("opens this month for a month outside the ranges and keeps every visible bar selectable", async () => {
    for (const value of [undefined, "2027-01", "2026-05"]) {
      expect(await loadSiteSales(OWNER, SESSION, value)).toMatchObject({ status: "live", page: { label: "2026年11月" } });
      expect(state.store!.listSalesForHost).toHaveBeenLastCalledWith(ACTOR, SIX_MONTHS, []);
    }
    expect(await loadSiteSales(OWNER, SESSION, "2026-06")).toMatchObject({ status: "live", page: { label: "2026年6月", rows: [] } });
  });

  it("keeps today's screen without the store or its current OWNER check", async () => {
    expect(await loadSiteSales({ id: "sample-provider", actorId: "sample-niho-user", memberRole: "EDITOR" }, SESSION, undefined)).toEqual({ status: "closed" });
    state.store!.listSalesForHost.mockRejectedValueOnce(new StoreAccessDeniedError());
    expect(await loadSiteSales(OWNER, SESSION, undefined)).toEqual({ status: "closed" });
    state.store = null;
    expect(await loadSiteSales(OWNER, SESSION, undefined)).toEqual({ status: "closed" });
  });

  it("says it could not read, logging no more than the error's name", async () => {
    state.store!.listSalesForHost.mockRejectedValueOnce(new StoreError("The sales window has more ledger entries than one read takes."));
    expect(await loadSiteSales(OWNER, SESSION, undefined)).toEqual({ status: "error", month: { year: 2026, month: 11 } });
    expect(console.error).toHaveBeenCalledWith("Experience host sales read failed", { error: "StoreError" });
  });

  it("is ホーム's card for this month", async () => {
    expect(await loadSiteHomeMonth(OWNER, SESSION)).toEqual({
      status: "live",
      month: { label: "11月", figures: [{ label: "売上", value: "¥7,500" }, { label: "受取額", value: "¥6,750" }, { label: "支払い", value: "1件" }], note: SITE_SALES_HOME_SCOPE_TEXT, hasBookings: true },
    });
    expect(state.store!.listGuestSalesForHost).toHaveBeenCalledWith(ACTOR, NOVEMBER);
    state.store!.listGuestSalesForHost.mockRejectedValueOnce(new Error("down"));
    expect(await loadSiteHomeMonth(OWNER, SESSION)).toEqual({ status: "error" });
    expect(await loadSiteHomeMonth({ id: "sample-provider", actorId: "sample-niho-user", memberRole: "COHOST" }, SESSION)).toEqual({ status: "closed" });
  });
});

describe("the preview", () => {
  it("shows the synthetic ledger only to the `?mock=site-sales` sign-in, never reading the store", async () => {
    state.mock = true;
    expect(await loadSiteSales(OWNER, SESSION, undefined)).toEqual({ status: "closed" });
    const load = await loadSiteSales(OWNER, { ...SESSION, mockScenario: "site-sales" }, undefined);
    expect(load).toMatchObject({ status: "live", page: { label: "2026年10月", earlier: { year: 2026, month: 4 }, later: null } });
    expect(load.status === "live" && load.page.rows).toHaveLength(8);
    const september = await loadSiteSales(OWNER, { ...SESSION, mockScenario: "site-sales" }, "2026-09");
    expect(september.status === "live" && september.page.rows.map((row) => row.date)).toEqual(["2026-09-30", "2026-09-20", "2026-09-19"]);
    expect(await loadSiteHomeMonth(OWNER, { ...SESSION, mockScenario: "site-sales" })).toMatchObject({ status: "live", month: { label: "10月" } });
    expect(state.store!.listGuestSalesForHost).not.toHaveBeenCalled();
  });
});
