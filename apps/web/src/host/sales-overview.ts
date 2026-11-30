import type { HostPlatformSale, HostSaleEntry } from "@niho-experience/experience-store";
import { todayInJapan } from "./format";
import { addMonths, monthKey, monthLabelJa, rowDate, salesMonthOf, salesRows, type SalesMonth, type SalesPeriod } from "./sales";
import { entryAmount, SITE_SALES_FEE_ESTIMATE_NOTE, SITE_SALES_FEE_UNKNOWN_NOTE } from "./site-sales";
import type { SitePayoutsPanel } from "./site-sales-payouts";
import type { StatusLabel } from "./status";
import type { HostSale } from "./types";

export interface SaleAmounts {
  currency: string;
  sales: number;
  fee: number | null;
  refunds: number;
  adjustments: number;
  received: number | null;
}

export interface ReservationSale {
  key: string;
  date: string;
  localDate: string | null;
  title: string;
  guest: string | null;
  guests: number | null;
  labels: StatusLabel[];
  amounts: SaleAmounts[];
  payment: boolean;
  free: boolean;
  method: string;
  timing: string | null;
  notes: string[];
}

export interface SalesOverview {
  month: SalesMonth;
  label: string;
  chart: { month: SalesMonth; received: number | null }[];
  earlier: SalesMonth | null;
  later: SalesMonth | null;
  amounts: SaleAmounts;
  payments: number;
  free: number;
  rows: ReservationSale[];
}

const JPY = "JPY";
const review: StatusLabel = { label: "確認待ち", tone: "wait" };
const cancelled: StatusLabel = { label: "取消済み", tone: "draft" };
const freeReservation: StatusLabel = { label: "無料", tone: "draft" };
const refundLabels = {
  pending: { label: "返金中", tone: "wait" },
  refunded: { label: "返金済み", tone: "draft" },
  failed: { label: "返金に失敗", tone: "stop" },
} satisfies Record<string, StatusLabel>;

export const amountLabel = (value: number | null, currency = JPY) => value === null ? "—" : entryAmount(value, currency);
const activityDay = (entry: HostSaleEntry) => todayInJapan(Date.parse(entry.occurredAtUtc));

function addKnown(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : a + b;
}

function sumAmounts(amounts: readonly SaleAmounts[], currency: string): SaleAmounts {
  const sum: SaleAmounts = { currency, sales: 0, fee: 0, refunds: 0, adjustments: 0, received: 0 };
  for (const amount of amounts) {
    if (amount.currency !== currency) continue;
    sum.sales += amount.sales;
    sum.fee = addKnown(sum.fee, amount.fee);
    sum.refunds += amount.refunds;
    sum.adjustments += amount.adjustments;
    sum.received = addKnown(sum.received, amount.received);
  }
  return sum;
}

/** A single row per booking in this month. A refund in a later month remains that month's movement. */
export function directReservationSales(entries: readonly HostSaleEntry[]): ReservationSale[] {
  const bookings = new Map<string, HostSaleEntry[]>();
  for (const entry of entries) {
    const booking = bookings.get(entry.publicBookingId);
    if (booking) booking.push(entry);
    else bookings.set(entry.publicBookingId, [entry]);
  }
  return [...bookings.values()].map((booking) => {
    const latest = booking[0]!;
    const amounts = booking.map((entry): SaleAmounts => ({
      currency: entry.currency, fee: entry.platformFeeAmount, received: entry.providerAmount,
      sales: entry.kind === "PAYMENT" ? entry.amount : 0,
      refunds: entry.kind === "REFUND" ? -entry.amount : 0,
      adjustments: entry.kind === "ADJUSTMENT" || entry.kind === "REFUND_REVERSAL" ? entry.amount : 0,
    }));
    const currencies = [...new Set(amounts.map(({ currency }) => currency))].sort((a, b) => a === JPY ? -1 : b === JPY ? 1 : a.localeCompare(b));
    const totals = currencies.map((currency) => sumAmounts(amounts, currency));
    const refund = booking.some((entry) => entry.kind === "REFUND" && (entry.refund?.status === "REQUESTED" || entry.refund?.status === "PENDING" || !entry.refund)) ? refundLabels.pending
      : booking.some((entry) => entry.kind === "REFUND_REVERSAL" || entry.refund?.status === "FAILED") ? refundLabels.failed
      : booking.some((entry) => entry.refund?.status === "SUCCEEDED") ? refundLabels.refunded : null;
    const free = booking.some((entry) => entry.kind === "FREE_BOOKING");
    const needsReview = latest.bookingStatus === "PAYMENT_REVIEW";
    return {
      key: latest.publicBookingId, date: activityDay(latest), localDate: latest.localDate || null, title: latest.productTitle,
      guest: latest.guestName, guests: latest.adultCount + latest.childCount || null,
      labels: [
        ...(needsReview ? [review] : []), ...(refund ? [refund] : []),
        ...(latest.bookingStatus === "CANCELLED" && !refund ? [cancelled] : []), ...(free ? [freeReservation] : []),
      ],
      amounts: totals, payment: booking.some((entry) => entry.kind === "PAYMENT"), free,
      method: free ? "支払い・受け取りなし" : "Stripe の受取口座に入金",
      timing: null,
      notes: [
        ...(needsReview ? ["支払いの内容を確認しています。"] : []),
        ...(totals.some((amount) => amount.fee === null) ? [SITE_SALES_FEE_UNKNOWN_NOTE] : []),
        ...(booking.some((entry) => entry.feeEstimated) ? [SITE_SALES_FEE_ESTIMATE_NOTE] : []),
        ...(currencies.some((currency) => currency !== JPY) ? ["円以外の金額は月の集計に含めていません。"] : []),
        ...(booking.some((entry) => entry.kind === "REFUND_REVERSAL") ? ["取り消された返金の戻りは調整に含めています。"] : []),
      ],
    };
  });
}

const payoutStatus = {
  scheduled: "",
  account: "受取口座の登録待ち",
  review: "送金内容を確認中",
  sent: "受取口座へ送金済み",
  paid: "入金済み",
  cancelled: "送金は取り消されました",
} satisfies Record<HostPlatformSale["payoutState"], string>;

export function platformReservationSale(entry: HostPlatformSale, agentPaused = false): ReservationSale {
  const managed = entry.source === "managed";
  const method = managed ? "体験のあと事務局から銀行振込" : "体験のあと NIHO から送金";
  const settled = entry.payoutState === "paid" || entry.payoutState === "sent";
  const state = payoutStatus[entry.payoutState];
  const timing = settled ? entry.movedOn ? `${rowDate(entry.movedOn).dateLabel}に${state}` : state
    : entry.dueOn && entry.payoutState !== "cancelled" ? `${rowDate(entry.dueOn).dateLabel}${entry.source === "support" || managed ? "支払期日" : "予定"}`
    : null;
  return {
    key: entry.publicBookingId, date: entry.date, localDate: entry.localDate, title: entry.productTitle,
    guest: entry.guestName, guests: entry.adultCount + entry.childCount || null,
    labels: [
      { label: managed ? "完全代行" : "NIHOサポート", tone: "ok" },
      ...(entry.refundState ? [refundLabels[entry.refundState]] : []),
      ...(entry.bookingStatus === "CANCELLED" && !entry.refundState ? [cancelled] : []),
      ...(entry.payoutState === "review" || entry.payoutState === "account" ? [review] : []),
    ],
    amounts: [{
      currency: entry.currency, sales: entry.salesAmount, fee: entry.feeAmount, refunds: entry.refundedAmount,
      adjustments: -entry.disputedAmount, received: entry.providerAmount,
    }],
    payment: true, free: false, method, timing,
    notes: [
      ...(!settled && state ? [state] : []),
      ...(entry.feeAmount === null ? ["手数料と受取額は確認中です。"] : []),
      ...(entry.estimated ? ["月次報酬を確定する前の見込み額です。"] : []),
      ...(entry.source === "agent" && agentPaused && !settled && entry.payoutState !== "cancelled" ? ["送金は一時停止中です。"] : []),
      ...(entry.offsetAmount > 0 ? [`以前の返金などの差し引き ${amountLabel(entry.offsetAmount, entry.currency)}`] : []),
      ...(entry.takenBackAmount > 0 ? [`送金後の返金などでの取り戻し ${amountLabel(entry.takenBackAmount, entry.currency)}`] : []),
      ...(entry.currency !== JPY ? ["円以外の金額は月の集計に含めていません。"] : []),
    ],
  };
}

/** Six-month blocks aligned with the current month, so selecting a bar keeps the other five bars in place. */
export function salesChartMonths(month: SalesMonth, current: SalesMonth): SalesMonth[] {
  const distance = (current.year - month.year) * 12 + current.month - month.month;
  const end = addMonths(current, -6 * Math.floor(Math.max(0, distance) / 6));
  return Array.from({ length: 6 }, (_, i) => addMonths(end, i - 5));
}

export function selectableSalesPeriod(period: SalesPeriod): SalesPeriod {
  return { ...period, first: salesChartMonths(period.first, period.last)[0]! };
}

export function salesOverview(rows: readonly ReservationSale[], period: SalesPeriod, month: SalesMonth): SalesOverview {
  const currentKey = monthKey(month);
  const byMonth = new Map<string, ReservationSale[]>();
  for (const row of rows) {
    const key = row.date.slice(0, 7);
    const existing = byMonth.get(key);
    if (existing) existing.push(row);
    else byMonth.set(key, [row]);
  }
  const selected = (byMonth.get(currentKey) ?? []).sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
  const sum = (list: readonly ReservationSale[]) => sumAmounts(list.flatMap((row) => row.amounts), JPY);
  const months = salesChartMonths(month, period.last);
  const earlier = addMonths(months[0]!, -1);
  const later = addMonths(months.at(-1)!, 1);
  return {
    month, label: monthLabelJa(month),
    chart: months.map((month) => ({ month, received: sum(byMonth.get(monthKey(month)) ?? []).received })),
    earlier: monthKey(earlier) >= monthKey(period.first) ? earlier : null,
    later: monthKey(later) <= monthKey(period.last) ? later : null,
    amounts: sum(selected), rows: selected,
    payments: selected.filter((row) => row.payment).length, free: selected.filter((row) => row.free).length,
  };
}

export function salesRowsForWindow(entries: readonly HostSaleEntry[], platform: readonly HostPlatformSale[], agentPaused: boolean): ReservationSale[] {
  const byMonth = new Map<string, HostSaleEntry[]>();
  for (const entry of entries) {
    const month = activityDay(entry).slice(0, 7);
    const found = byMonth.get(month);
    if (found) found.push(entry);
    else byMonth.set(month, [entry]);
  }
  return [...Array.from(byMonth.values()).flatMap(directReservationSales), ...platform.map((entry) => platformReservationSale(entry, agentPaused))];
}

/** Adapt the original demo sales to the same UI. Its synthetic ledger stays independent of live reads. */
export function previewSalesOverview(sales: readonly HostSale[], period: SalesPeriod, requested: unknown): { page: SalesOverview; payouts: SitePayoutsPanel } {
  const payments = new Map(sales.flatMap((line) => line.kind === "sale" && line.bookingId ? [[line.bookingId, line] as const] : []));
  const entries: HostSaleEntry[] = sales.flatMap((line) => {
    if (line.kind === "payout") return [];
    const charge = line.kind === "sale" ? line : payments.get(line.bookingId ?? "");
    const fee = line.kind === "sale" ? line.feeYen : 0;
    const amount = line.kind === "sale" ? line.amountYen : -line.amountYen;
    return [{
      key: line.id, kind: line.kind === "sale" ? "PAYMENT" : "REFUND", amount, currency: JPY,
      occurredAtUtc: `${line.date}T00:00:00.000Z`, publicBookingId: line.bookingId ?? line.id,
      productTitle: charge?.experience ?? "体験予約", bookingStatus: line.kind === "refund" ? "CANCELLED" : "CONFIRMED",
      localDate: "", localStartTime: "", adultCount: charge?.guests ?? 0, childCount: 0, guestName: line.guest,
      platformFeeAmount: fee, providerAmount: amount - fee, feeEstimated: false,
      refund: line.kind === "refund" ? { kind: "FULL", status: "SUCCEEDED" } : null,
    }];
  });
  const month = salesMonthOf(selectableSalesPeriod(period), requested);
  const bankSales = sales.filter((line) => line.kind === "payout" && line.date.startsWith(monthKey(month)));
  const next = bankSales.filter((line) => line.status === "pending").sort((a, b) => a.date.localeCompare(b.date))[0];
  return {
    page: salesOverview(salesRowsForWindow(entries, [], false), period, month),
    payouts: {
      rows: salesRows(bankSales, month),
      next: next ? { amount: amountLabel(next.amountYen), date: next.date } : null,
      balanceYen: null, hasBalance: false, paidYen: bankSales.filter((line) => line.status === "paid").reduce((sum, line) => sum + line.amountYen, 0), notes: [],
    },
  };
}
