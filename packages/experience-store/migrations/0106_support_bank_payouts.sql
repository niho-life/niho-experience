BEGIN;

-- #745 part 2: the bank Payout is one durable execution of the immutable monthly command. Stripe's `paid` state is kept apart from
-- independently confirmed bank arrival, because Stripe can report a later failure after first reporting `paid`.
ALTER TABLE experience_support_payout_transfers
  ADD COLUMN payout_idempotency_key text,
  ADD COLUMN payout_claimed_at timestamptz,
  ADD COLUMN payout_expected_arrival_at timestamptz,
  ADD COLUMN payout_stripe_paid_at timestamptz,
  ADD COLUMN payout_failure_code text;

ALTER TABLE experience_support_payout_transfers
  DROP CONSTRAINT experience_support_payout_transfers_payout_status_check;

-- 0103 tied PAID to payout_arrived_at. It had no bank executor, so the column can now retain its intended meaning: a distinct office-confirmed arrival.
DO $$
DECLARE constraint_name text;
BEGIN
  SELECT conname INTO constraint_name
    FROM pg_constraint
   WHERE conrelid = 'experience_support_payout_transfers'::regclass
     AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%payout_status%PAID%payout_arrived_at%';
  IF constraint_name IS NULL THEN
    RAISE EXCEPTION 'the 0103 payout arrival constraint was not found';
  END IF;
  EXECUTE format('ALTER TABLE experience_support_payout_transfers DROP CONSTRAINT %I', constraint_name);

  SELECT conname INTO constraint_name
    FROM pg_constraint
   WHERE conrelid = 'experience_support_payout_transfers'::regclass
     AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%payout_ref IS NULL%payout_status IS NULL%';
  IF constraint_name IS NULL THEN
    RAISE EXCEPTION 'the 0103 payout identity constraint was not found';
  END IF;
  EXECUTE format('ALTER TABLE experience_support_payout_transfers DROP CONSTRAINT %I', constraint_name);
END;
$$;

-- Part 1 had no bank execution entry. Refuse to infer an execution identity or independent arrival evidence if an operator wrote these dormant
-- columns out of band; that row must be reviewed before 0106 is applied.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM experience_support_payout_transfers WHERE payout_status IS NOT NULL OR payout_arrived_at IS NOT NULL) THEN
    RAISE EXCEPTION 'legacy support payout bank facts require operator review before 0106';
  END IF;
END;
$$;

-- Preserve any recorded Payout from before the durable executor was introduced.
UPDATE experience_support_payout_transfers
   SET payout_idempotency_key = 'experience-support-bank-payout:' || command_id::text,
       payout_claimed_at = updated_at,
       version = version + 1
 WHERE payout_status IS NOT NULL;

CREATE UNIQUE INDEX experience_support_payout_transfers_bank_ref_idx
  ON experience_support_payout_transfers (payout_ref) WHERE payout_ref IS NOT NULL;

ALTER TABLE experience_support_payout_transfers
  ADD CONSTRAINT experience_support_payout_transfers_payout_status_v2_check
    CHECK (payout_status IN ('SUBMITTING','RESULT_UNKNOWN','PENDING','IN_TRANSIT','PAID','FAILED','CANCELED')),
  ADD CONSTRAINT experience_support_payout_transfers_payout_execution_check CHECK (
    (payout_status IS NULL AND payout_idempotency_key IS NULL AND payout_claimed_at IS NULL AND payout_ref IS NULL
      AND payout_expected_arrival_at IS NULL AND payout_stripe_paid_at IS NULL AND payout_failure_code IS NULL AND payout_arrived_at IS NULL)
    OR
    (payout_status IS NOT NULL
      AND payout_idempotency_key IS NOT NULL
      AND payout_claimed_at IS NOT NULL
      AND (payout_ref IS NOT NULL OR payout_status IN ('SUBMITTING','RESULT_UNKNOWN'))
      AND ((payout_status = 'FAILED') = (payout_failure_code IS NOT NULL))
      AND (payout_stripe_paid_at IS NULL OR payout_status IN ('PAID','FAILED')))
  ),
  ADD CONSTRAINT experience_support_payout_transfers_payout_idempotency_key_check
    CHECK (payout_idempotency_key IS NULL OR length(payout_idempotency_key) BETWEEN 1 AND 250),
  ADD CONSTRAINT experience_support_payout_transfers_payout_failure_code_check
    CHECK (payout_failure_code IS NULL OR length(payout_failure_code) BETWEEN 1 AND 120);

-- One append-only ledger for both server-authenticated Stripe observations and authenticated office arrival evidence. Host projections never select
-- evidence_reference or recorded_by.
CREATE TABLE experience_support_payout_events (
  id uuid PRIMARY KEY,
  command_id uuid NOT NULL REFERENCES experience_support_payout_commands(id) ON DELETE RESTRICT,
  payout_ref text NOT NULL CHECK (payout_ref ~ '^po_[A-Za-z0-9_]{8,250}$'),
  kind text NOT NULL CHECK (kind IN ('STRIPE_STATE','OFFICE_ARRIVAL')),
  payout_status text CHECK (payout_status IN ('PENDING','IN_TRANSIT','PAID','FAILED','CANCELED')),
  observed_at timestamptz NOT NULL,
  expected_arrival_at timestamptz,
  failure_code text CHECK (failure_code IS NULL OR length(failure_code) BETWEEN 1 AND 120),
  arrived_at timestamptz,
  evidence_reference text CHECK (evidence_reference IS NULL OR length(evidence_reference) BETWEEN 1 AND 500),
  recorded_by text CHECK (recorded_by IS NULL OR length(recorded_by) BETWEEN 1 AND 256),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (
    (kind = 'STRIPE_STATE' AND payout_status IS NOT NULL AND arrived_at IS NULL AND evidence_reference IS NULL AND recorded_by IS NULL
      AND ((payout_status = 'FAILED') = (failure_code IS NOT NULL)))
    OR
    (kind = 'OFFICE_ARRIVAL' AND payout_status IS NULL AND expected_arrival_at IS NULL AND failure_code IS NULL
      AND arrived_at IS NOT NULL AND evidence_reference IS NOT NULL AND recorded_by IS NOT NULL)
  )
);

CREATE INDEX experience_support_payout_events_command_created
  ON experience_support_payout_events (command_id, created_at, id);

CREATE FUNCTION protect_experience_support_payout_events() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'support payout evidence is append-only' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER experience_support_payout_events_protect
BEFORE UPDATE OR DELETE ON experience_support_payout_events
FOR EACH ROW EXECUTE FUNCTION protect_experience_support_payout_events();

CREATE OR REPLACE FUNCTION protect_experience_support_payout_transfers() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'support payout transfers are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.command_id IS DISTINCT FROM OLD.command_id THEN
    RAISE EXCEPTION 'the command of a transfer never changes' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'PENDING' AND NEW.status = 'SUBMITTING')
    OR (OLD.status = 'SUBMITTING' AND NEW.status IN ('PENDING', 'TRANSFERRED', 'FAILED', 'RESULT_UNKNOWN'))
    OR (OLD.status = 'RESULT_UNKNOWN' AND NEW.status IN ('TRANSFERRED', 'FAILED', 'PENDING'))
  ) THEN
    RAISE EXCEPTION 'a support payout transfer does not move from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'TRANSFERRED' AND (NEW.stripe_transfer_ref IS DISTINCT FROM OLD.stripe_transfer_ref OR NEW.transferred_at IS DISTINCT FROM OLD.transferred_at) THEN
    RAISE EXCEPTION 'the Transfer of a transferred row never changes' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.payout_status IS DISTINCT FROM OLD.payout_status AND (
       (OLD.payout_status IS NULL AND NEW.payout_status = 'SUBMITTING')
    OR (OLD.payout_status = 'SUBMITTING' AND NEW.payout_status IS NULL)
    OR (OLD.payout_status = 'SUBMITTING' AND NEW.payout_status IN ('RESULT_UNKNOWN','PENDING','IN_TRANSIT','PAID','FAILED','CANCELED'))
    OR (OLD.payout_status = 'RESULT_UNKNOWN' AND NEW.payout_status IN ('PENDING','IN_TRANSIT','PAID','FAILED','CANCELED'))
    OR (OLD.payout_status = 'PENDING' AND NEW.payout_status IN ('IN_TRANSIT','PAID','FAILED','CANCELED'))
    OR (OLD.payout_status = 'IN_TRANSIT' AND NEW.payout_status IN ('PAID','FAILED','CANCELED'))
    OR (OLD.payout_status = 'PAID' AND NEW.payout_status = 'FAILED')
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'a support bank payout does not move from % to %', OLD.payout_status, NEW.payout_status USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.payout_idempotency_key IS NOT NULL AND NEW.payout_idempotency_key IS DISTINCT FROM OLD.payout_idempotency_key
     AND NOT (OLD.payout_status = 'SUBMITTING' AND NEW.payout_status IS NULL AND OLD.payout_ref IS NULL) THEN
    RAISE EXCEPTION 'a support bank payout idempotency key never changes' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.payout_ref IS NOT NULL AND NEW.payout_ref IS DISTINCT FROM OLD.payout_ref THEN
    RAISE EXCEPTION 'a support bank payout identity never changes' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.payout_arrived_at IS NOT NULL AND NEW.payout_arrived_at IS DISTINCT FROM OLD.payout_arrived_at THEN
    RAISE EXCEPTION 'confirmed bank arrival never changes' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a support payout transfer is changed with its version' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
