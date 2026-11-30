import { describe, expect, it } from "vitest";
import { MOCK_PLATFORM_SALES, MOCK_SITE_SALES } from "./mock/site-sales";
import { directReservationSales, salesChartMonths, salesOverview, salesRowsForWindow } from "./sales-overview";

const October = { year: 2026, month: 10 };
const period = { first: { year: 2026, month: 3 }, current: October, last: October };
const rows = () => salesRowsForWindow(MOCK_SITE_SALES, MOCK_PLATFORM_SALES, false);

describe("reservation-level sales", () => {
  it("includes every sales method once and uses the same amounts in the rows, month and chart", () => {
    const october = salesOverview(rows(), period, October);
    expect(october.rows).toHaveLength(8);
    expect(new Set(october.rows.map((row) => row.key)).size).toBe(october.rows.length);
    expect(october.payments).toBe(8);
    expect(october.amounts).toEqual({ currency: "JPY", sales: 145_000, fee: 14_000, refunds: 35_000, adjustments: 0, received: 96_000 });
    expect(october.chart.at(-1)?.received).toBe(october.amounts.received);
    expect(october.rows.reduce((sum, row) => sum + row.amounts[0]!.received!, 0)).toBe(october.amounts.received);
    expect(october.rows.find(({ guest }) => guest === "Hannah Kim")).toMatchObject({ amounts: [{ received: 0 }], labels: [{ label: "返金済み" }] });
    expect(october.rows.find(({ guest }) => guest === "Lucas Martin")).toMatchObject({ amounts: [{ sales: 12_000, fee: 700, refunds: 5_000, received: 6_300 }], labels: [{ label: "返金中" }] });
    expect(october.rows.find(({ guest }) => guest === "Mateo García")?.labels).toEqual([]);
    expect(october.rows.find(({ guest }) => guest === "Nina Tan")).toMatchObject({ labels: [{ label: "NIHOサポート" }], timing: "11月15日支払期日" });
    expect(october.rows.find(({ guest }) => guest === "Sam Reed")).toMatchObject({ labels: [{ label: "完全代行" }], timing: "11月30日支払期日" });
  });

  it("keeps a refund in its own activity month, even if paid in the previous month", () => {
    const refund = MOCK_SITE_SALES.find((entry) => entry.kind === "REFUND")!;
    const payment = MOCK_SITE_SALES.find((entry) => entry.kind === "PAYMENT" && entry.publicBookingId === refund.publicBookingId)!;
    const movements = salesRowsForWindow([{ ...refund, occurredAtUtc: "2026-11-01T00:00:00.000Z" }, payment], [], false);
    expect(movements.map((row) => [row.date.slice(0, 7), row.amounts[0]?.received])).toEqual([["2026-11", -27_000], ["2026-10", 27_000]]);
  });

  it("keeps unknown yen totals unknown, leaves USD amounts separate and counts free bookings", () => {
    const august = salesOverview(rows(), period, { year: 2026, month: 8 });
    expect(august.amounts).toMatchObject({ sales: 18_000, fee: null, received: null });
    expect(august.rows.find((row) => row.amounts[0]?.currency === "USD")?.amounts[0]?.received).toBeNull();
    const september = salesOverview(rows(), period, { year: 2026, month: 9 });
    expect(september.free).toBe(1);
    expect(september.amounts.received).toBe(32_400);
    const yen = MOCK_SITE_SALES.find((entry) => entry.kind === "PAYMENT" && entry.currency === "JPY")!;
    const usd = MOCK_SITE_SALES.find((entry) => entry.currency === "USD")!;
    expect(directReservationSales([yen, { ...usd, publicBookingId: yen.publicBookingId }])).toMatchObject([{
      amounts: [{ currency: "JPY", received: yen.providerAmount }, { currency: "USD", received: null }],
    }]);
  });

  it("keeps six stable bars, with access to older months and back", () => {
    const october = salesOverview(rows(), period, October);
    expect(october.chart.map(({ month }) => month.month)).toEqual([5, 6, 7, 8, 9, 10]);
    expect(october.earlier).toEqual({ year: 2026, month: 4 });
    expect(october.later).toBeNull();
    const april = salesOverview(rows(), period, october.earlier!);
    expect(april.chart.map(({ month }) => month.month)).toEqual([11, 12, 1, 2, 3, 4]);
    expect(salesChartMonths(april.later!, October)).toEqual(october.chart.map(({ month }) => month));
  });
});
