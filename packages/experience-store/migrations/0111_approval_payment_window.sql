BEGIN;

-- 承認制の支払い期限を、承認から24時間にする (#888, Epic #883 の決定 B): the hold of an approval request may be lengthened once,
-- by the approval, so the guest has a day to pay from the moment of the approval instead of what was left of the day they asked in.
-- The booking snapshots stay immutable, with one more exception beside 0094's: the approval path sets `experience.hold_extension`
-- to the booking's row id for its own transaction (set_config(..., true)), and only that row may then change `hold_expires_at`, and
-- only
--   - while the booking is still a HOLD (before and after) and its hold has not yet lapsed (a lapsed hold may already have given its
--     seats to another booking, so it is never brought back),
--   - to a later time (the hold is lengthened, never shortened),
--   - to no later than a day from now, and no later than the start of the occurrence the booking holds.
-- Everything else stays as it was: without the setting, with another booking's id, or for any other column, the same exception as
-- before. Additive: the current writer never sets the new transaction setting, so this may run before the new revision (as 0094
-- did), and a booking whose hold the new revision lengthened reads like any other hold to the one before it (same columns, a later
-- time). `CREATE OR REPLACE` drops the function's own `SET search_path` (0100 had added it by ALTER), so the setting is part of
-- this definition.
CREATE OR REPLACE FUNCTION protect_booking_snapshots() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  moving boolean := COALESCE(current_setting('experience.booking_move', true), '') = NEW.id::text;
  extending boolean := COALESCE(current_setting('experience.hold_extension', true), '') = NEW.id::text;
  -- Read only for the row the setting names (CASE does not evaluate the other branch), so no other UPDATE reads the snapshot's start.
  extension_allowed boolean := CASE WHEN extending THEN
    OLD.status = 'HOLD' AND NEW.status = 'HOLD'
    AND OLD.hold_expires_at > clock_timestamp()
    AND NEW.hold_expires_at > OLD.hold_expires_at
    AND NEW.hold_expires_at <= clock_timestamp() + interval '24 hours'
    AND NEW.hold_expires_at <= (NEW.occurrence_snapshot->>'startUtc')::timestamptz
    ELSE false END;
BEGIN
  IF NEW.public_booking_id IS DISTINCT FROM OLD.public_booking_id
     OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
     OR NEW.product_id IS DISTINCT FROM OLD.product_id
     OR NEW.seats IS DISTINCT FROM OLD.seats
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR (NEW.hold_expires_at IS DISTINCT FROM OLD.hold_expires_at AND NOT COALESCE(extension_allowed, false))
     OR NEW.pricing_snapshot IS DISTINCT FROM OLD.pricing_snapshot
     OR NEW.seller_snapshot IS DISTINCT FROM OLD.seller_snapshot
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (NOT moving AND (NEW.occurrence_id IS DISTINCT FROM OLD.occurrence_id
                         OR NEW.occurrence_snapshot IS DISTINCT FROM OLD.occurrence_snapshot))
     OR (moving AND (NEW.occurrence_snapshot->>'occurrenceId') IS DISTINCT FROM NEW.occurrence_id) THEN
    RAISE EXCEPTION 'booking identity and snapshots are immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
