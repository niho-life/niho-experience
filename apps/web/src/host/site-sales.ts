import type { HostSaleEntry } from "@niho-experience/experience-store";
import { todayInJapan, yen } from "./format";
import type { HomeMonth } from "./home";
import { addMonths, monthKey, parseMonthKey, type SalesMonth, type SalesPeriod } from "./sales";

/*
 * 売上 for the bookings travelers made on this site (#91, ADR 0002): the experience DB's payment ledger plus explicit
 * zero-amount free-booking activity, one month in Japan at a time. Free bookings stay separate from money totals.
 * The overview groups these entries in sales-overview.ts. The home card uses the direct ledger for the current month.
 */

export const SITE_SALES_HOME_SCOPE_TEXT = "このサイトで受けた予約の分。無料予約は件数のみ表示します。";
export const SITE_SALES_LOAD_FAILED_TEXT = "売上を読み込めませんでした。時間をおいて、もう一度お試しください。";
export const SITE_SALES_HOME_LOAD_FAILED_TEXT = "今月の売上を読み込めませんでした。";
export const SITE_SALES_FEE_ESTIMATE_NOTE = "一部返金で戻る NIHO の手数料は、返金額に比例した見込みです。Stripe の計算と 1 円ずれることがあります。";
export const SITE_SALES_FEE_UNKNOWN_NOTE = "手数料を確認できない取引があります。手数料と受取額は NIHO サポートへお問い合わせください。";

const JPY = "JPY";
const UNKNOWN = "—";

/** The instants [from, to) the ledger is read with for a month in Japan (Japan keeps no summer time). */
export function japanMonthWindow(month: SalesMonth): { from: string; to: string } {
  const start = (at: SalesMonth) => new Date(`${monthKey(at)}-01T00:00:00+09:00`).toISOString();
  return { from: start(month), to: start(addMonths(month, 1)) };
}

/** The month in Japan an instant falls in. */
export function japanMonthOf(utc: string): SalesMonth {
  const date = todayInJapan(Date.parse(utc));
  return { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) };
}

const monthOfDay = (today: string): SalesMonth => ({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) });
const before = (a: SalesMonth, b: SalesMonth) => monthKey(a) < monthKey(b);

/** The months 売上 moves between: from the provider's first entry (this month without one) to this month in Japan. */
export function siteSalesPeriod(firstEntryAtUtc: string | null, today: string): SalesPeriod {
  const current = monthOfDay(today);
  const first = firstEntryAtUtc ? japanMonthOf(firstEntryAtUtc) : current;
  return { first: before(first, current) ? first : current, last: current, current };
}

/**
 * The month to read for `?month=`: the one it names when that is not after this month, otherwise this month. Whether
 * it is before the provider's first entry is known only once read (siteSalesPeriod).
 */
export function requestedSiteSalesMonth(requested: unknown, today: string): SalesMonth {
  const current = monthOfDay(today);
  const month = parseMonthKey(Array.isArray(requested) ? requested[0] : requested);
  return month && month.year > 1 && !before(current, month) ? month : current;
}

/** The month's sums in yen. Entries in another currency are counted apart and left out. */
export interface SiteSalesSummary {
  /** 売上: the guests' payments (also those under review). */
  salesYen: number;
  /** 手数料: NIHO's fee, net of what it gave back with refunds; null when an entry's fee is not known. */
  feeYen: number | null;
  /** 返金: refunds Stripe accepted (pending or done). */
  refundsYen: number;
  /** Refunds Stripe reversed, and anything else the ledger has: added as they are. */
  adjustmentsYen: number;
  /** 受取額: 売上 − 手数料 − 返金 + 調整; null with the fee. */
  receivedYen: number | null;
  /** How many payments. */
  payments: number;
  /** Confirmed free bookings, shown separately from payments and money totals. */
  freeBookings: number;
  /** The estimate is used for a partial refund’s fee. */
  feeEstimated: boolean;
  /** Entries not in yen. */
  otherCurrencies: number;
}

export function siteSalesSummary(entries: readonly HostSaleEntry[]): SiteSalesSummary {
  const summary: SiteSalesSummary = { salesYen: 0, feeYen: 0, refundsYen: 0, adjustmentsYen: 0, receivedYen: 0, payments: 0, freeBookings: 0, feeEstimated: false, otherCurrencies: 0 };
  for (const entry of entries) {
    if (entry.currency !== JPY) {
      summary.otherCurrencies += 1;
      continue;
    }
    if (entry.kind === "FREE_BOOKING") {
      summary.freeBookings += 1;
      continue;
    }
    if (entry.kind === "PAYMENT") {
      summary.salesYen += entry.amount;
      summary.payments += 1;
    } else if (entry.kind === "REFUND") {
      summary.refundsYen -= entry.amount;
    } else {
      summary.adjustmentsYen += entry.amount;
    }
    summary.feeYen = summary.feeYen === null || entry.platformFeeAmount === null ? null : summary.feeYen + entry.platformFeeAmount;
    summary.receivedYen = summary.receivedYen === null || entry.providerAmount === null ? null : summary.receivedYen + entry.providerAmount;
    summary.feeEstimated ||= entry.feeEstimated;
  }
  return summary;
}

/** An amount in its currency: "¥7,500" / "−¥7,500" in yen; Intl's own form for another currency's minor units. */
export function entryAmount(amount: number, currency: string): string {
  if (currency === JPY) return yen(amount);
  try {
    const format = new Intl.NumberFormat("ja-JP", { style: "currency", currency });
    return format.format(amount / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 0)).replace("-", "−");
  } catch {
    return `${amount < 0 ? "−" : ""}${Math.abs(amount)} ${currency}`;
  }
}

/** ホーム's card: this month's 売上, 返金, 受取額 and payments, said to be this site's. */
export function siteHomeMonth(entries: readonly HostSaleEntry[], month: SalesMonth): HomeMonth {
  const summary = siteSalesSummary(entries);
  const hasBookings = summary.payments > 0 || summary.freeBookings > 0;
  return {
    label: `${month.month}月`,
    figures: [
      ...(summary.payments ? [{ label: "売上", value: yen(summary.salesYen) }] : []),
      ...(summary.refundsYen ? [{ label: "返金", value: yen(-summary.refundsYen) }] : []),
      ...(summary.payments ? [{ label: "受取額", value: summary.receivedYen === null ? UNKNOWN : yen(summary.receivedYen) }] : []),
      ...(summary.payments ? [{ label: "支払い", value: `${summary.payments}件` }] : []),
      ...(summary.freeBookings ? [{ label: "無料予約", value: `${summary.freeBookings}件` }] : []),
    ],
    note: SITE_SALES_HOME_SCOPE_TEXT,
    hasBookings,
  };
}
