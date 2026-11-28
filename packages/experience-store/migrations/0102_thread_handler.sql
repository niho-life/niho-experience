BEGIN;

-- #507 (docs/experience-sales-plans.md「顧客対応と販売者の表示」): who answers a thread. A pre-booking question goes to the party of the plan the
-- product is sold on when the guest writes; a booking's messages go to the party its own seller snapshot names. Fixed when the thread is created
-- (never moved by a later plan switch): HOST is today's behaviour for every existing and every other thread, OFFICE is NIHO's office (the
-- NIHOサポート 15% plan). The host never reads or answers an OFFICE thread and is never notified of one: the host's reads and replies filter on it.
ALTER TABLE guest_question_threads
  ADD COLUMN handler text NOT NULL DEFAULT 'HOST' CHECK (handler IN ('HOST','OFFICE'));

CREATE FUNCTION protect_guest_question_thread_handler() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.handler IS DISTINCT FROM OLD.handler THEN
    RAISE EXCEPTION 'the handler of a thread is fixed when it is created' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER guest_question_threads_handler_fixed
BEFORE UPDATE ON guest_question_threads
FOR EACH ROW EXECUTE FUNCTION protect_guest_question_thread_handler();

-- The office answers a pre-booking question of its own (OFFICE) thread too: a SUPPORT message needs a booking's thread (0052) or an OFFICE thread.
-- Nothing else changes: a HOST thread that is not a booking's still takes no SUPPORT message.
CREATE OR REPLACE FUNCTION experience_support_message_booking_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.author = 'SUPPORT' AND NOT EXISTS (
    SELECT 1 FROM guest_question_threads t
     WHERE t.provider_id=NEW.provider_id AND t.id=NEW.thread_id AND (t.booking_id IS NOT NULL OR t.handler='OFFICE')
  ) THEN
    RAISE EXCEPTION 'support messages require a booking thread or an office thread';
  END IF;
  RETURN NEW;
END;
$$;

-- The office's inbox: the OFFICE threads waiting for an answer, oldest first.
CREATE INDEX guest_question_threads_office_inbox_idx
  ON guest_question_threads (last_message_at, id) WHERE handler = 'OFFICE' AND needs_reply;

COMMIT;
