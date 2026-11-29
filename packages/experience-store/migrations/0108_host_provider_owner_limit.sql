BEGIN;

-- Keep the database and HOST_PROVIDER_OWNER_LIMIT in host-accounts.ts aligned.
CREATE OR REPLACE FUNCTION enforce_host_provider_owner_limit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.role = 'OWNER' AND NEW.active AND NEW.member_identity_id ~ '^hst_[0-9a-f]{32}$' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('experience-host-owner:' || NEW.member_identity_id, 47));
    IF (SELECT count(*) FROM public.provider_memberships m
         WHERE m.member_identity_id = NEW.member_identity_id AND m.role = 'OWNER' AND m.active
           AND m.provider_id <> NEW.provider_id) >= 30 THEN
      RAISE EXCEPTION 'a host account is the OWNER of at most 30 providers' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
