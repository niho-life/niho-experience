import type { PoolClient } from "pg";
import { StoreError } from "./errors.ts";
import { HOST_GUEST_BOOKING_STATUSES, type HostGuestBookingStatus } from "./host-guest-bookings.ts";
import { HOST_SALES_LIMITS, type HostSaleEntry, type HostSalesWindowOptions } from "./host-sales.ts";
import { managedPaymentDueDate } from "./managed-sales.ts";
import { isoValue, type DbRow } from "./rows.ts";
import { nihoSupportSnapshotSql } from "./sales-kind.ts";
import { bookingLine, payoutDueOn, payoutMonthOf } from "./support-monthly.ts";

export type HostPlatformSalesKind = "agent" | "support" | "managed";

export interface HostPlatformSale extends Pick<HostSaleEntry, "publicBookingId" | "productTitle" | "bookingStatus" | "localDate" | "adultCount" | "childCount" | "guestName" | "currency"> {
  readonly source: HostPlatformSalesKind;
  /** Japan-time capture day for agent sales, experience day for monthly support and managed sales. */
  readonly date: string;
  readonly salesAmount: number;
  readonly refundedAmount: number;
  readonly disputedAmount: number;
  readonly feeAmount: number | null;
  readonly providerAmount: number | null;
  readonly dueOn: string | null;
  readonly movedOn: string | null;
  readonly payoutState: "scheduled" | "account" | "review" | "sent" | "paid" | "cancelled";
  readonly refundState: "pending" | "refunded" | "failed" | null;
  readonly estimated: boolean;
  readonly offsetAmount: number;
  readonly takenBackAmount: number;
}

export interface HostPlatformSalesWindow {
  readonly entries: readonly HostPlatformSale[];
  readonly firstDate: string | null;
}

const SELECT_PLATFORM_SALES = `
  WITH candidates AS (
    SELECT b.provider_id, b.id, b.public_booking_id, b.product_id, b.status AS booking_status,
           b.occurrence_snapshot->>'localDate' AS local_date, b.occurrence_snapshot->>'endUtc' AS end_utc,
           b.pricing_snapshot->>'totalAmount' AS priced_total, b.pricing_snapshot->>'currency' AS priced_currency,
           b.seller_snapshot, cap.amount AS captured, cap.currency, cap.occurred_at,
           CASE WHEN ${nihoSupportSnapshotSql("b.seller_snapshot")} THEN 'support'
                WHEN b.seller_snapshot->>'salesPlan'='SUPPORTED_15' AND b.seller_snapshot->>'sellerParty'='PROVIDER'
                  AND b.seller_snapshot->>'feeBasisPoints'='1500' THEN 'agent'
                WHEN b.seller_snapshot->>'salesPlan'='MANAGED_20' AND b.seller_snapshot->>'feeBasisPoints'='2000'
                  AND COALESCE(b.seller_snapshot->>'sellerParty','NIHO')='NIHO' THEN 'managed'
           END AS source
      FROM bookings b
      JOIN LATERAL (
        SELECT l.amount, l.currency, l.occurred_at
          FROM payment_ledger_entries l
         WHERE l.provider_id=b.provider_id AND l.booking_id=b.id AND l.kind='PAYMENT_CAPTURED'
           AND l.stripe_payment_ref=b.stripe_payment_ref
         ORDER BY l.created_at DESC LIMIT 1
      ) cap ON true
     WHERE b.provider_id=$1 AND b.status=ANY($2::text[]) AND b.seller_snapshot->>'chargeMode'='PLATFORM'
  ), activity AS (
    SELECT c.*, CASE WHEN source='agent' THEN (occurred_at AT TIME ZONE 'Asia/Tokyo')::date
                     ELSE local_date::date END AS sales_date
      FROM candidates c WHERE source=ANY($5::text[])
  ), selected_sales AS (
    SELECT * FROM activity
     WHERE sales_date >= ($3::timestamptz AT TIME ZONE 'Asia/Tokyo')::date
       AND sales_date < ($4::timestamptz AT TIME ZONE 'Asia/Tokyo')::date
     ORDER BY sales_date DESC,id DESC LIMIT $6
  )
  SELECT to_char(history.first_date,'YYYY-MM-DD') AS first_date,
         w.public_booking_id::text,w.booking_status,w.local_date,w.end_utc,w.seller_snapshot,
         w.source,w.captured,w.currency,w.priced_total,w.priced_currency,to_char(w.sales_date,'YYYY-MM-DD') AS sales_date,
         product.public_title,guest.adult_count,guest.child_count,
         CASE WHEN guest.pii_erased_at IS NULL THEN guest.guest_name END AS guest_name,
         COALESCE(a.captured_amount,m.captured_amount,sl.captured_amount) AS settled_captured,
         COALESCE(a.refunded_amount,m.refunded_amount,sl.refunded_amount) AS settled_refunded,
         COALESCE(a.disputed_amount,m.disputed_amount,sl.disputed_amount) AS settled_disputed,
         COALESCE(a.niho_fee_amount,m.niho_fee_amount,sl.niho_amount) AS fee_amount,
         COALESCE(a.payout_amount,m.provider_amount,sl.host_amount) AS provider_amount,
         COALESCE(to_char(a.due_at AT TIME ZONE 'Asia/Tokyo','YYYY-MM-DD'),to_char(m.due_on,'YYYY-MM-DD'),to_char(s.due_on,'YYYY-MM-DD')) AS due_on,
         COALESCE(a.transferred_at,m.paid_at,st.payout_arrived_at) AS moved_at,
         a.status AS agent_status,a.hold_reason,a.offset_amount,m.status AS managed_status,m.currency AS managed_currency,
         s.status AS support_status,st.status AS transfer_status,st.payout_status,
         refunds.refunded,refunds.pending,refunds.failed,
         disputes.lost,disputes.open,
         (SELECT COALESCE(sum(adj.amount),0)::bigint FROM experience_agent_payout_adjustments adj
           WHERE adj.payout_id=a.id AND adj.status <> 'LOSS_RECORDED') AS taken_back
    FROM (SELECT min(sales_date) AS first_date FROM activity) history
    LEFT JOIN selected_sales w ON true
    LEFT JOIN experience_products product ON product.provider_id=w.provider_id AND product.id=w.product_id
    LEFT JOIN booking_guests guest ON guest.provider_id=w.provider_id AND guest.booking_id=w.id
    LEFT JOIN experience_agent_payouts a ON w.source='agent' AND a.provider_id=w.provider_id AND a.booking_id=w.id
    LEFT JOIN managed_provider_compensations m ON w.source='managed' AND m.provider_id=w.provider_id AND m.booking_id=w.id
    LEFT JOIN experience_support_payout_statements s ON w.source='support' AND s.provider_id=w.provider_id
      AND s.payout_month=date_trunc('month',w.sales_date)::date
    LEFT JOIN experience_support_payout_lines sl ON sl.statement_id=s.id AND sl.provider_id=w.provider_id AND sl.booking_id=w.id
    LEFT JOIN experience_support_payout_commands sc ON sc.statement_id=sl.statement_id
    LEFT JOIN experience_support_payout_transfers st ON st.command_id=sc.id
    LEFT JOIN LATERAL (
      SELECT COALESCE(sum(r.amount) FILTER (WHERE r.status='SUCCEEDED'),0)::bigint AS refunded,
             COALESCE(bool_or(r.status IN ('REQUESTED','PENDING')),false) AS pending,
             COALESCE(bool_or(r.status='FAILED' AND r.closed_at IS NULL),false) AS failed
        FROM booking_refunds r WHERE r.provider_id=w.provider_id AND r.booking_id=w.id
    ) refunds ON true
    LEFT JOIN LATERAL (
      SELECT COALESCE(sum(d.amount) FILTER (WHERE d.status='LOST'),0)::bigint AS lost,
             COALESCE(bool_or(d.status IN ('NEEDS_RESPONSE','UNDER_REVIEW')),false) AS open
        FROM managed_booking_disputes d WHERE d.provider_id=w.provider_id AND d.booking_id=w.id
    ) disputes ON true
   ORDER BY w.sales_date DESC,w.id DESC`;

function amount(value: unknown): number {
  const parsed = typeof value === "string" || typeof value === "number" ? Number(value) : NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new StoreError("The platform sales read returned an invalid amount.");
  return parsed;
}

function payoutDue(row: DbRow, source: HostPlatformSalesKind, localDate: string): string | null {
  if (typeof row.due_on === "string") return row.due_on;
  if (source === "support") return payoutDueOn(payoutMonthOf(localDate));
  const seller = row.seller_snapshot as Record<string, unknown>;
  if (source === "managed") {
    try {
      return managedPaymentDueDate(localDate, String(row.end_utc), seller);
    } catch {
      // Old or incomplete snapshots have no usable payout date.
      return null;
    }
  }
  const delay = seller.payoutDelayDays;
  const end = Date.parse(String(row.end_utc));
  return typeof delay === "number" && Number.isInteger(delay) && delay > 0 && delay <= 30 && Number.isFinite(end)
    ? japanDate(end + delay * 86_400_000)
    : null;
}

function japanDate(timestamp: number): string {
  return new Date(timestamp + 9 * 3_600_000).toISOString().slice(0, 10);
}

function payoutState(row: DbRow, received: number | null): HostPlatformSale["payoutState"] {
  if (row.agent_status === "CANCELLED") return "cancelled";
  if (row.agent_status === "AWAITING_ACCOUNT") return "account";
  if (row.pending || row.failed || row.open || row.booking_status === "PAYMENT_REVIEW" || received === null || row.hold_reason
    || ["SUBMITTING", "RESULT_UNKNOWN", "REVIEW_REQUIRED"].includes(String(row.agent_status))
    || ["REVIEW_REQUIRED", "RESULT_UNKNOWN", "ADJUSTMENT_REQUIRED"].includes(String(row.managed_status))
    || row.support_status === "COMMANDED" && row.settled_refunded !== null
      && (amount(row.settled_refunded) !== amount(row.refunded) || amount(row.settled_disputed) !== amount(row.lost))
    || row.support_status === "NEEDS_ATTENTION" || ["SUBMITTING", "FAILED", "RESULT_UNKNOWN"].includes(String(row.transfer_status))
    || ["SUBMITTING", "FAILED", "CANCELED", "RESULT_UNKNOWN"].includes(String(row.payout_status))) return "review";
  if (row.managed_status === "PAID" || row.payout_status === "PAID" && row.moved_at) return "paid";
  if (row.agent_status === "TRANSFERRED" || row.transfer_status === "TRANSFERRED") return "sent";
  return "scheduled";
}

function saleFrom(row: DbRow, now: Date): HostPlatformSale {
  const source = row.source as HostPlatformSalesKind;
  const localDate = String(row.local_date);
  const currency = String(row.currency);
  const captured = amount(row.captured);
  const valid = captured === amount(row.priced_total) && currency === row.priced_currency
    && (source === "managed" ? row.managed_currency === null || row.managed_currency === currency : currency === "JPY");
  const bookingStatus = row.booking_status as HostGuestBookingStatus;
  const salesAmount = valid ? amount(row.settled_captured ?? row.captured) : captured;
  const refundedAmount = amount(valid ? row.settled_refunded ?? row.refunded : row.refunded);
  const disputedAmount = amount(valid ? row.settled_disputed ?? row.lost : row.lost);
  const provisional = valid && source === "support" && row.provider_amount === null
    ? bookingLine({
      bookingId: String(row.public_booking_id), status: bookingStatus, capturedYen: salesAmount,
      pricedTotalYen: amount(row.priced_total), refundedYen: refundedAmount, lostDisputeYen: disputedAmount,
      refundInProgress: row.pending === true, refundFailedOpen: row.failed === true,
      disputeOpen: row.open === true, occurrenceEndUtc: String(row.end_utc),
    }, now).line
    : null;
  const providerAmount = valid && row.provider_amount !== null ? amount(row.provider_amount) : provisional?.hostYen ?? null;
  const feeAmount = valid && row.fee_amount !== null ? amount(row.fee_amount) : provisional?.nihoYen ?? null;
  return {
    publicBookingId: String(row.public_booking_id), productTitle: String(row.public_title), bookingStatus, localDate,
    adultCount: amount(row.adult_count ?? 0), childCount: amount(row.child_count ?? 0),
    guestName: typeof row.guest_name === "string" ? row.guest_name : null,
    currency, source, date: String(row.sales_date), salesAmount, refundedAmount, disputedAmount, feeAmount, providerAmount,
    dueOn: payoutDue(row, source, localDate), movedOn: row.moved_at ? japanDate(Date.parse(isoValue(row, "moved_at"))) : null,
    payoutState: payoutState(row, providerAmount),
    refundState: row.pending ? "pending" : row.failed ? "failed" : refundedAmount > 0 ? "refunded" : null,
    estimated: provisional !== null, offsetAmount: amount(row.offset_amount ?? 0), takenBackAmount: amount(row.taken_back),
  };
}

/** Projection for the existing OWNER-only sales read. Stripe references and deleted guest names never leave the query. */
export async function selectPlatformSales(client: PoolClient, providerId: string, window: HostSalesWindowOptions, sources: readonly HostPlatformSalesKind[]): Promise<HostPlatformSalesWindow> {
  if (!sources.length) return { entries: [], firstDate: null };
  const read = await client.query<DbRow>(SELECT_PLATFORM_SALES, [providerId, HOST_GUEST_BOOKING_STATUSES, window.from, window.to, sources, HOST_SALES_LIMITS.entries + 1]);
  if (read.rows.length > HOST_SALES_LIMITS.entries) throw new StoreError("The sales window has more platform sales than one read takes.");
  const first = read.rows[0]?.first_date;
  const now = new Date();
  return { entries: read.rows.filter((row) => row.public_booking_id !== null).map((row) => saleFrom(row, now)), firstDate: typeof first === "string" ? first : null };
}
