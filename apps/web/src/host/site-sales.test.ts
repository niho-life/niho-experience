import type { HostSaleEntry } from "@niho-experience/experience-store";
import { describe, expect, it } from "vitest";
import { MOCK_SITE_SALES } from "./mock/site-sales";
import {
  entryAmount,
  japanMonthOf,
  japanMonthWindow,
  requestedSiteSalesMonth,
  SITE_SALES_HOME_SCOPE_TEXT,
  siteHomeMonth,
  siteSalesPeriod,
  siteSalesSummary,
} from "./site-sales";

/** 売上 for bookings made on this site (#91): the ledger's entries as the screen and ホーム's card show them. */
const SEPTEMBER = { year: 2026, month: 9 };
const OCTOBER = { year: 2026, month: 10 };
const PERIOD = { first: SEPTEMBER, last: OCTOBER, current: OCTOBER };
const inMonth = (month: { year: number; month: number }) => {
  const { from, to } = japanMonthWindow(month);
  return MOCK_SITE_SALES.filter((entry) => entry.occurredAtUtc >= from && entry.occurredAtUtc < to);
};

function entry(fields: Partial<HostSaleEntry> = {}): HostSaleEntry {
  return {
    key: "payment:00000000-0000-4000-8000-000000000001", kind: "PAYMENT", amount: 7500, currency: "JPY", occurredAtUtc: "2026-11-02T01:00:00.000Z",
    publicBookingId: "00000000-0000-4000-8000-000000000001", productTitle: "Synthetic walk", bookingStatus: "CONFIRMED", localDate: "2026-11-05",
    localStartTime: "10:00", adultCount: 2, childCount: 1, guestName: "Sample Guest", platformFeeAmount: 750, providerAmount: 6750, feeEstimated: false, refund: null,
    ...fields,
  };
}

describe("months in Japan", () => {
  it("reads a month in Japan as UTC instants, across a year too", () => {
    expect(japanMonthWindow({ year: 2026, month: 11 })).toEqual({ from: "2026-10-31T15:00:00.000Z", to: "2026-11-30T15:00:00.000Z" });
    expect(japanMonthWindow({ year: 2026, month: 12 })).toEqual({ from: "2026-11-30T15:00:00.000Z", to: "2026-12-31T15:00:00.000Z" });
    expect(japanMonthOf("2026-10-31T14:59:59.999Z")).toEqual(OCTOBER);
    expect(japanMonthOf("2026-10-31T15:00:00.000Z")).toEqual({ year: 2026, month: 11 });
  });

  it("moves from the first entry's month to this month, and opens on this month for any other", () => {
    expect(siteSalesPeriod(null, "2026-10-21")).toEqual({ first: OCTOBER, last: OCTOBER, current: OCTOBER });
    expect(siteSalesPeriod("2026-09-20T03:00:00.000Z", "2026-10-21")).toEqual(PERIOD);
    // The last evening of September in Japan is September.
    expect(siteSalesPeriod("2026-09-30T14:59:59.000Z", "2026-10-01").first).toEqual(SEPTEMBER);
    expect(siteSalesPeriod("2026-11-03T00:00:00.000Z", "2026-10-21").first).toEqual(OCTOBER);
    expect(requestedSiteSalesMonth("2026-09", "2026-10-21")).toEqual(SEPTEMBER);
    expect(requestedSiteSalesMonth(["2025-12"], "2026-10-21")).toEqual({ year: 2025, month: 12 });
    expect(requestedSiteSalesMonth("2026-11", "2026-10-21")).toEqual(OCTOBER);
    expect(requestedSiteSalesMonth("2026-1", "2026-10-21")).toEqual(OCTOBER);
    expect(requestedSiteSalesMonth(undefined, "2026-10-21")).toEqual(OCTOBER);
  });
});

describe("the direct ledger", () => {
  it("sums currency and preserves the net fee when a refund is reversed", () => {
    const refund = { kind: "FULL", status: "FAILED" } as const;
    const entries = [
      entry({ kind: "REFUND_REVERSAL", refund }),
      entry({ kind: "REFUND", amount: -7500, platformFeeAmount: -750, providerAmount: -6750, refund }),
      entry(),
      entry({ currency: "USD", amount: 5000, platformFeeAmount: null, providerAmount: null }),
    ];
    expect(siteSalesSummary(entries)).toMatchObject({
      salesYen: 7500, feeYen: 750, refundsYen: 7500, adjustmentsYen: 7500, receivedYen: 6750, payments: 1, otherCurrencies: 1,
    });
    expect(siteSalesSummary([...entries, entry({ platformFeeAmount: null, providerAmount: null })])).toMatchObject({
      feeYen: null, receivedYen: null,
    });
  });

  it("writes amounts in their currency", () => {
    expect(entryAmount(-7500, "JPY")).toBe("−¥7,500");
    expect(entryAmount(-1234, "USD")).toMatch(/^−.*12\.34$/);
    expect(entryAmount(5, "ZZZ")).toMatch(/5/);
  });
});

describe("ホーム's month", () => {
  it("is this month's 売上, 返金, 受取額 and payments, said to be this site's", () => {
    expect(siteHomeMonth(inMonth(OCTOBER), OCTOBER)).toEqual({
      label: "10月",
      figures: [{ label: "売上", value: "¥105,000" }, { label: "返金", value: "−¥35,000" }, { label: "受取額", value: "¥63,000" }, { label: "支払い", value: "5件" }],
      note: SITE_SALES_HOME_SCOPE_TEXT,
      hasBookings: true,
    });
    expect(siteHomeMonth([], { year: 2026, month: 11 })).toEqual({
      label: "11月", figures: [], note: SITE_SALES_HOME_SCOPE_TEXT, hasBookings: false,
    });
  });

  it("shows free bookings by count and a refund only in the month where it happened", () => {
    const free = entry({ kind: "FREE_BOOKING", amount: 0, currency: "JPY", platformFeeAmount: 0, providerAmount: 0 });
    expect(siteHomeMonth([free], { year: 2026, month: 11 })).toMatchObject({
      hasBookings: true,
      figures: [{ label: "無料予約", value: "1件" }],
    });
    const refund = entry({ kind: "REFUND", amount: -2500, occurredAtUtc: "2026-11-02T01:00:00.000Z", platformFeeAmount: -250, providerAmount: -2250 });
    expect(siteHomeMonth([refund], { year: 2026, month: 11 })).toMatchObject({
      hasBookings: false,
      figures: [{ label: "返金", value: "−¥2,500" }],
    });
    // The ledger query passes only the selected month's entries to siteHomeMonth.
    expect(siteHomeMonth([], { year: 2026, month: 10 }).figures).toEqual([]);
  });
});
