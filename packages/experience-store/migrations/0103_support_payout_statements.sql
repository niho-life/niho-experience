BEGIN;

-- #507 (4, docs/experience-sales-plans.md「サポート15%の報酬と月次払い」): the monthly reward of NIHOサポート 15%. One statement per host and Japan-time
-- month of the experience, with one line per booking; one immutable send command per statement (so a month is sent at most once); and the transfer's
-- own state, which is not the bank's: a Stripe Transfer to the host's payout account is not an arrival of money in the host's bank.
--
-- This is the ledger only. Nothing here sends money, assumes a clawback, a setoff, an expiry or a bank-holiday rule (none is decided), or reads a
-- production fact. The statement of a month with any exception (a refund in progress, an open dispute, no payout account, an amount that does not
-- match) is NEEDS_ATTENTION and has no send command until the office resolves it.

CREATE TABLE experience_support_payout_statements (
  id uuid PRIMARY KEY,
  provider_id text NOT NULL REFERENCES experience_providers(id) ON DELETE RESTRICT,
  -- The first day of the month the experiences were held in, Japan time.
  payout_month date NOT NULL CHECK (payout_month = date_trunc('month', payout_month)::date),
  -- The 15th of the next month: the plain calendar day (no holiday rule is decided).
  due_on date NOT NULL,
  currency text NOT NULL CHECK (currency = 'JPY'),
  booking_count integer NOT NULL CHECK (booking_count >= 0),
  captured_amount bigint NOT NULL CHECK (captured_amount >= 0),
  refunded_amount bigint NOT NULL CHECK (refunded_amount >= 0),
  disputed_amount bigint NOT NULL CHECK (disputed_amount >= 0),
  confirmed_amount bigint NOT NULL CHECK (confirmed_amount >= 0),
  niho_amount bigint NOT NULL CHECK (niho_amount >= 0),
  host_amount bigint NOT NULL CHECK (host_amount >= 0),
  exceptions text[] NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('NEEDS_ATTENTION', 'NOTHING_TO_PAY', 'READY', 'COMMANDED')),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  calculated_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (provider_id, payout_month),
  UNIQUE (id, provider_id),
  UNIQUE (id, provider_id, payout_month),
  CHECK (due_on = (payout_month + interval '1 month')::date + 14),
  CHECK (refunded_amount + disputed_amount <= captured_amount),
  CHECK (confirmed_amount = captured_amount - refunded_amount - disputed_amount),
  CHECK (niho_amount + host_amount = confirmed_amount),
  CHECK (exceptions <@ ARRAY['NO_PAYOUT_ACCOUNT','PAYOUT_ACCOUNT_NOT_READY','PAYMENT_REVIEW','REFUND_IN_PROGRESS','REFUND_FAILED','DISPUTE_OPEN','AMOUNT_MISMATCH','NO_CAPTURED_PAYMENT','TRANSFER_RESULT_UNKNOWN']::text[]),
  -- Any exception stops the month; only an exception-free month with something to pay is READY (and then COMMANDED).
  CHECK (cardinality(exceptions) = 0 OR status = 'NEEDS_ATTENTION'),
  CHECK (status NOT IN ('READY', 'COMMANDED') OR (cardinality(exceptions) = 0 AND host_amount > 0)),
  CHECK (status <> 'NOTHING_TO_PAY' OR (cardinality(exceptions) = 0 AND host_amount = 0))
);

CREATE TABLE experience_support_payout_lines (
  statement_id uuid NOT NULL,
  provider_id text NOT NULL,
  booking_id bigint NOT NULL,
  local_date date NOT NULL,
  captured_amount bigint NOT NULL CHECK (captured_amount > 0),
  refunded_amount bigint NOT NULL CHECK (refunded_amount >= 0),
  disputed_amount bigint NOT NULL CHECK (disputed_amount >= 0),
  confirmed_amount bigint NOT NULL CHECK (confirmed_amount >= 0),
  niho_amount bigint NOT NULL CHECK (niho_amount >= 0),
  host_amount bigint NOT NULL CHECK (host_amount >= 0),
  PRIMARY KEY (statement_id, booking_id),
  -- A booking is in one statement, once: it can never be paid twice.
  UNIQUE (provider_id, booking_id),
  FOREIGN KEY (statement_id, provider_id) REFERENCES experience_support_payout_statements(id, provider_id) ON DELETE RESTRICT,
  FOREIGN KEY (provider_id, booking_id) REFERENCES bookings(provider_id, id) ON DELETE RESTRICT,
  CHECK (refunded_amount + disputed_amount <= captured_amount),
  CHECK (confirmed_amount = captured_amount - refunded_amount - disputed_amount),
  -- 15% of the confirmed sale, the yen's fraction rounded down; the rest is the host's.
  CHECK (niho_amount = (confirmed_amount * 1500) / 10000),
  CHECK (host_amount = confirmed_amount - niho_amount)
);

-- One send command per host and month, immutable: the Stripe idempotency key, the amount and the destination are fixed when it is made.
CREATE TABLE experience_support_payout_commands (
  id uuid PRIMARY KEY,
  statement_id uuid NOT NULL UNIQUE,
  provider_id text NOT NULL,
  payout_month date NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  currency text NOT NULL CHECK (currency = 'JPY'),
  destination_account_ref text NOT NULL CHECK (destination_account_ref ~ '^acct_[A-Za-z0-9]{8,250}$'),
  transfer_group text NOT NULL CHECK (length(transfer_group) BETWEEN 1 AND 250),
  idempotency_key text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 1 AND 250),
  created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 256),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (provider_id, payout_month),
  FOREIGN KEY (statement_id, provider_id, payout_month) REFERENCES experience_support_payout_statements(id, provider_id, payout_month) ON DELETE RESTRICT
);

-- The transfer's own state, apart from the command. TRANSFERRED is Stripe's Transfer to the host's account; the host's bank sees money only
-- when the payout (payout_*) arrives, and only a PAID payout with its arrival time is "入金済み".
CREATE TABLE experience_support_payout_transfers (
  command_id uuid PRIMARY KEY REFERENCES experience_support_payout_commands(id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('PENDING', 'SUBMITTING', 'TRANSFERRED', 'FAILED', 'RESULT_UNKNOWN')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  stripe_transfer_ref text UNIQUE CHECK (stripe_transfer_ref IS NULL OR stripe_transfer_ref ~ '^tr_[A-Za-z0-9_]{8,250}$'),
  transferred_at timestamptz,
  failure_code text CHECK (failure_code IS NULL OR length(failure_code) BETWEEN 1 AND 120),
  payout_ref text CHECK (payout_ref IS NULL OR payout_ref ~ '^po_[A-Za-z0-9_]{8,250}$'),
  payout_status text CHECK (payout_status IN ('PENDING', 'IN_TRANSIT', 'PAID', 'FAILED', 'CANCELED')),
  payout_arrived_at timestamptz,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((status = 'TRANSFERRED') = (stripe_transfer_ref IS NOT NULL)),
  CHECK ((status = 'TRANSFERRED') = (transferred_at IS NOT NULL)),
  CHECK ((status = 'FAILED') = (failure_code IS NOT NULL)),
  CHECK (payout_status IS NULL OR status = 'TRANSFERRED'),
  CHECK ((payout_ref IS NULL) = (payout_status IS NULL)),
  CHECK ((payout_status = 'PAID') = (payout_arrived_at IS NOT NULL))
);

-- A calculated statement changes while it is open; once COMMANDED it, its lines and its command never change.
CREATE FUNCTION protect_experience_support_payout_statements() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'support payout statements are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.provider_id IS DISTINCT FROM OLD.provider_id OR NEW.payout_month IS DISTINCT FROM OLD.payout_month THEN
    RAISE EXCEPTION 'the host and the month of a support payout statement never change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'COMMANDED' THEN
    RAISE EXCEPTION 'a commanded support payout statement is immutable' USING ERRCODE = 'check_violation';
  END IF;
  -- COMMANDED is reached only by the statement's own send command.
  IF NEW.status = 'COMMANDED' AND NOT EXISTS (SELECT 1 FROM experience_support_payout_commands c WHERE c.statement_id = NEW.id) THEN
    RAISE EXCEPTION 'a statement is commanded by its send command only' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER experience_support_payout_statements_protect
BEFORE UPDATE OR DELETE ON experience_support_payout_statements
FOR EACH ROW EXECUTE FUNCTION protect_experience_support_payout_statements();

CREATE FUNCTION protect_experience_support_payout_lines() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  line_statement uuid := CASE WHEN TG_OP = 'INSERT' THEN NEW.statement_id ELSE OLD.statement_id END;
BEGIN
  IF EXISTS (SELECT 1 FROM experience_support_payout_statements s WHERE s.id = line_statement AND s.status = 'COMMANDED') THEN
    RAISE EXCEPTION 'the lines of a commanded support payout statement are immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a support payout line is replaced, never edited' USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE TRIGGER experience_support_payout_lines_protect
BEFORE INSERT OR UPDATE OR DELETE ON experience_support_payout_lines
FOR EACH ROW EXECUTE FUNCTION protect_experience_support_payout_lines();

-- A command is made only for a READY statement, for exactly its host amount; and never changed or deleted.
CREATE FUNCTION protect_experience_support_payout_commands() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a support payout command is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM experience_support_payout_statements s
     WHERE s.id = NEW.statement_id AND s.status = 'READY' AND s.host_amount = NEW.amount AND s.currency = NEW.currency
  ) THEN
    RAISE EXCEPTION 'a send command needs a READY statement and exactly its host amount' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER experience_support_payout_commands_protect
BEFORE INSERT OR UPDATE OR DELETE ON experience_support_payout_commands
FOR EACH ROW EXECUTE FUNCTION protect_experience_support_payout_commands();

-- The transfer moves only forward: PENDING -> SUBMITTING -> TRANSFERRED | FAILED | RESULT_UNKNOWN; RESULT_UNKNOWN -> TRANSFERRED | FAILED, or back to
-- PENDING when the office has confirmed no Transfer exists. A TRANSFERRED or FAILED row keeps its transfer; only the payout columns move after
-- TRANSFERRED (and a PAID payout is final).
CREATE FUNCTION protect_experience_support_payout_transfers() RETURNS trigger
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
    OR (OLD.status = 'SUBMITTING' AND NEW.status IN ('TRANSFERRED', 'FAILED', 'RESULT_UNKNOWN'))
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

CREATE TRIGGER experience_support_payout_transfers_protect
BEFORE UPDATE OR DELETE ON experience_support_payout_transfers
FOR EACH ROW EXECUTE FUNCTION protect_experience_support_payout_transfers();

COMMIT;
