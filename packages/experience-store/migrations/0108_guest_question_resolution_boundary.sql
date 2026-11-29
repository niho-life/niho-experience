BEGIN;

-- Acknowledgement closes the waiting interval through this message. Keep it when a guest writes again.
ALTER TABLE guest_question_threads ADD COLUMN resolved_guest_message_id uuid;

COMMIT;
