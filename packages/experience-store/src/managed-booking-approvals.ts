import { APPROVAL_PAYMENT_WINDOW_SECONDS } from "@niho-experience/experience-domain";
import type { Pool, PoolClient } from "pg";
import { StoreConflictError, StoreNotFoundError, StoreValidationError } from "./errors.ts";
import { lockProviderInventory } from "./inventory.ts";
import { enqueueCalendarRecalculation } from "./inventory-outbox.ts";
import {
  enqueueManagedRequestDeclined,
  lockManagedRequestExpiry,
  rescheduleManagedRequestExpiry,
} from "./managed-booking-mail.ts";
import { bookingFromRow, isoValue, type DbRow } from "./rows.ts";
import { isNihoPlatformApprovalSale } from "./sales-kind.ts";
import { withTransaction } from "./transaction.ts";
import type { BookingRecord, PublicationAdminDraftActor } from "./types.ts";
import { assertStoreIdentifier } from "./validation.ts";

export { APPROVAL_PAYMENT_WINDOW_SECONDS };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type ManagedBookingApprovalPlan = "MANAGED_20" | "NIHO_SUPPORT_15";

// The plan scope is server-selected. Keep it in every list and locked mutation so a public booking UUID never selects the other plan.
const approvalScopeSql = (planParam: string) => `(b.seller_snapshot->>'acceptanceMode'='APPROVAL'
  AND b.seller_snapshot->>'chargeMode'='PLATFORM' AND b.seller_snapshot->>'salesPlan'=${planParam}
  AND ((${planParam}='MANAGED_20' AND COALESCE(b.seller_snapshot->>'sellerParty','NIHO')='NIHO'
        AND COALESCE(b.seller_snapshot->>'feeBasisPoints','2000')='2000')
    OR (${planParam}='NIHO_SUPPORT_15' AND b.seller_snapshot->>'sellerParty'='NIHO'
        AND b.seller_snapshot->>'feeBasisPoints'='1500')))`;

export interface ManagedBookingApprovalRequest {
  readonly publicBookingId: string;
  readonly status: "PENDING" | "APPROVED";
  readonly bookingStatus: BookingRecord["status"];
  readonly holdExpiresAtUtc: string;
  readonly holdActive: boolean;
  readonly experienceTitle: string;
  readonly localDate: string;
  readonly localStartTime: string;
  readonly adultCount: number;
  readonly childCount: number;
  readonly totalAmount: number;
  readonly currency: string;
  readonly guestName: string | null;
  readonly guestEmail: string | null;
  readonly createdAtUtc: string;
}

export interface ApprovedManagedBookingRequest {
  /** The booking as approved: `holdExpiresAtUtc` is the end of the payment window when this approval set it. */
  readonly booking: BookingRecord;
  readonly guestEmail: string | null;
  readonly checkoutSessionRef: string | null;
  /** True when this call lengthened the hold to the approval's payment window; false for a repeat of an earlier approval. */
  readonly holdExtended: boolean;
}

export interface ManagedBookingApprovalPage {
  readonly requests: readonly ManagedBookingApprovalRequest[];
  readonly page: number;
  readonly hasNext: boolean;
}

/** Called with the provider inventory lock before authorizing or attaching a new approval Checkout. */
export async function assertManagedBookingPublicationOpen(client: PoolClient, providerId: string, productId: string): Promise<void> {
  const open = await client.query(
    `SELECT 1 FROM experience_products p
       JOIN experience_product_publication_states s ON s.provider_id=p.provider_id AND s.product_id=p.id
      WHERE p.provider_id=$1 AND p.id=$2 AND p.status='PUBLISHED' AND s.booking_publication_id IS NOT NULL
        AND s.self_stopped_at IS NULL AND s.operations_suspended_at IS NULL AND s.owner_resume_required=false
      FOR SHARE OF p,s`, [providerId, productId],
  );
  if (open.rowCount !== 1) throw new StoreConflictError("The listing is not open for new payments.");
}

/**
 * The end of the hold once this approval decides it: a day from now, but not past the start less the booking cutoff of the
 * occurrence, and never earlier than the hold it already has (so a request approved near its start keeps what it had). `$secondsParam`
 * is the placeholder of the window's length in seconds.
 */
function nextHoldSql(secondsParam: string): string {
  return `GREATEST(b.hold_expires_at, LEAST(clock_timestamp() + make_interval(secs => ${secondsParam}::double precision),
            (b.occurrence_snapshot->>'startUtc')::timestamptz - make_interval(mins => COALESCE(
              (SELECT o.booking_cutoff_minutes FROM schedule_occurrences o
                WHERE o.provider_id=b.provider_id AND o.occurrence_id=b.occurrence_id), 0))))`;
}

function requestId(value: string): void {
  if (typeof value !== "string" || !UUID.test(value)) throw new StoreValidationError("publicBookingId must be a UUID.");
}

function approvalSnapshot(row: DbRow, plan: ManagedBookingApprovalPlan): Record<string, unknown> {
  const raw = row.seller_snapshot;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new StoreConflictError("The booking is not a managed approval request.");
  }
  const seller = raw as Record<string, unknown>;
  if (seller.salesPlan !== plan || !isNihoPlatformApprovalSale(seller)) {
    throw new StoreConflictError("The booking is not a managed approval request.");
  }
  return seller as Record<string, unknown>;
}

/** Admin-only request-to-book decisions. Stripe creation stays in the authenticated HTTP boundary. */
export class ManagedBookingApprovalRepository {
  readonly #pool: Pool;
  readonly #plan: ManagedBookingApprovalPlan;
  constructor(pool: Pool, plan: ManagedBookingApprovalPlan = "MANAGED_20") { this.#pool = pool; this.#plan = plan; }

  async listPending(actor: PublicationAdminDraftActor, page = 1, limit = 100): Promise<ManagedBookingApprovalPage> {
    assertStoreIdentifier(actor?.actorId, "actor.actorId");
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new StoreValidationError("limit must be from 1 to 100.");
    if (!Number.isInteger(page) || page < 1 || page > 999_999) throw new StoreValidationError("page is out of range.");
    const rows = await this.#pool.query<DbRow>(
      `SELECT b.public_booking_id::text AS public_booking_id,b.status AS booking_status,b.hold_expires_at,g.approval_status,
              b.hold_expires_at > clock_timestamp() AS hold_active,b.occurrence_snapshot,b.pricing_snapshot,
              b.created_at,p.public_title,g.guest_name,g.guest_email,g.adult_count,g.child_count
         FROM booking_guests g
         JOIN bookings b ON b.provider_id=g.provider_id AND b.id=g.booking_id
         JOIN experience_products p ON p.provider_id=b.provider_id AND p.id=b.product_id
        WHERE g.approval_status IN ('PENDING','APPROVED') AND b.status='HOLD'
          AND b.hold_expires_at > clock_timestamp()
          AND ${approvalScopeSql("$3")}
        ORDER BY b.created_at,b.public_booking_id LIMIT $1 OFFSET $2`,
      [limit + 1, (page - 1) * limit, this.#plan],
    );
    const requests = rows.rows.slice(0, limit).map((row): ManagedBookingApprovalRequest => {
      const occurrence = row.occurrence_snapshot as Record<string, unknown>;
      const pricing = row.pricing_snapshot as Record<string, unknown>;
      return {
        publicBookingId: String(row.public_booking_id), status: String(row.approval_status) as "PENDING" | "APPROVED",
        bookingStatus: String(row.booking_status) as BookingRecord["status"],
        holdExpiresAtUtc: isoValue(row, "hold_expires_at"), holdActive: row.hold_active === true,
        experienceTitle: String(row.public_title), localDate: String(occurrence.localDate),
        localStartTime: String(occurrence.localStartTime), adultCount: Number(row.adult_count), childCount: Number(row.child_count),
        totalAmount: Number(pricing.totalAmount), currency: String(pricing.currency),
        guestName: row.guest_name === null ? null : String(row.guest_name),
        guestEmail: row.guest_email === null ? null : String(row.guest_email),
        createdAtUtc: isoValue(row, "created_at"),
      };
    });
    return { requests, page, hasNext: rows.rows.length > limit };
  }

  async approve(actor: PublicationAdminDraftActor, publicBookingId: string): Promise<ApprovedManagedBookingRequest> {
    assertStoreIdentifier(actor?.actorId, "actor.actorId"); requestId(publicBookingId);
    const located = await this.#pool.query<DbRow>(
      `SELECT b.provider_id FROM bookings b WHERE b.public_booking_id=$1::uuid AND ${approvalScopeSql("$2")}`,
      [publicBookingId, this.#plan],
    );
    if (!located.rows[0]) throw new StoreNotFoundError("approval request");
    const providerId = String(located.rows[0].provider_id);
    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, providerId);
      const found = await client.query<DbRow>(
        `SELECT b.id,b.public_booking_id::text AS public_booking_id,b.provider_id,b.product_id,b.occurrence_id,
                b.status,b.seats,b.idempotency_key,b.hold_expires_at,b.occurrence_snapshot,b.pricing_snapshot,
                b.seller_snapshot,b.stripe_payment_ref,b.created_at,b.confirmed_at,
                g.approval_status,g.approval_decided_by_admin_actor_id,
                g.guest_email,g.checkout_session_ref,b.hold_expires_at > clock_timestamp() AS hold_active,
                g.approval_status='PENDING' AND ${nextHoldSql("$4")} > b.hold_expires_at AS will_extend_hold,
                -- Stripe needs a 30-minute minimum expiry: judged against the hold this approval will leave (a first approval
                -- lengthens it), so a request answered in its last minutes can still be paid, while one with no time left cannot.
                (CASE WHEN g.approval_status='PENDING' THEN ${nextHoldSql("$4")} ELSE b.hold_expires_at END)
                  > clock_timestamp() + interval '32 minutes' AS checkout_window_open
           FROM bookings b JOIN booking_guests g ON g.provider_id=b.provider_id AND g.booking_id=b.id
          WHERE b.provider_id=$1 AND b.public_booking_id=$2::uuid AND ${approvalScopeSql("$3")} FOR UPDATE OF b,g`,
        [providerId, publicBookingId, this.#plan, APPROVAL_PAYMENT_WINDOW_SECONDS],
      );
      const row = found.rows[0]; if (!row) throw new StoreNotFoundError("approval request");
      const seller = approvalSnapshot(row, this.#plan);
      if (row.approval_status === "DECLINED") throw new StoreConflictError("The request was already declined.");
      if (row.approval_status !== "PENDING" && row.approval_status !== "APPROVED") throw new StoreConflictError("The request has no approval state.");
      if (row.status !== "HOLD" || row.hold_active !== true) throw new StoreConflictError("The request hold has expired.");
      // Stripe needs a 30-minute minimum expiry; reserve the adapter's margin and time to create the Session.
      if (row.checkout_session_ref === null && row.checkout_window_open !== true) {
        throw new StoreConflictError("The request is too close to expiry to create a payment link.");
      }
      const plan = await client.query<DbRow>(
        `SELECT current_revision,phase FROM experience_product_sales_plan_states
          WHERE provider_id=$1 AND product_id=$2 FOR SHARE`, [providerId, row.product_id],
      );
      if (plan.rows[0]?.phase !== "ACTIVE" || Number(plan.rows[0]?.current_revision) !== seller.salesPlanRevision) {
        throw new StoreConflictError("The request sales plan is no longer active.");
      }
      if (row.checkout_session_ref === null) await assertManagedBookingPublicationOpen(client, providerId, String(row.product_id));
      let holdExpiresAt = row.hold_expires_at;
      let holdExtended = false;
      if (row.approval_status === "PENDING") {
        await client.query(
          `UPDATE booking_guests SET approval_status='APPROVED',
              approval_decided_by_admin_actor_id=$3,approval_decided_at=clock_timestamp()
            WHERE provider_id=$1 AND booking_id=$2 AND approval_status='PENDING'`,
          [providerId, row.id, actor.actorId],
        );
        if (row.will_extend_hold === true) {
          // The approval is the one place a hold is lengthened (#888): the same row keeps the same seats, so nothing is released
          // or taken twice. The trigger lets this one row's live hold grow under the setting, and refuses anything else.
          // The mail claim uses SKIP LOCKED: if this approval wins the expiry row, the job waits for its new due time; if the job
          // claimed it after the old deadline first, the guarded hold update below rejects this approval after it gets the lock.
          await lockManagedRequestExpiry(client, { providerId, publicBookingId });
          await client.query("SELECT set_config('experience.hold_extension', $1, true)", [String(row.id)]);
          let extended: { readonly rows: readonly DbRow[] };
          try {
            extended = await client.query<DbRow>(
              `UPDATE bookings b SET hold_expires_at=${nextHoldSql("$3")}, updated_at=clock_timestamp()
                WHERE b.provider_id=$1 AND b.id=$2 AND b.status='HOLD' AND b.hold_expires_at > clock_timestamp()
                  AND ${nextHoldSql("$3")} > b.hold_expires_at
            RETURNING b.hold_expires_at`,
              [providerId, row.id, APPROVAL_PAYMENT_WINDOW_SECONDS],
            );
          } catch (error) {
            // The WHERE above and the snapshot trigger (0111) each read clock_timestamp(): a hold that lapses between the two reads
            // passes the WHERE and is then refused by the trigger as a lapsed hold. That is this approval arriving at the old end,
            // the same answer as the WHERE matching nothing (the transaction is rolled back either way).
            if ((error as { code?: string }).code === "23514") throw new StoreConflictError("The request hold has expired.");
            throw error;
          }
          await client.query("SELECT set_config('experience.hold_extension', '', true)");
          const lengthened = extended.rows[0];
          if (!lengthened) throw new StoreConflictError("The request hold has expired.");
          holdExpiresAt = lengthened.hold_expires_at;
          holdExtended = true;
          const holdExpiresAtUtc = isoValue({ hold_expires_at: holdExpiresAt } as DbRow, "hold_expires_at");
          // What was to happen at the old end happens at the new one: the calendar's release, and the "request expired" mail.
          await enqueueCalendarRecalculation(client, {
            providerId, aggregateType: "schedule_occurrence", aggregateId: String(row.occurrence_id),
            cause: "booking_hold_expired", availableAtUtc: holdExpiresAtUtc,
          });
          await rescheduleManagedRequestExpiry(client, { providerId, publicBookingId }, holdExpiresAtUtc);
        }
      }
      return {
        booking: bookingFromRow({ ...row, hold_expires_at: holdExpiresAt }),
        guestEmail: row.guest_email === null ? null : String(row.guest_email),
        checkoutSessionRef: row.checkout_session_ref === null ? null : String(row.checkout_session_ref),
        holdExtended,
      };
    });
  }

  async decline(actor: PublicationAdminDraftActor, publicBookingId: string): Promise<void> {
    assertStoreIdentifier(actor?.actorId, "actor.actorId"); requestId(publicBookingId);
    const located = await this.#pool.query<DbRow>(
      `SELECT b.provider_id FROM bookings b WHERE b.public_booking_id=$1::uuid AND ${approvalScopeSql("$2")}`,
      [publicBookingId, this.#plan],
    );
    if (!located.rows[0]) throw new StoreNotFoundError("approval request");
    const providerId = String(located.rows[0].provider_id);
    await withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, providerId);
      const found = await client.query<DbRow>(
        `SELECT b.id,b.status,b.occurrence_id,b.seller_snapshot,g.approval_status,g.checkout_session_ref
           FROM bookings b JOIN booking_guests g ON g.provider_id=b.provider_id AND g.booking_id=b.id
          WHERE b.provider_id=$1 AND b.public_booking_id=$2::uuid AND ${approvalScopeSql("$3")} FOR UPDATE OF b,g`,
        [providerId, publicBookingId, this.#plan],
      );
      const row = found.rows[0]; if (!row) throw new StoreNotFoundError("approval request");
      approvalSnapshot(row, this.#plan);
      if (row.approval_status !== "PENDING" || row.checkout_session_ref !== null) {
        throw new StoreConflictError("Only a pending request can be declined.");
      }
      if (row.status !== "HOLD" && row.status !== "EXPIRED") throw new StoreConflictError("The request can no longer be declined.");
      await client.query(
        `UPDATE booking_guests SET approval_status='DECLINED',
            approval_decided_by_admin_actor_id=$3,approval_decided_at=clock_timestamp()
          WHERE provider_id=$1 AND booking_id=$2 AND approval_status='PENDING'`,
        [providerId, row.id, actor.actorId],
      );
      await enqueueManagedRequestDeclined(client, { providerId, publicBookingId });
      if (row.status === "HOLD") {
        await client.query("UPDATE bookings SET status='EXPIRED',updated_at=clock_timestamp() WHERE provider_id=$1 AND id=$2", [providerId, row.id]);
        await enqueueCalendarRecalculation(client, {
          providerId, aggregateType: "schedule_occurrence", aggregateId: String(row.occurrence_id), cause: "booking_hold_released",
        });
      }
    });
  }
}
