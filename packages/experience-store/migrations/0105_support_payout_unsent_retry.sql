BEGIN;

-- A support Transfer that made no Stripe create request may release its exact SUBMITTING version back to PENDING. RESULT_UNKNOWN may still return
-- only through the explicit versioned/idempotency authorization in SupportPayoutStatements. All other forward-only rules from 0103 stay unchanged.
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
  IF OLD.payout_status = 'PAID' AND (NEW.payout_status IS DISTINCT FROM OLD.payout_status OR NEW.payout_ref IS DISTINCT FROM OLD.payout_ref
      OR NEW.payout_arrived_at IS DISTINCT FROM OLD.payout_arrived_at) THEN
    RAISE EXCEPTION 'a paid payout is final' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a support payout transfer is changed with its version' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
