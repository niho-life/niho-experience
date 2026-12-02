BEGIN;

-- Keep the publication queue usable by a previous app revision while the new one is deployed.
CREATE TABLE experience_channel_office_notices (
  provider_id text NOT NULL REFERENCES experience_providers(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('PROVIDER_CLOSED','CLOSED_PROVIDER_EXTERNAL_RESERVATION')),
  dedupe_key text NOT NULL CHECK (length(dedupe_key) BETWEEN 1 AND 256),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENDING','SENT','FAILED')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  claim_token uuid,
  lease_until timestamptz,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (provider_id,kind,dedupe_key)
);

CREATE INDEX experience_channel_office_notices_due_idx
  ON experience_channel_office_notices (created_at) WHERE status IN ('PENDING','SENDING');

-- Staff, not finite reconciliation coverage, is the authority that every
-- future slot was closed and future reservation mail was routed to the office.
CREATE TABLE channel_provider_closure_confirmations (
  provider_id text PRIMARY KEY REFERENCES experience_providers(id) ON DELETE RESTRICT,
  command_id uuid NOT NULL UNIQUE REFERENCES channel_admin_commands(command_id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  confirmed_by_actor_id text NOT NULL CHECK (length(confirmed_by_actor_id) BETWEEN 1 AND 256),
  confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TRIGGER channel_provider_closure_confirmations_immutable
BEFORE UPDATE OR DELETE ON channel_provider_closure_confirmations
FOR EACH ROW EXECUTE FUNCTION reject_experience_booking_event_mutation();

-- This is a final hand-off. Even an old Admin client or a direct recovery
-- helper cannot silently reactivate the account/listing after confirmation.
CREATE FUNCTION guard_confirmed_provider_channel_closure()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.channel_provider_closure_confirmations c
     WHERE c.provider_id=NEW.provider_id
  ) THEN
    IF TG_TABLE_NAME='channel_external_accounts' THEN
      IF NEW.active OR NEW.quarantined_at IS NULL OR NEW.quarantine_reason IS DISTINCT FROM 'MANUAL_HANDLING' THEN
        RAISE EXCEPTION 'confirmed closed provider channel account cannot be reactivated' USING ERRCODE='23514';
      END IF;
    ELSIF NEW.active THEN
      RAISE EXCEPTION 'confirmed closed provider channel listing cannot be reactivated' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER guard_confirmed_provider_channel_account
BEFORE INSERT OR UPDATE ON channel_external_accounts
FOR EACH ROW EXECUTE FUNCTION guard_confirmed_provider_channel_closure();

CREATE TRIGGER guard_confirmed_provider_channel_listing
BEFORE INSERT OR UPDATE ON channel_listings
FOR EACH ROW EXECUTE FUNCTION guard_confirmed_provider_channel_closure();

COMMIT;
