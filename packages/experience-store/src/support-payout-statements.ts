import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { SupportActor } from "./booking-cancellations.ts";
import { StoreConflictError, StoreNotFoundError, StoreValidationError } from "./errors.ts";
import { lockProviderInventory } from "./inventory.ts";
import { requireMembership } from "./repository.ts";
import { isoValue, type DbRow } from "./rows.ts";
import { nihoSupportSnapshotSql } from "./sales-kind.ts";
import { bookingLine, monthClosed, monthStatement, nextMonth, payoutDueOn, type BookingPayoutFacts, type MonthTotals, type SupportPayoutException } from "./support-monthly.ts";
import { withTransaction } from "./transaction.ts";
import type { HostActor } from "./types.ts";
import { assertStoreIdentifier } from "./validation.ts";

/*
 * NIHOサポート 15% の月次の報酬の台帳 (#507, migration 0103, support-monthly.ts for the rules). One statement per host and Japan-time month, one line per
 * booking (each in one statement, once), and one immutable send command per statement with the transfer's own state beside it.
 *
 * What this file does not do: send money. No Stripe call is made here; #745 part 1's staging-only orchestration calls these transitions, but no
 * route, scheduler or production run invokes it yet. What is not decided (a clawback or setoff of what a later refund takes, an expiry, a
 * bank-holiday rule) is not assumed anywhere. A booking whose refund or dispute changes after its month was commanded is reported as `drift`,
 * never netted.
 */

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])-01$/;
const TRANSFER_REF = /^tr_[A-Za-z0-9_]{8,250}$/;
const PAYOUT_REF = /^po_[A-Za-z0-9_]{8,250}$/;

export type SupportPayoutStatementStatus = "NEEDS_ATTENTION" | "NOTHING_TO_PAY" | "READY" | "COMMANDED";
export type SupportTransferStatus = "PENDING" | "SUBMITTING" | "TRANSFERRED" | "FAILED" | "RESULT_UNKNOWN";
export type SupportPayoutStatus = "SUBMITTING" | "RESULT_UNKNOWN" | "PENDING" | "IN_TRANSIT" | "PAID" | "FAILED" | "CANCELED";
export type SupportStripePayoutStatus = Exclude<SupportPayoutStatus, "SUBMITTING" | "RESULT_UNKNOWN">;

export interface SupportPayoutLineRecord {
  readonly publicBookingId: string;
  readonly localDate: string;
  readonly capturedYen: number;
  readonly refundedYen: number;
  readonly lostDisputeYen: number;
  readonly confirmedYen: number;
  readonly nihoYen: number;
  readonly hostYen: number;
}

export interface SupportPayoutStatementRecord extends MonthTotals {
  readonly id: string;
  readonly providerId: string;
  readonly payoutMonth: string;
  readonly dueOn: string;
  readonly currency: "JPY";
  readonly status: SupportPayoutStatementStatus;
  readonly exceptions: readonly SupportPayoutException[];
  readonly version: number;
  readonly calculatedAtUtc: string;
}

export interface SupportPayoutStatement extends SupportPayoutStatementRecord {
  readonly lines: readonly SupportPayoutLineRecord[];
  /** Bookings of a commanded month whose refund or dispute now differs from the frozen line: for the office, never netted automatically. */
  readonly drift: readonly string[];
}

export interface SupportPayoutCommand {
  readonly id: string;
  readonly statementId: string;
  readonly providerId: string;
  readonly payoutMonth: string;
  readonly amountYen: number;
  readonly destinationAccountRef: string;
  readonly transferGroup: string;
  readonly idempotencyKey: string;
  readonly createdAtUtc: string;
}

export interface SupportTransferRecord {
  readonly commandId: string;
  readonly status: SupportTransferStatus;
  readonly attempts: number;
  readonly stripeTransferRef: string | null;
  readonly failureCode: string | null;
  readonly payoutRef: string | null;
  readonly payoutStatus: SupportPayoutStatus | null;
  readonly payoutArrivedAtUtc: string | null;
  readonly payoutIdempotencyKey: string | null;
  readonly payoutClaimedAtUtc: string | null;
  readonly payoutExpectedArrivalAtUtc: string | null;
  readonly payoutStripePaidAtUtc: string | null;
  readonly payoutFailureCode: string | null;
  readonly version: number;
  readonly updatedAtUtc: string;
}

export interface SupportPayoutSendState {
  readonly command: SupportPayoutCommand;
  readonly transfer: SupportTransferRecord;
  readonly statement: SupportPayoutStatement;
}

/** What the host sees of a month: the statement, its lines, and where the money is (Transfer sent, and separately the bank arrival). */
export interface HostSupportPayoutMonth extends SupportPayoutStatement {
  readonly transfer: Pick<SupportTransferRecord, "status" | "payoutStatus" | "payoutArrivedAtUtc"> | null;
}

export interface AdminSupportPayoutProvider {
  readonly providerId: string;
  readonly providerName: string;
  /** null means this actual NIHO_SUPPORT_15 month has not been calculated yet. GET never creates it. */
  readonly statement: SupportPayoutStatement | null;
  readonly transfer: Pick<SupportTransferRecord, "status" | "payoutStatus" | "payoutArrivedAtUtc" | "payoutRef" | "commandId" | "version"> | null;
  readonly bookings: readonly AdminSupportPayoutBooking[];
  readonly pastDue: boolean;
}

export interface AdminSupportPayoutBooking {
  readonly publicBookingId: string;
  readonly localDate: string;
  readonly bookingStatus: BookingPayoutFacts["status"];
  readonly payoutStatus: "INCLUDED" | "NEEDS_ATTENTION" | "NOTHING_TO_PAY";
  readonly exceptions: readonly SupportPayoutException[];
  readonly capturedYen: number | null;
  readonly refundedYen: number;
  readonly lostDisputeYen: number;
  readonly nihoYen: number | null;
  readonly hostYen: number | null;
}

export interface AdminSupportPayoutProviderPage {
  readonly payoutMonth: string;
  readonly items: readonly AdminSupportPayoutProvider[];
  readonly nextCursor: string | null;
}

const num = (value: unknown, name: string): number => {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed)) throw new StoreValidationError(`Database returned an invalid ${name}.`);
  return parsed;
};

function statementFromRow(row: DbRow): SupportPayoutStatementRecord {
  if (row.currency !== "JPY") throw new StoreValidationError("Database returned a non-JPY support payout statement.");
  return {
    id: String(row.id), providerId: String(row.provider_id), payoutMonth: String(row.payout_month), dueOn: String(row.due_on), currency: "JPY",
    status: String(row.status) as SupportPayoutStatementStatus, exceptions: (row.exceptions as string[]) as SupportPayoutException[],
    version: num(row.version, "version"), calculatedAtUtc: isoValue(row, "calculated_at"),
    bookingCount: num(row.booking_count, "booking_count"), capturedYen: num(row.captured_amount, "captured_amount"), refundedYen: num(row.refunded_amount, "refunded_amount"),
    lostDisputeYen: num(row.disputed_amount, "disputed_amount"), confirmedYen: num(row.confirmed_amount, "confirmed_amount"),
    nihoYen: num(row.niho_amount, "niho_amount"), hostYen: num(row.host_amount, "host_amount"),
  };
}

const STATEMENT_COLUMNS = `id::text AS id, provider_id, to_char(payout_month,'YYYY-MM-DD') AS payout_month, to_char(due_on,'YYYY-MM-DD') AS due_on, currency, status, exceptions, version,
  calculated_at, booking_count, captured_amount, refunded_amount, disputed_amount, confirmed_amount, niho_amount, host_amount`;

function transferFromRow(row: DbRow): SupportTransferRecord {
  return {
    commandId: String(row.command_id), status: String(row.status) as SupportTransferStatus, attempts: num(row.attempts, "attempts"),
    stripeTransferRef: typeof row.stripe_transfer_ref === "string" ? row.stripe_transfer_ref : null,
    failureCode: typeof row.failure_code === "string" ? row.failure_code : null,
    payoutRef: typeof row.payout_ref === "string" ? row.payout_ref : null,
    payoutStatus: typeof row.payout_status === "string" ? row.payout_status as SupportPayoutStatus : null,
    payoutArrivedAtUtc: row.payout_arrived_at === null || row.payout_arrived_at === undefined ? null : isoValue(row, "payout_arrived_at"),
    payoutIdempotencyKey: typeof row.payout_idempotency_key === "string" ? row.payout_idempotency_key : null,
    payoutClaimedAtUtc: row.payout_claimed_at === null || row.payout_claimed_at === undefined ? null : isoValue(row, "payout_claimed_at"),
    payoutExpectedArrivalAtUtc: row.payout_expected_arrival_at === null || row.payout_expected_arrival_at === undefined ? null : isoValue(row, "payout_expected_arrival_at"),
    payoutStripePaidAtUtc: row.payout_stripe_paid_at === null || row.payout_stripe_paid_at === undefined ? null : isoValue(row, "payout_stripe_paid_at"),
    payoutFailureCode: typeof row.payout_failure_code === "string" ? row.payout_failure_code : null,
    version: num(row.version, "version"),
    updatedAtUtc: isoValue(row, "updated_at"),
  };
}

function commandFromRow(row: DbRow): SupportPayoutCommand {
  return {
    id: String(row.id), statementId: String(row.statement_id), providerId: String(row.provider_id), payoutMonth: String(row.payout_month),
    amountYen: num(row.amount, "amount"), destinationAccountRef: String(row.destination_account_ref), transferGroup: String(row.transfer_group),
    idempotencyKey: String(row.idempotency_key), createdAtUtc: isoValue(row, "created_at"),
  };
}

const COMMAND_COLUMNS = `id::text AS id, statement_id::text AS statement_id, provider_id, to_char(payout_month,'YYYY-MM-DD') AS payout_month, amount, destination_account_ref,
  transfer_group, idempotency_key, created_at`;

const MONTH_BOOKINGS = `b.provider_id = $1 AND ${nihoSupportSnapshotSql("b.seller_snapshot")}
  AND b.status IN ('CONFIRMED', 'CANCELLED', 'PAYMENT_REVIEW')
  AND (b.occurrence_snapshot->>'localDate')::date >= $2::date AND (b.occurrence_snapshot->>'localDate')::date < $3::date`;

/** The NIHOサポート 15% bookings of the provider held in the month. All ledger/refund/dispute facts come from one SQL statement snapshot inside the payout lock. */
async function monthFacts(client: Pick<PoolClient, "query">, providerId: string, month: string): Promise<{ facts: BookingPayoutFacts[]; localDates: Map<string, string>; publicIds: Map<string, string> }> {
  const found = await client.query<DbRow>(
    `SELECT b.id::text AS booking_id, b.public_booking_id::text AS public_booking_id, b.status, b.occurrence_snapshot->>'localDate' AS local_date,
            b.occurrence_snapshot->>'endUtc' AS occurrence_end_utc,
            (b.pricing_snapshot->>'totalAmount')::bigint AS priced_total,
            (SELECT l.amount FROM payment_ledger_entries l WHERE l.provider_id = b.provider_id AND l.booking_id = b.id
               AND l.kind = 'PAYMENT_CAPTURED' AND l.stripe_payment_ref = b.stripe_payment_ref ORDER BY l.created_at DESC LIMIT 1) AS captured,
            COALESCE((SELECT sum(r.amount) FROM booking_refunds r WHERE r.provider_id = b.provider_id AND r.booking_id = b.id AND r.status = 'SUCCEEDED'), 0)::bigint AS refunded,
            COALESCE((SELECT sum(d.amount) FROM managed_booking_disputes d WHERE d.provider_id = b.provider_id AND d.booking_id = b.id AND d.status = 'LOST'), 0)::bigint AS lost,
            EXISTS (SELECT 1 FROM booking_refunds r WHERE r.provider_id = b.provider_id AND r.booking_id = b.id AND r.status IN ('REQUESTED', 'PENDING')) AS refund_in_progress,
            EXISTS (SELECT 1 FROM booking_refunds r WHERE r.provider_id = b.provider_id AND r.booking_id = b.id AND r.status = 'FAILED' AND r.closed_at IS NULL) AS refund_failed,
            EXISTS (SELECT 1 FROM managed_booking_disputes d WHERE d.provider_id = b.provider_id AND d.booking_id = b.id AND d.status IN ('NEEDS_RESPONSE', 'UNDER_REVIEW')) AS dispute_open
       FROM bookings b
      WHERE ${MONTH_BOOKINGS}
      ORDER BY b.id`,
    [providerId, month, nextMonth(month)],
  );
  const localDates = new Map<string, string>();
  const publicIds = new Map<string, string>();
  const facts = found.rows.map((row): BookingPayoutFacts => {
    const id = String(row.booking_id);
    localDates.set(id, String(row.local_date));
    publicIds.set(id, String(row.public_booking_id));
    return {
      bookingId: id, status: String(row.status) as BookingPayoutFacts["status"],
      capturedYen: row.captured === null ? null : num(row.captured, "captured"), pricedTotalYen: num(row.priced_total, "priced_total"),
      refundedYen: num(row.refunded, "refunded"), lostDisputeYen: num(row.lost, "lost"),
      refundInProgress: row.refund_in_progress === true, refundFailedOpen: row.refund_failed === true, disputeOpen: row.dispute_open === true,
      occurrenceEndUtc: String(row.occurrence_end_utc),
    };
  });
  return { facts, localDates, publicIds };
}

async function payoutAccount(client: Pick<PoolClient, "query">, providerId: string): Promise<{ ref: string | null; exists: boolean; ready: boolean }> {
  const found = await client.query<DbRow>(
    `SELECT a.stripe_account_ref, COALESCE(s.payout_ready, false) AS ready
       FROM experience_connect_accounts a LEFT JOIN experience_connect_account_snapshots s ON s.connect_account_id = a.id
      WHERE a.provider_id = $1 AND a.purpose = 'PAYOUT' AND a.retired_at IS NULL AND a.stripe_account_ref IS NOT NULL`,
    [providerId],
  );
  const row = found.rows[0];
  return row ? { ref: String(row.stripe_account_ref), exists: true, ready: row.ready === true } : { ref: null, exists: false, ready: false };
}

function validMonth(month: string): string {
  if (typeof month !== "string" || !MONTH.test(month)) throw new StoreValidationError("payoutMonth must be the first day of a month (YYYY-MM-01).");
  payoutDueOn(month);
  return month;
}

export class SupportPayoutStatements {
  readonly #pool: Pool;
  constructor(pool: Pool) { this.#pool = pool; }

  /**
   * Calculates (again) the statement of a host's closed month, from the bookings' own snapshots, the ledger and the refunds and disputes that
   * exist now. An open statement is replaced as a whole; a COMMANDED one is returned as frozen with its `drift`. Only a month that has ended in
   * Japan time is calculated.
   */
  async calculate(providerId: string, payoutMonth: string, now: Date = new Date()): Promise<SupportPayoutStatement> {
    assertStoreIdentifier(providerId, "providerId");
    const month = validMonth(payoutMonth);
    if (!monthClosed(month, now)) throw new StoreConflictError("The month has not ended in Japan time.");
    return withTransaction(this.#pool, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 61))", [`support-payout:${providerId}:${month}`]);
      const existing = await client.query<DbRow>(`SELECT ${STATEMENT_COLUMNS} FROM experience_support_payout_statements WHERE provider_id = $1 AND payout_month = $2::date FOR UPDATE`, [providerId, month]);
      if (existing.rows[0]?.status === "COMMANDED") return this.#statementWithDrift(client, String(existing.rows[0].id), now);
      const { facts, localDates, publicIds } = await monthFacts(client, providerId, month);
      if (facts.length === 0 && !existing.rows[0]) throw new StoreNotFoundError("support payout bookings for the month");
      const account = await payoutAccount(client, providerId);
      const computed = monthStatement(facts, account, now);
      const status: SupportPayoutStatementStatus = computed.exceptions.length > 0 ? "NEEDS_ATTENTION" : computed.totals.hostYen > 0 ? "READY" : "NOTHING_TO_PAY";
      const totals = computed.totals;
      let id: string;
      if (existing.rows[0]) {
        id = String(existing.rows[0].id);
        await client.query("DELETE FROM experience_support_payout_lines WHERE statement_id = $1::uuid", [id]);
        await client.query(
          `UPDATE experience_support_payout_statements
              SET booking_count=$2,captured_amount=$3,refunded_amount=$4,disputed_amount=$5,confirmed_amount=$6,niho_amount=$7,host_amount=$8,
                  exceptions=$9::text[],status=$10,version=version+1,calculated_at=clock_timestamp(),updated_at=clock_timestamp()
            WHERE id=$1::uuid`,
          [id, totals.bookingCount, totals.capturedYen, totals.refundedYen, totals.lostDisputeYen, totals.confirmedYen, totals.nihoYen, totals.hostYen, computed.exceptions, status],
        );
      } else {
        id = randomUUID();
        await client.query(
          `INSERT INTO experience_support_payout_statements
             (id,provider_id,payout_month,due_on,currency,booking_count,captured_amount,refunded_amount,disputed_amount,confirmed_amount,niho_amount,host_amount,exceptions,status,calculated_at)
           VALUES ($1::uuid,$2,$3::date,$4::date,'JPY',$5,$6,$7,$8,$9,$10,$11,$12::text[],$13,clock_timestamp())`,
          [id, providerId, month, payoutDueOn(month), totals.bookingCount, totals.capturedYen, totals.refundedYen, totals.lostDisputeYen, totals.confirmedYen, totals.nihoYen, totals.hostYen, computed.exceptions, status],
        );
      }
      for (const line of computed.lines) {
        await client.query(
          `INSERT INTO experience_support_payout_lines
             (statement_id,provider_id,booking_id,local_date,captured_amount,refunded_amount,disputed_amount,confirmed_amount,niho_amount,host_amount)
           VALUES ($1::uuid,$2,$3::bigint,$4::date,$5,$6,$7,$8,$9,$10)`,
          [id, providerId, line.bookingId, localDates.get(line.bookingId), line.capturedYen, line.refundedYen, line.lostDisputeYen, line.confirmedYen, line.nihoYen, line.hostYen],
        );
      }
      return this.#statement(client, id, []);
    });
  }

  async get(providerId: string, payoutMonth: string): Promise<SupportPayoutStatement | null> {
    assertStoreIdentifier(providerId, "providerId");
    const month = validMonth(payoutMonth);
    return withTransaction(this.#pool, async (client) => {
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const found = await client.query<DbRow>("SELECT id::text AS id FROM experience_support_payout_statements WHERE provider_id = $1 AND payout_month = $2::date", [providerId, month]);
      return found.rows[0] ? this.#statementWithDrift(client, String(found.rows[0].id), new Date()) : null;
    });
  }

  /**
   * The host's own months, newest first (OWNER only): the statement with its booking lines and where the money is. A Transfer is not an arrival:
   * the bank's arrival is `transfer.payoutArrivedAtUtc`, set only by a distinct authenticated office confirmation.
   */
  async listForHost(actor: HostActor, limit = 24): Promise<readonly HostSupportPayoutMonth[]> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 60) throw new StoreValidationError("limit must be 1-60.");
    return withTransaction(this.#pool, async (client) => {
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
      await requireMembership(client, actor, ["OWNER"]);
      const rows = await client.query<DbRow>(
        `SELECT id::text AS id FROM experience_support_payout_statements WHERE provider_id = $1 ORDER BY payout_month DESC LIMIT $2`, [actor.providerId, limit],
      );
      const months: HostSupportPayoutMonth[] = [];
      for (const row of rows.rows) {
        const statement = await this.#statementWithDrift(client, String(row.id), new Date());
        const transfer = await client.query<DbRow>(
          `SELECT t.* FROM experience_support_payout_transfers t JOIN experience_support_payout_commands c ON c.id = t.command_id WHERE c.statement_id = $1::uuid`, [statement.id],
        );
        const record = transfer.rows[0] ? transferFromRow(transfer.rows[0]) : null;
        months.push({ ...statement, transfer: record ? { status: record.status, payoutStatus: record.payoutStatus, payoutArrivedAtUtc: record.payoutArrivedAtUtc } : null });
      }
      return months;
    });
  }

  /**
   * A bounded key-cursor page of providers that really have NIHO_SUPPORT_15 booking snapshots in a supplied closed JST month.
   * It is read-only: an uncalculated provider is returned with `statement: null`; GET callers must never calculate implicitly.
   */
  async listProvidersForMonth(
    payoutMonth: string,
    options: { readonly cursor?: string | null; readonly limit?: number; readonly needsAttention?: boolean; readonly now?: Date } = {},
  ): Promise<AdminSupportPayoutProviderPage> {
    const month = validMonth(payoutMonth);
    const now = options.now ?? new Date();
    if (!monthClosed(month, now)) throw new StoreConflictError("The month has not ended in Japan time.");
    const todayJst = new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const limit = options.limit ?? 50;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new StoreValidationError("limit must be 1-100.");
    const cursor = options.cursor ?? "";
    if (cursor !== "") assertStoreIdentifier(cursor, "cursor");
    return withTransaction(this.#pool, async (client) => {
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const rows = await client.query<DbRow>(
        `SELECT providers.provider_id,
                COALESCE(NULLIF(BTRIM(public_profile.public_display_name),''),NULLIF(BTRIM(seller.provider_display_name),''),providers.provider_id) AS provider_name,
                statement.id::text AS statement_id
           FROM (SELECT DISTINCT b.provider_id FROM bookings b
                  WHERE ${nihoSupportSnapshotSql("b.seller_snapshot")}
                    AND b.status IN ('CONFIRMED','CANCELLED','PAYMENT_REVIEW')
                    AND (b.occurrence_snapshot->>'localDate')::date >= $1::date
                    AND (b.occurrence_snapshot->>'localDate')::date < $2::date
                    AND b.provider_id COLLATE "C" > $3 COLLATE "C") providers
           LEFT JOIN experience_provider_public_profiles public_profile ON public_profile.provider_id=providers.provider_id
           LEFT JOIN experience_host_seller_profiles seller ON seller.provider_id=providers.provider_id
           LEFT JOIN experience_support_payout_statements statement ON statement.provider_id=providers.provider_id AND statement.payout_month=$1::date
          ORDER BY providers.provider_id COLLATE "C" LIMIT $4`,
        [month, nextMonth(month), cursor, limit + 1],
      );
      const scanned = rows.rows.slice(0, limit);
      const items: AdminSupportPayoutProvider[] = [];
      for (const row of scanned) {
        const statement = row.statement_id ? await this.#statementWithDrift(client, String(row.statement_id), now) : null;
        const bookings = await this.#adminBookings(client, String(row.provider_id), month, now);
        const transferRows = statement ? await client.query<DbRow>(
          `SELECT t.* FROM experience_support_payout_transfers t JOIN experience_support_payout_commands c ON c.id=t.command_id WHERE c.statement_id=$1::uuid`, [statement.id],
        ) : null;
        const transfer = transferRows?.rows[0] ? transferFromRow(transferRows.rows[0]) : null;
        const pastDue = Boolean(statement && statement.hostYen > 0 && todayJst > statement.dueOn && !transfer?.payoutArrivedAtUtc);
        const attention = pastDue || statement === null || statement.status === "NEEDS_ATTENTION" || statement.drift.length > 0
          || bookings.some((booking) => booking.payoutStatus === "NEEDS_ATTENTION")
          || transfer?.status === "FAILED" || transfer?.status === "RESULT_UNKNOWN" || transfer?.payoutStatus === "FAILED" || transfer?.payoutStatus === "CANCELED";
        if (!options.needsAttention || attention) items.push({
          providerId: String(row.provider_id), providerName: String(row.provider_name), statement,
          transfer: transfer ? { status: transfer.status, payoutStatus: transfer.payoutStatus, payoutArrivedAtUtc: transfer.payoutArrivedAtUtc, payoutRef: transfer.payoutRef, commandId: transfer.commandId, version: transfer.version } : null,
          bookings, pastDue,
        });
      }
      return { payoutMonth: month, items, nextCursor: rows.rows.length > limit ? String(scanned.at(-1)!.provider_id) : null };
    });
  }

  /**
   * The send command of a READY statement: exactly one per host and month, with the idempotency key and the destination fixed now. The same
   * statement again (also from another request or another command ID) answers the command that exists. A statement that is not READY, whose version
   * moved, or whose payout account is not the stored ready one, is a conflict: no command and no transfer row are made.
   */
  async createSendCommand(
    actor: SupportActor, providerId: string, payoutMonth: string, input: { readonly commandId: string; readonly expectedVersion: number },
    now: Date = new Date(),
  ): Promise<{ readonly command: SupportPayoutCommand; readonly transfer: SupportTransferRecord; readonly replayed: boolean }> {
    assertStoreIdentifier(providerId, "providerId");
    const month = validMonth(payoutMonth);
    const adminId = actor?.nihoUserId;
    if (typeof adminId !== "string" || adminId.trim() !== adminId || adminId.length < 1 || adminId.length > 256) throw new StoreValidationError("A verified Admin actor is required.");
    if (!UUID_V4.test(input?.commandId ?? "") || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) throw new StoreValidationError("The send command is invalid.");
    return withTransaction(this.#pool, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 61))", [`support-payout:${providerId}:${month}`]);
      const statement = await client.query<DbRow>(`SELECT ${STATEMENT_COLUMNS} FROM experience_support_payout_statements WHERE provider_id = $1 AND payout_month = $2::date FOR UPDATE`, [providerId, month]);
      const row = statement.rows[0];
      if (!row) throw new StoreNotFoundError("support payout statement");
      const existing = await client.query<DbRow>(`SELECT ${COMMAND_COLUMNS} FROM experience_support_payout_commands WHERE statement_id = $1::uuid`, [row.id]);
      if (existing.rows[0]) {
        const transfer = await client.query<DbRow>("SELECT * FROM experience_support_payout_transfers WHERE command_id = $1::uuid", [existing.rows[0].id]);
        return { command: commandFromRow(existing.rows[0]), transfer: transferFromRow(transfer.rows[0]!), replayed: true };
      }
      if (row.status !== "READY" || num(row.version, "version") !== input.expectedVersion) throw new StoreConflictError("The statement is not READY at this version.");
      await lockProviderInventory(client, providerId);
      const monthArgs = [providerId, month, nextMonth(month)];
      await client.query(`SELECT b.id FROM bookings b WHERE ${MONTH_BOOKINGS} ORDER BY b.id FOR NO KEY UPDATE OF b`, monthArgs);
      await client.query(`SELECT r.id FROM booking_refunds r JOIN bookings b ON b.provider_id=r.provider_id AND b.id=r.booking_id
        WHERE ${MONTH_BOOKINGS} ORDER BY r.id FOR SHARE OF r`, monthArgs);
      const account = await payoutAccount(client, providerId);
      if (!account.exists || !account.ready || account.ref === null) throw new StoreConflictError("The host has no ready payout account.");
      const { facts, localDates, publicIds } = await monthFacts(client, providerId, month);
      const computed = monthStatement(facts, account, now);
      const saved = await this.#lines(client, String(row.id));
      const current = new Map(computed.lines.map((line) => [publicIds.get(line.bookingId), { ...line, localDate: localDates.get(line.bookingId) }]));
      if (!computed.payable || saved.length !== current.size || saved.some((line) => {
        const refreshed = current.get(line.publicBookingId);
        return !refreshed || refreshed.localDate !== line.localDate || refreshed.capturedYen !== line.capturedYen
          || refreshed.refundedYen !== line.refundedYen || refreshed.lostDisputeYen !== line.lostDisputeYen;
      }) || computed.totals.hostYen !== num(row.host_amount, "host_amount")) {
        throw new StoreConflictError("The bookings changed after the statement was calculated.");
      }
      const id = input.commandId.toLowerCase();
      const inserted = await client.query<DbRow>(
        `INSERT INTO experience_support_payout_commands
           (id,statement_id,provider_id,payout_month,amount,currency,destination_account_ref,transfer_group,idempotency_key,created_by)
         VALUES ($1::uuid,$2::uuid,$3,$4::date,$5,'JPY',$6,$7,$8,$9) RETURNING ${COMMAND_COLUMNS}`,
        [id, row.id, providerId, month, num(row.host_amount, "host_amount"), account.ref, `niho-experience-support-payout:${providerId}:${month}`, `experience-support-payout:${id}`, adminId],
      );
      const transfer = await client.query<DbRow>("INSERT INTO experience_support_payout_transfers (command_id,status) VALUES ($1::uuid,'PENDING') RETURNING *", [id]);
      await client.query("UPDATE experience_support_payout_statements SET status='COMMANDED',version=version+1,updated_at=clock_timestamp() WHERE id=$1::uuid", [row.id]);
      return { command: commandFromRow(inserted.rows[0]!), transfer: transferFromRow(transfer.rows[0]!), replayed: false };
    });
  }

  /** Earlier in-flight Stripe outcomes can still arrive after the next month has started. */
  async listEarlierSendIds(payoutMonth: string, after: string | null, now: Date): Promise<readonly string[]> {
    const month = validMonth(payoutMonth);
    if (after !== null && !UUID_V4.test(after)) throw new StoreValidationError("The send cursor is invalid.");
    const rows = await this.#pool.query<DbRow>(
      `SELECT c.id::text AS id
         FROM experience_support_payout_commands c
         JOIN experience_support_payout_transfers t ON t.command_id=c.id
        WHERE c.payout_month < $1::date AND ($2::uuid IS NULL OR c.id > $2::uuid)
          AND (t.status IN ('SUBMITTING','RESULT_UNKNOWN')
            OR (t.status='TRANSFERRED' AND (t.payout_status IS NULL OR t.payout_status IN ('SUBMITTING','RESULT_UNKNOWN','PENDING','IN_TRANSIT')
              OR (t.payout_status='PAID' AND (t.payout_arrived_at IS NULL OR t.payout_stripe_paid_at >= $3::timestamptz - INTERVAL '14 days')))))
        ORDER BY c.id LIMIT 20`, [month, after, now.toISOString()],
    );
    return rows.rows.map((row) => String(row.id));
  }

  /**
   * The immutable command, its current transfer state and the statement's current drift. This read never takes a send lease and is used before
   * every Stripe read as well as for old SUBMITTING/RESULT_UNKNOWN reconciliation.
   */
  async readSend(commandId: string, now: Date = new Date()): Promise<SupportPayoutSendState> {
    if (!UUID_V4.test(commandId)) throw new StoreValidationError("commandId is invalid.");
    return withTransaction(this.#pool, async (client) => {
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const command = await client.query<DbRow>(`SELECT ${COMMAND_COLUMNS} FROM experience_support_payout_commands WHERE id=$1::uuid`, [commandId.toLowerCase()]);
      if (!command.rows[0]) throw new StoreNotFoundError("support payout command");
      const transfer = await client.query<DbRow>("SELECT * FROM experience_support_payout_transfers WHERE command_id=$1::uuid", [commandId.toLowerCase()]);
      if (!transfer.rows[0]) throw new StoreNotFoundError("support payout transfer");
      const saved = commandFromRow(command.rows[0]);
      return { command: saved, transfer: transferFromRow(transfer.rows[0]), statement: await this.#statementWithDrift(client, saved.statementId, now) };
    });
  }

  /**
   * One sender takes a PENDING command: PENDING -> SUBMITTING, once. Two concurrent senders cannot both get it (null for the loser), and a command
   * that is SUBMITTING, TRANSFERRED, FAILED or RESULT_UNKNOWN is never taken again here (an unknown result is reconciled, not re-sent).
   */
  async beginSend(commandId: string): Promise<{ readonly command: SupportPayoutCommand; readonly transfer: SupportTransferRecord } | null> {
    if (!UUID_V4.test(commandId)) throw new StoreValidationError("commandId is invalid.");
    return withTransaction(this.#pool, async (client) => {
      const taken = await client.query<DbRow>(
        `UPDATE experience_support_payout_transfers SET status='SUBMITTING',attempts=attempts+1,version=version+1,updated_at=clock_timestamp()
          WHERE command_id=$1::uuid AND status='PENDING' RETURNING *`, [commandId.toLowerCase()],
      );
      if (!taken.rows[0]) return null;
      const command = await client.query<DbRow>(`SELECT ${COMMAND_COLUMNS} FROM experience_support_payout_commands WHERE id=$1::uuid`, [commandId.toLowerCase()]);
      return { command: commandFromRow(command.rows[0]!), transfer: transferFromRow(taken.rows[0]) };
    });
  }

  /** What Stripe answered to the Transfer: created (its ID), refused, or not known (a timeout: it may exist). Only a SUBMITTING row (or a reconciled unknown) takes it. */
  async recordTransfer(
    commandId: string,
    outcome: { readonly kind: "TRANSFERRED"; readonly stripeTransferRef: string; readonly transferredAtUtc: string }
      | { readonly kind: "FAILED"; readonly failureCode: string }
      | { readonly kind: "UNKNOWN" }
      /** The Stripe wrapper proved that this invocation made no create request. Only the exact SUBMITTING version may be released. */
      | { readonly kind: "NOT_SENT"; readonly expectedVersion: number },
  ): Promise<SupportTransferRecord> {
    if (!UUID_V4.test(commandId)) throw new StoreValidationError("commandId is invalid.");
    if (outcome.kind === "TRANSFERRED" && (!TRANSFER_REF.test(outcome.stripeTransferRef) || Number.isNaN(Date.parse(outcome.transferredAtUtc)))) throw new StoreValidationError("The transfer is invalid.");
    if (outcome.kind === "FAILED" && (outcome.failureCode.length < 1 || outcome.failureCode.length > 120)) throw new StoreValidationError("The failure code is invalid.");
    if (outcome.kind === "NOT_SENT" && (!Number.isSafeInteger(outcome.expectedVersion) || outcome.expectedVersion < 1)) throw new StoreValidationError("The transfer version is invalid.");
    const target = outcome.kind === "TRANSFERRED" ? "TRANSFERRED" : outcome.kind === "FAILED" ? "FAILED" : outcome.kind === "NOT_SENT" ? "PENDING" : "RESULT_UNKNOWN";
    return withTransaction(this.#pool, async (client) => {
      if (outcome.kind === "NOT_SENT") {
        const released = await client.query<DbRow>(
          `UPDATE experience_support_payout_transfers
              SET status='PENDING',version=version+1,updated_at=clock_timestamp()
            WHERE command_id=$1::uuid AND status='SUBMITTING' AND version=$2 RETURNING *`,
          [commandId.toLowerCase(), outcome.expectedVersion],
        );
        if (!released.rows[0]) throw new StoreConflictError("The transfer is not the authorized unsent version.");
        return transferFromRow(released.rows[0]);
      }
      const changed = await client.query<DbRow>(
        `UPDATE experience_support_payout_transfers
            SET status=$2,stripe_transfer_ref=$3,transferred_at=$4::timestamptz,failure_code=$5,version=version+1,updated_at=clock_timestamp()
          WHERE command_id=$1::uuid AND status IN ('SUBMITTING','RESULT_UNKNOWN') AND NOT ($2='RESULT_UNKNOWN' AND status='RESULT_UNKNOWN') RETURNING *`,
        [commandId.toLowerCase(), target, outcome.kind === "TRANSFERRED" ? outcome.stripeTransferRef : null, outcome.kind === "TRANSFERRED" ? outcome.transferredAtUtc : null,
          outcome.kind === "FAILED" ? outcome.failureCode : null],
      );
      if (!changed.rows[0]) {
        // The same answer again is the same state; anything else is a conflict.
        const current = await client.query<DbRow>("SELECT * FROM experience_support_payout_transfers WHERE command_id=$1::uuid", [commandId.toLowerCase()]);
        const row = current.rows[0];
        if (!row) throw new StoreNotFoundError("support payout transfer");
        if (row.status === target && (outcome.kind !== "TRANSFERRED" || row.stripe_transfer_ref === outcome.stripeTransferRef)) return transferFromRow(row);
        throw new StoreConflictError("The transfer is not awaiting this answer.");
      }
      return transferFromRow(changed.rows[0]);
    });
  }

  /**
   * An office-controlled retry after read-only reconciliation proved that an old RESULT_UNKNOWN has no Transfer. The immutable idempotency key
   * and the transfer version are both part of the authorization; SUBMITTING is deliberately not eligible.
   */
  async authorizeRetry(
    commandId: string,
    input: { readonly expectedVersion: number; readonly idempotencyKey: string; readonly confirmedNoTransfer: true },
  ): Promise<SupportTransferRecord> {
    if (!UUID_V4.test(commandId) || !Number.isSafeInteger(input?.expectedVersion) || input.expectedVersion < 1 || input.confirmedNoTransfer !== true) {
      throw new StoreValidationError("The retry authorization is invalid.");
    }
    return withTransaction(this.#pool, async (client) => {
      const changed = await client.query<DbRow>(
        `UPDATE experience_support_payout_transfers transfer
            SET status='PENDING',version=transfer.version+1,updated_at=clock_timestamp()
           FROM experience_support_payout_commands command
          WHERE transfer.command_id=$1::uuid AND command.id=transfer.command_id AND transfer.status='RESULT_UNKNOWN'
            AND transfer.version=$2 AND command.idempotency_key=$3
          RETURNING transfer.*`,
        [commandId.toLowerCase(), input.expectedVersion, input.idempotencyKey],
      );
      if (!changed.rows[0]) throw new StoreConflictError("The unknown transfer is not authorized for retry.");
      return transferFromRow(changed.rows[0]);
    });
  }

  /** Claims the one bank Payout execution before Stripe can be written. The key is derived from the immutable command and never changes. */
  async beginPayout(commandId: string, expectedVersion: number): Promise<SupportTransferRecord | null> {
    if (!UUID_V4.test(commandId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw new StoreValidationError("The payout claim is invalid.");
    const id = commandId.toLowerCase();
    const claimed = await this.#pool.query<DbRow>(
      `UPDATE experience_support_payout_transfers
          SET payout_status='SUBMITTING',payout_idempotency_key=$3,payout_claimed_at=clock_timestamp(),version=version+1,updated_at=clock_timestamp()
        WHERE command_id=$1::uuid AND status='TRANSFERRED' AND payout_status IS NULL AND version=$2 RETURNING *`,
      [id, expectedVersion, `experience-support-bank-payout:${id}`],
    );
    return claimed.rows[0] ? transferFromRow(claimed.rows[0]) : null;
  }

  /** Releases only an exact claim for which the Stripe wrapper proved it made no create request. */
  async releasePayoutClaim(commandId: string, expectedVersion: number): Promise<SupportTransferRecord> {
    if (!UUID_V4.test(commandId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw new StoreValidationError("The payout claim version is invalid.");
    const released = await this.#pool.query<DbRow>(
      `UPDATE experience_support_payout_transfers
          SET payout_status=NULL,payout_idempotency_key=NULL,payout_claimed_at=NULL,version=version+1,updated_at=clock_timestamp()
        WHERE command_id=$1::uuid AND status='TRANSFERRED' AND payout_status='SUBMITTING' AND payout_ref IS NULL AND version=$2 RETURNING *`,
      [commandId.toLowerCase(), expectedVersion],
    );
    if (!released.rows[0]) throw new StoreConflictError("The bank payout is not the authorized unsubmitted version.");
    return transferFromRow(released.rows[0]);
  }

  /** The create request may have reached Stripe. It is never retried; later runs reconcile metadata and then retrieve the one Payout. */
  async recordPayoutUnknown(commandId: string, expectedVersion: number): Promise<SupportTransferRecord> {
    if (!UUID_V4.test(commandId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw new StoreValidationError("The payout version is invalid.");
    const changed = await this.#pool.query<DbRow>(
      `UPDATE experience_support_payout_transfers SET payout_status='RESULT_UNKNOWN',version=version+1,updated_at=clock_timestamp()
        WHERE command_id=$1::uuid AND status='TRANSFERRED' AND payout_status='SUBMITTING' AND payout_ref IS NULL AND version=$2 RETURNING *`,
      [commandId.toLowerCase(), expectedVersion],
    );
    if (!changed.rows[0]) throw new StoreConflictError("The bank payout is not awaiting this unknown result.");
    return transferFromRow(changed.rows[0]);
  }

  /**
   * Records a server-authenticated Stripe retrieve with a version fence and one append-only evidence row. `PAID` is Stripe's expected bank
   * availability only. The independent `payoutArrivedAtUtc` is untouched. A fresh same-ID FAILED may follow PAID; a stale PAID cannot overwrite it.
   */
  async recordPayoutObservation(commandId: string, payout: {
    readonly expectedVersion: number;
    readonly payoutRef: string;
    readonly status: SupportStripePayoutStatus;
    readonly expectedArrivalAtUtc: string;
    readonly failureCode: string | null;
    readonly observedAtUtc: string;
  }): Promise<SupportTransferRecord> {
    const validStatus = ["PENDING", "IN_TRANSIT", "PAID", "FAILED", "CANCELED"].includes(payout.status);
    if (!UUID_V4.test(commandId) || !Number.isSafeInteger(payout.expectedVersion) || payout.expectedVersion < 1 || !PAYOUT_REF.test(payout.payoutRef)
      || !validStatus || Number.isNaN(Date.parse(payout.expectedArrivalAtUtc)) || Number.isNaN(Date.parse(payout.observedAtUtc))
      || ((payout.status === "FAILED") !== (payout.failureCode !== null))
      || (payout.failureCode !== null && (payout.failureCode.length < 1 || payout.failureCode.length > 120))) {
      throw new StoreValidationError("The payout observation is invalid.");
    }
    return withTransaction(this.#pool, async (client) => {
      const locked = await client.query<DbRow>("SELECT * FROM experience_support_payout_transfers WHERE command_id=$1::uuid FOR UPDATE", [commandId.toLowerCase()]);
      const current = locked.rows[0];
      if (!current) throw new StoreNotFoundError("support payout transfer");
      if (num(current.version, "version") !== payout.expectedVersion) throw new StoreConflictError("The payout observation is stale.");
      if (current.payout_ref === payout.payoutRef && current.payout_status === payout.status
        && (current.payout_expected_arrival_at === null ? null : isoValue(current, "payout_expected_arrival_at")) === payout.expectedArrivalAtUtc
        && (typeof current.payout_failure_code === "string" ? current.payout_failure_code : null) === payout.failureCode) return transferFromRow(current);
      const changed = await client.query<DbRow>(
        `UPDATE experience_support_payout_transfers
            SET payout_ref=$2,payout_status=$3,payout_expected_arrival_at=$4::timestamptz,payout_failure_code=$5,
                payout_stripe_paid_at=CASE WHEN $3='PAID' THEN COALESCE(payout_stripe_paid_at,$6::timestamptz) ELSE payout_stripe_paid_at END,
                version=version+1,updated_at=clock_timestamp()
          WHERE command_id=$1::uuid AND status='TRANSFERRED' AND version=$7 RETURNING *`,
        [commandId.toLowerCase(), payout.payoutRef, payout.status, payout.expectedArrivalAtUtc, payout.failureCode, payout.observedAtUtc, payout.expectedVersion],
      );
      if (!changed.rows[0]) throw new StoreConflictError("The payout observation is stale.");
      await client.query(
        `INSERT INTO experience_support_payout_events
           (id,command_id,payout_ref,kind,payout_status,observed_at,expected_arrival_at,failure_code)
         VALUES ($1::uuid,$2::uuid,$3,'STRIPE_STATE',$4,$5::timestamptz,$6::timestamptz,$7)`,
        [randomUUID(), commandId.toLowerCase(), payout.payoutRef, payout.status, payout.observedAtUtc, payout.expectedArrivalAtUtc, payout.failureCode],
      );
      return transferFromRow(changed.rows[0]);
    });
  }

  /** Durable root operation for a separately authenticated office entry path. Raw evidence is private and never included in host projections. */
  async confirmPayoutArrival(actor: SupportActor, commandId: string, input: {
    readonly expectedVersion: number;
    readonly payoutRef: string;
    readonly arrivedAtUtc: string;
    readonly evidenceReference: string;
  }): Promise<SupportTransferRecord> {
    const adminId = actor?.nihoUserId;
    const evidence = input?.evidenceReference;
    if (typeof adminId !== "string" || adminId.trim() !== adminId || adminId.length < 1 || adminId.length > 256
      || !UUID_V4.test(commandId) || !Number.isSafeInteger(input?.expectedVersion) || input.expectedVersion < 1 || !PAYOUT_REF.test(input?.payoutRef ?? "")
      || Number.isNaN(Date.parse(input?.arrivedAtUtc ?? "")) || typeof evidence !== "string" || evidence.trim() !== evidence || evidence.length < 1 || evidence.length > 500) {
      throw new StoreValidationError("The bank arrival confirmation is invalid.");
    }
    return withTransaction(this.#pool, async (client) => {
      const changed = await client.query<DbRow>(
        `UPDATE experience_support_payout_transfers
            SET payout_arrived_at=$4::timestamptz,version=version+1,updated_at=clock_timestamp()
          WHERE command_id=$1::uuid AND status='TRANSFERRED' AND payout_status='PAID' AND payout_ref=$2 AND payout_arrived_at IS NULL AND version=$3
          RETURNING *`,
        [commandId.toLowerCase(), input.payoutRef, input.expectedVersion, input.arrivedAtUtc],
      );
      if (!changed.rows[0]) throw new StoreConflictError("The bank arrival confirmation is stale or the Stripe payout is not paid.");
      await client.query(
        `INSERT INTO experience_support_payout_events
           (id,command_id,payout_ref,kind,observed_at,arrived_at,evidence_reference,recorded_by)
         VALUES ($1::uuid,$2::uuid,$3,'OFFICE_ARRIVAL',$4::timestamptz,$4::timestamptz,$5,$6)`,
        [randomUUID(), commandId.toLowerCase(), input.payoutRef, input.arrivedAtUtc, evidence, adminId],
      );
      return transferFromRow(changed.rows[0]);
    });
  }

  async #lines(client: Pick<PoolClient, "query">, statementId: string): Promise<SupportPayoutLineRecord[]> {
    const lines = await client.query<DbRow>(
      `SELECT b.public_booking_id::text AS public_booking_id, to_char(l.local_date,'YYYY-MM-DD') AS local_date, l.captured_amount, l.refunded_amount, l.disputed_amount,
              l.confirmed_amount, l.niho_amount, l.host_amount
         FROM experience_support_payout_lines l JOIN bookings b ON b.provider_id = l.provider_id AND b.id = l.booking_id
        WHERE l.statement_id = $1::uuid ORDER BY l.local_date, b.id`, [statementId],
    );
    return lines.rows.map((row) => ({
      publicBookingId: String(row.public_booking_id), localDate: String(row.local_date), capturedYen: num(row.captured_amount, "captured_amount"),
      refundedYen: num(row.refunded_amount, "refunded_amount"), lostDisputeYen: num(row.disputed_amount, "disputed_amount"), confirmedYen: num(row.confirmed_amount, "confirmed_amount"),
      nihoYen: num(row.niho_amount, "niho_amount"), hostYen: num(row.host_amount, "host_amount"),
    }));
  }

  async #statement(client: Pick<PoolClient, "query">, id: string, drift: readonly string[]): Promise<SupportPayoutStatement> {
    const row = await client.query<DbRow>(`SELECT ${STATEMENT_COLUMNS} FROM experience_support_payout_statements WHERE id = $1::uuid`, [id]);
    if (!row.rows[0]) throw new StoreNotFoundError("support payout statement");
    return { ...statementFromRow(row.rows[0]), lines: await this.#lines(client, id), drift };
  }

  async #statementWithDrift(client: Pick<PoolClient, "query">, id: string, now: Date): Promise<SupportPayoutStatement> {
    const statement = await this.#statement(client, id, []);
    if (statement.status !== "COMMANDED") return statement;
    const { facts, localDates, publicIds } = await monthFacts(client, statement.providerId, statement.payoutMonth);
    const current = monthStatement(facts, { exists: true, ready: true }, now);
    const byBooking = new Map(current.lines.map((line) => [publicIds.get(line.bookingId)!, line]));
    const frozenIds = new Set(statement.lines.map((line) => line.publicBookingId));
    const drift = new Set<string>();
    for (const line of statement.lines) {
      const refreshed = byBooking.get(line.publicBookingId);
      if (!refreshed || localDates.get(refreshed.bookingId) !== line.localDate || refreshed.capturedYen !== line.capturedYen
        || refreshed.hostYen !== line.hostYen || refreshed.refundedYen !== line.refundedYen || refreshed.lostDisputeYen !== line.lostDisputeYen) {
        drift.add(line.publicBookingId);
      }
    }
    for (const publicBookingId of byBooking.keys()) if (!frozenIds.has(publicBookingId)) drift.add(publicBookingId);
    return { ...statement, drift: [...drift].sort() };
  }

  async #adminBookings(client: Pick<PoolClient, "query">, providerId: string, month: string, now: Date): Promise<AdminSupportPayoutBooking[]> {
    const { facts, localDates, publicIds } = await monthFacts(client, providerId, month);
    return facts.map((facts) => {
      const result = bookingLine(facts, now);
      return {
        publicBookingId: publicIds.get(facts.bookingId)!, localDate: localDates.get(facts.bookingId)!, bookingStatus: facts.status,
        payoutStatus: result.exceptions.length > 0 ? "NEEDS_ATTENTION" : result.line ? "INCLUDED" : "NOTHING_TO_PAY",
        exceptions: result.exceptions, capturedYen: facts.capturedYen, refundedYen: facts.refundedYen, lostDisputeYen: facts.lostDisputeYen,
        nihoYen: result.line?.nihoYen ?? null, hostYen: result.line?.hostYen ?? null,
      };
    });
  }
}
