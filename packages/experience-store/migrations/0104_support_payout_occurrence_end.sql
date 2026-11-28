BEGIN;

ALTER TABLE experience_support_payout_statements
  DROP CONSTRAINT experience_support_payout_statements_exceptions_check,
  ADD CONSTRAINT experience_support_payout_statements_exceptions_check
    CHECK (exceptions <@ ARRAY[
      'NO_PAYOUT_ACCOUNT','PAYOUT_ACCOUNT_NOT_READY','PAYMENT_REVIEW','REFUND_IN_PROGRESS',
      'REFUND_FAILED','DISPUTE_OPEN','AMOUNT_MISMATCH','NO_CAPTURED_PAYMENT',
      'OCCURRENCE_IN_PROGRESS','TRANSFER_RESULT_UNKNOWN'
    ]::text[]);

COMMIT;
