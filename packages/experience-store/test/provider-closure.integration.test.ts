import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import type { Pool } from "pg";
import { StoreAccessDeniedError } from "../src/errors.ts";
import { PROVIDER_CLOSURE_BLOCKERS, ProviderClosureRepository } from "../src/provider-closure.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";

/** What stands in the way of closing a host (#942). Synthetic data only. */
const databaseUrl = process.env.TEST_DATABASE_URL;
const PROVIDER = "synthetic-closure-provider";
const OTHER = "synthetic-other-provider";
const OWNER = `hst_${"a1".repeat(16)}`;
const COHOST = `hst_${"a2".repeat(16)}`;
const OTHER_OWNER = `hst_${"a3".repeat(16)}`;
const PRODUCT = "closure-product";

const AGENT_SELLER = { chargeMode: "PLATFORM", salesPlan: "SUPPORTED_15", sellerParty: "PROVIDER", feeBasisPoints: 1500 };
const DIRECT_SELLER = { chargeMode: "CONNECT_DIRECT" };

async function seedProvider(pool: Pool, providerId: string, owner: string) {
  await pool.query("INSERT INTO experience_providers (id) VALUES ($1)", [providerId]);
  await pool.query(
    `INSERT INTO experience_products (provider_id,id,slug,status,public_title,currency,unit_amount,cancellation_terms_ref,
       seller_niho_account_ref,stripe_connect_account_ref,seller_display_name)
     VALUES ($1,$2,$2,'PUBLISHED','Synthetic experience','JPY',10000,'terms','seller','acct_x','Synthetic Seller')`,
    [providerId, PRODUCT],
  );
  await pool.query(
    `INSERT INTO schedule_rules (provider_id,id,product_id,time_zone,starts_on,local_start_time,duration_minutes,capacity,
       booking_cutoff_minutes,busy_buffer_before_minutes,busy_buffer_after_minutes,recurrence)
     VALUES ($1,$2,$3,'Asia/Tokyo',current_date-30,'10:00',90,6,60,0,0,'{"kind":"DAILY"}')`,
    [providerId, `rule-${PRODUCT}`, PRODUCT],
  );
  await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ($1,$2,'OWNER',true)", [providerId, owner]);
}

async function seedOccurrence(pool: Pool, providerId: string, occurrenceId: string, daysAhead: number) {
  await pool.query(
    `INSERT INTO schedule_occurrences (provider_id,occurrence_id,product_id,rule_id,source_local_date,local_date,local_start_time,time_zone,
       start_at,end_at,duration_minutes,capacity,booking_cutoff_minutes,busy_buffer_before_minutes,busy_buffer_after_minutes,status,rescheduled,schedule_rule_version)
     VALUES ($1,$2,$3,$4,current_date+$5::int,current_date+$5::int,'10:00','Asia/Tokyo',
       (current_date+$5::int+time '10:00') AT TIME ZONE 'Asia/Tokyo',(current_date+$5::int+time '11:30') AT TIME ZONE 'Asia/Tokyo',90,6,60,0,0,'OPEN',false,1)`,
    [providerId, occurrenceId, PRODUCT, `rule-${PRODUCT}`, daysAhead],
  );
}

interface BookingSeed {
  readonly status: "HOLD" | "CONFIRMED" | "EXPIRED" | "CANCELLED" | "PAYMENT_REVIEW";
  readonly occurrenceId: string;
  readonly holdExpiresIn?: string;
  readonly seller?: Record<string, unknown>;
  readonly paymentRef?: string;
  readonly approval?: "PENDING" | null;
  readonly checkoutSession?: string;
}

async function seedBooking(pool: Pool, providerId: string, seed: BookingSeed): Promise<string> {
  const publicId = randomUUID();
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO bookings (public_booking_id,provider_id,product_id,occurrence_id,status,seats,idempotency_key,hold_expires_at,
       occurrence_snapshot,pricing_snapshot,seller_snapshot,stripe_payment_ref,confirmed_at,created_at)
     VALUES ($1,$2,$3,$4,$5,1,$6,clock_timestamp()+$7::interval,
       (SELECT jsonb_build_object('localDate', local_date::text,
                                  'startUtc', to_char(start_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                                  'endUtc', to_char(end_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
          FROM schedule_occurrences WHERE provider_id=$2 AND occurrence_id=$4),
       '{}',$8::jsonb,$9,CASE WHEN $5='CONFIRMED' THEN clock_timestamp() END,clock_timestamp()+$7::interval-interval '1 hour') RETURNING id::text AS id`,
    [publicId, providerId, PRODUCT, seed.occurrenceId, seed.status, `key-${publicId}`, seed.holdExpiresIn ?? "23 hours", JSON.stringify(seed.seller ?? DIRECT_SELLER), seed.paymentRef ?? null],
  );
  const bookingId = inserted.rows[0]!.id;
  await pool.query(
    `INSERT INTO booking_guests (provider_id,booking_id,guest_name,guest_email,guest_email_key,guest_language,answers,adult_count,child_count,
       terms_consent_version,client_request_key,request_fingerprint,utm,approval_status,checkout_session_ref)
     VALUES ($1,$2,'Synthetic Guest','guest@example.test','guest@example.test','EN','[]',1,0,'v1',$3,$4,'{}',$5,$6)`,
    [providerId, bookingId, `request-key-${publicId}`, "a".repeat(64), seed.approval ?? null, seed.checkoutSession ?? null],
  );
  return bookingId;
}

async function capture(pool: Pool, providerId: string, bookingId: string, paymentRef: string) {
  await pool.query(
    `INSERT INTO stripe_webhook_events (event_id,provider_id,event_type,booking_id,occurred_at,outcome)
     VALUES ($1,$2,'checkout.session.completed',$3::bigint,clock_timestamp(),'CONFIRMED')`,
    [`evt_${bookingId}`, providerId, bookingId],
  );
  await pool.query(
    `INSERT INTO payment_ledger_entries (provider_id,entry_id,booking_id,kind,amount,currency,occurred_at,stripe_payment_ref,stripe_event_id)
     VALUES ($1,$2,$3::bigint,'PAYMENT_CAPTURED',10000,'JPY',clock_timestamp(),$4,$5)`,
    [providerId, `capture-${bookingId}`, bookingId, paymentRef, `evt_${bookingId}`],
  );
}

const MANAGED_SELLER = { chargeMode: "PLATFORM", salesPlan: "MANAGED_20", sellerParty: "NIHO", feeBasisPoints: 2000 };

async function setUpHost(pool: Pool) {
  await pool.query("INSERT INTO host_accounts (id,email,email_key,status,created_at,updated_at) VALUES ($1,$2,$2,'ACTIVE',clock_timestamp(),clock_timestamp())", [OWNER, `${OWNER}@example.test`]);
  await seedProvider(pool, PROVIDER, OWNER);
  await seedOccurrence(pool, PROVIDER, "occ-past", -3);
}

async function refundInFull(pool: Pool, providerId: string, bookingId: string, paymentRef: string) {
  await pool.query(
    `INSERT INTO booking_refunds (id,provider_id,booking_id,command_id,kind,amount,currency,refund_application_fee,requested_by,stripe_payment_ref,status,stripe_refund_ref,settled_at)
     VALUES ($1,$2,$3::bigint,$4,'FULL',10000,'JPY',true,'SUPPORT',$5,'SUCCEEDED',$6,clock_timestamp())`,
    [randomUUID(), providerId, bookingId, randomUUID(), paymentRef, `re_${bookingId}`],
  );
}

async function settlementCommand(pool: Pool, bookingId: string, status: string, createdAgo: string) {
  await pool.query(
    `INSERT INTO experience_settlement_commands (command_id,provider_id,booking_id,action,request_fingerprint,amount,currency,destination_account_ref,transfer_group,status,created_at)
     VALUES ($1,$2,$3::bigint,'PROCESSING_COST_COMPENSATION',$4,120,'JPY','acct_synthetic01',$5,$6,clock_timestamp()-$7::interval)`,
    [randomUUID(), PROVIDER, bookingId, "c".repeat(64), `niho-experience-settlement:${bookingId}`, status, createdAgo],
  );
}

describe("What stands in the way of closing a host (#942)", { skip: databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false }, () => {
  it("is empty for a host with nothing open, and only its current OWNER may read it", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "provider_closure_empty");
    try {
      for (const id of [OWNER, COHOST, OTHER_OWNER]) {
        await db.pool.query("INSERT INTO host_accounts (id,email,email_key,status,created_at,updated_at) VALUES ($1,$2,$2,'ACTIVE',clock_timestamp(),clock_timestamp())", [id, `${id}@example.test`]);
      }
      await seedProvider(db.pool, PROVIDER, OWNER);
      await seedProvider(db.pool, OTHER, OTHER_OWNER);
      await db.pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ($1,$2,'COHOST',true)", [PROVIDER, COHOST]);
      await seedOccurrence(db.pool, PROVIDER, "occ-past", -3);
      // A booking that is over and was paid directly to the host leaves nothing to settle here.
      await seedBooking(db.pool, PROVIDER, { status: "CONFIRMED", occurrenceId: "occ-past", paymentRef: "pi_direct_past" });

      const repository = new ProviderClosureRepository(db.pool);
      const check = await repository.closureBlockers({ providerId: PROVIDER, hostAccountId: OWNER });
      assert.deepEqual(check.blockers, []);
      assert.equal(check.providerId, PROVIDER);
      assert.match(check.checkedAtUtc, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

      await assert.rejects(repository.closureBlockers({ providerId: PROVIDER, hostAccountId: COHOST }), StoreAccessDeniedError);
      await assert.rejects(repository.closureBlockers({ providerId: PROVIDER, hostAccountId: OTHER_OWNER }), StoreAccessDeniedError);
      await db.pool.query("UPDATE host_accounts SET status='SUSPENDED',suspended_at=clock_timestamp() WHERE id=$1", [OWNER]);
      await assert.rejects(repository.closureBlockers({ providerId: PROVIDER, hostAccountId: OWNER }), StoreAccessDeniedError);
    } finally {
      await db.dispose();
    }
  });

  it("counts every open booking, request, payout and queued notice of this host only, and leans to 'not yet' when the outcome is unknown", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "provider_closure_blockers");
    try {
      for (const id of [OWNER, OTHER_OWNER]) {
        await db.pool.query("INSERT INTO host_accounts (id,email,email_key,status,created_at,updated_at) VALUES ($1,$2,$2,'ACTIVE',clock_timestamp(),clock_timestamp())", [id, `${id}@example.test`]);
      }
      await seedProvider(db.pool, PROVIDER, OWNER);
      await seedProvider(db.pool, OTHER, OTHER_OWNER);
      for (const [provider, occurrence, days] of [[PROVIDER, "occ-future", 3], [PROVIDER, "occ-past", -3], [OTHER, "occ-future", 3]] as const) {
        await seedOccurrence(db.pool, provider, occurrence, days);
      }
      const repository = new ProviderClosureRepository(db.pool);
      const kinds = async () => (await repository.closureBlockers({ providerId: PROVIDER, hostAccountId: OWNER })).blockers.map(({ kind, count }) => [kind, count]);

      // Another host's open booking is not this host's.
      await seedBooking(db.pool, OTHER, { status: "CONFIRMED", occurrenceId: "occ-future", paymentRef: "pi_other" });
      assert.deepEqual(await kinds(), []);

      await seedBooking(db.pool, PROVIDER, { status: "CONFIRMED", occurrenceId: "occ-future", paymentRef: "pi_future" });
      // A lapsed hold is still HOLD until the sweep, and a late payment could confirm it.
      await seedBooking(db.pool, PROVIDER, { status: "HOLD", occurrenceId: "occ-future", holdExpiresIn: "-10 minutes" });
      // An expired checkout with no payment yet: a late webhook may still arrive within the grace.
      await seedBooking(db.pool, PROVIDER, { status: "EXPIRED", occurrenceId: "occ-future", holdExpiresIn: "-1 hour", checkoutSession: "cs_recent" });
      // Long past the grace, or never sent to Stripe: settled.
      await seedBooking(db.pool, PROVIDER, { status: "EXPIRED", occurrenceId: "occ-future", holdExpiresIn: "-4 days", checkoutSession: "cs_old" });
      await seedBooking(db.pool, PROVIDER, { status: "EXPIRED", occurrenceId: "occ-future", holdExpiresIn: "-1 hour" });
      await seedBooking(db.pool, PROVIDER, { status: "HOLD", occurrenceId: "occ-future", approval: "PENDING" });
      await seedBooking(db.pool, PROVIDER, { status: "PAYMENT_REVIEW", occurrenceId: "occ-past", paymentRef: "pi_review" });
      const asked = await seedBooking(db.pool, PROVIDER, { status: "CONFIRMED", occurrenceId: "occ-past", paymentRef: "pi_asked" });
      await db.pool.query("INSERT INTO booking_cancellation_requests (id,provider_id,booking_id,status) VALUES ($1,$2,$3::bigint,'OPEN')", [randomUUID(), PROVIDER, asked]);
      // Platform money captured and not paid out yet: no payout row counts as not settled.
      const sale = await seedBooking(db.pool, PROVIDER, { status: "CONFIRMED", occurrenceId: "occ-past", paymentRef: "pi_agent", seller: AGENT_SELLER });
      await capture(db.pool, PROVIDER, sale, "pi_agent");
      // A platform sale whose kind is not recognised is not known to be settled.
      const unknown = await seedBooking(db.pool, PROVIDER, { status: "CONFIRMED", occurrenceId: "occ-past", paymentRef: "pi_unknown", seller: { chargeMode: "PLATFORM" } });
      await capture(db.pool, PROVIDER, unknown, "pi_unknown");
      // Money paid straight to the host leaves nothing for NIHO to pay out.
      const direct = await seedBooking(db.pool, PROVIDER, { status: "CONFIRMED", occurrenceId: "occ-past", paymentRef: "pi_direct" });
      await capture(db.pool, PROVIDER, direct, "pi_direct");
      await db.pool.query(
        `INSERT INTO guest_question_threads (id,provider_id,guest_language,needs_reply,guest_name,guest_email,guest_email_key,client_request_key)
         VALUES ($1,$2,'EN',true,'Synthetic Guest','guest@example.test','guest@example.test',$3)`,
        [randomUUID(), PROVIDER, `question-${randomUUID()}`],
      );
      await db.pool.query("INSERT INTO experience_office_notices (provider_id,kind,payload,status) VALUES ($1,'FIRST_PAGE_PUBLISHED','{}','PENDING')", [PROVIDER]);

      const found = await kinds();
      assert.deepEqual(found, [
        ["UPCOMING_BOOKINGS", 1],
        ["HOLDS", 2],
        ["APPROVALS", 1],
        ["PAYMENT_REVIEWS", 1],
        ["CANCELLATION_REQUESTS", 1],
        ["PAYOUTS", 2],
        ["MESSAGES", 1],
        ["QUEUED", 1],
      ]);
      // Always in the screen's order.
      assert.deepEqual(found.map(([kind]) => kind), PROVIDER_CLOSURE_BLOCKERS.filter((kind) => found.some(([found]) => found === kind)));
      // A session that is under way still counts as upcoming: it ends later.
      await db.pool.query("UPDATE schedule_occurrences SET start_at=clock_timestamp()-interval '30 minutes',end_at=clock_timestamp()+interval '1 hour' WHERE provider_id=$1 AND occurrence_id='occ-future'", [PROVIDER]);
      assert.deepEqual((await kinds())[0], ["UPCOMING_BOOKINGS", 1]);
    } finally {
      await db.dispose();
    }
  });

  it("counts only the latest transfer command of a booking: a retry that succeeded leaves the earlier failure behind (#948 review)", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "provider_closure_command_retry");
    try {
      await setUpHost(db.pool);
      const repository = new ProviderClosureRepository(db.pool);
      const kinds = async () => (await repository.closureBlockers({ providerId: PROVIDER, hostAccountId: OWNER })).blockers.map(({ kind, count }) => [kind, count]);
      const booking = await seedBooking(db.pool, PROVIDER, { status: "CONFIRMED", occurrenceId: "occ-past", paymentRef: "pi_settled01" });
      await db.pool.query(
        `INSERT INTO experience_booking_settlements (provider_id,booking_id,snapshot_hash,stripe_account_ref,stripe_payment_ref,currency,gross_amount,
           fee_rate_basis_points,support_enabled,status,compensation_status)
         VALUES ($1,$2::bigint,$3,'acct_synthetic01','pi_settled01','JPY',10000,1500,true,'SETTLED','TRANSFERRED')`,
        [PROVIDER, booking, "d".repeat(64)],
      );
      // prepareCompensation makes a new command for each retry; markCompensation updates only that one.
      await settlementCommand(db.pool, booking, "RETRYABLE_FAILED", "2 hours");
      await settlementCommand(db.pool, booking, "TRANSFERRED", "1 hour");
      assert.deepEqual(await kinds(), []);
      // The latest one failing again is open.
      await settlementCommand(db.pool, booking, "RETRYABLE_FAILED", "1 minute");
      assert.deepEqual(await kinds(), [["PAYOUTS", 1]]);
    } finally {
      await db.dispose();
    }
  });

  it("keeps counting a MANAGED_20 sale refunded in full while its compensation needs an adjustment, and leaves it out once nothing is open (#948 review)", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "provider_closure_managed_refund");
    try {
      await setUpHost(db.pool);
      const repository = new ProviderClosureRepository(db.pool);
      const kinds = async () => (await repository.closureBlockers({ providerId: PROVIDER, hostAccountId: OWNER })).blockers.map(({ kind, count }) => [kind, count]);
      const booking = await seedBooking(db.pool, PROVIDER, { status: "CANCELLED", occurrenceId: "occ-past", paymentRef: "pi_managed01", seller: MANAGED_SELLER });
      await capture(db.pool, PROVIDER, booking, "pi_managed01");
      await refundInFull(db.pool, PROVIDER, booking, "pi_managed01");
      // Refunded in full and never prepared: nothing to pay.
      assert.deepEqual(await kinds(), []);

      // Paid to the provider, then refunded in full: the recalculation leaves the difference as ADJUSTMENT_REQUIRED.
      await db.pool.query(
        `INSERT INTO managed_provider_compensations (provider_id,booking_id,currency,captured_amount,refunded_amount,disputed_amount,fee_basis_points,
           niho_fee_amount,provider_amount,due_on,status,preparation_id,prepared_amount,prepared_by_admin_niho_user_id,statement_reference,
           paid_amount,paid_by_admin_niho_user_id,paid_at)
         VALUES ($1,$2::bigint,'JPY',10000,10000,0,2000,0,0,current_date,'ADJUSTMENT_REQUIRED',$3,8000,'admin-synthetic','statement-synthetic',
           8000,'admin-synthetic',clock_timestamp())`,
        [PROVIDER, booking, randomUUID()],
      );
      assert.deepEqual(await kinds(), [["PAYOUTS", 1]]);
      await db.pool.query("UPDATE managed_provider_compensations SET status='PAID' WHERE provider_id=$1 AND booking_id=$2::bigint", [PROVIDER, booking]);
      assert.deepEqual(await kinds(), []);
    } finally {
      await db.dispose();
    }
  });

  it("does not count an old row of history: a failed reply answered later, or a notice queued long ago", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "provider_closure_history");
    try {
      await setUpHost(db.pool);
      const repository = new ProviderClosureRepository(db.pool);
      const kinds = async () => (await repository.closureBlockers({ providerId: PROVIDER, hostAccountId: OWNER })).blockers.map(({ kind, count }) => [kind, count]);
      const thread = randomUUID();
      await db.pool.query(
        `INSERT INTO guest_question_threads (id,provider_id,guest_language,needs_reply,guest_name,guest_email,guest_email_key,client_request_key)
         VALUES ($1,$2,'EN',false,'Synthetic Guest','guest@example.test','guest@example.test',$3)`,
        [thread, PROVIDER, `question-${thread}`],
      );
      const reply = async (status: string, ago: string) => db.pool.query(
        `INSERT INTO guest_question_messages (id,provider_id,thread_id,author,source,body,command_id,author_niho_user_id,delivery_status,delivered_at,created_at)
         VALUES ($1,$2,$3,'HOST','HOST_CONSOLE','Synthetic reply',$4,$5,$6,CASE WHEN $6='SENT' THEN clock_timestamp() END,clock_timestamp()-$7::interval)`,
        [randomUUID(), PROVIDER, thread, randomUUID(), OWNER, status, ago],
      );
      await reply("FAILED", "2 hours");
      assert.deepEqual(await kinds(), [["MESSAGES", 1]]);
      await reply("SENT", "1 hour");
      assert.deepEqual(await kinds(), []);

      await db.pool.query("INSERT INTO experience_office_notices (provider_id,kind,payload,status,created_at) VALUES ($1,'FIRST_PAGE_PUBLISHED','{}','PENDING',clock_timestamp()-interval '10 days')", [PROVIDER]);
      assert.deepEqual(await kinds(), []);
      await db.pool.query("INSERT INTO experience_office_notices (provider_id,kind,payload,status) VALUES ($1,'FIRST_BOOKING_OPENED','{}','PENDING')", [PROVIDER]);
      assert.deepEqual(await kinds(), [["QUEUED", 1]]);
    } finally {
      await db.dispose();
    }
  });
});
