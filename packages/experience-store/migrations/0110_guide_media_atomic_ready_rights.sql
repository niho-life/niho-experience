BEGIN;

-- The first rights confirmation is recorded in the same update that makes an
-- uploaded guide image READY. Keep every later rights edit immutable.
CREATE OR REPLACE FUNCTION protect_guide_media_asset() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE'
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.article_id IS DISTINCT FROM OLD.article_id
     OR NEW.creator_actor_id IS DISTINCT FROM OLD.creator_actor_id
     OR NEW.uploaded_by_actor_id IS DISTINCT FROM OLD.uploaded_by_actor_id
     OR NEW.object_key IS DISTINCT FROM OLD.object_key
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR OLD.state = 'REVOKED'
     OR (OLD.state = 'READY' AND NEW.state NOT IN ('READY', 'REVOKED'))
     OR (OLD.state = 'READY' AND NEW.state = 'READY' AND (
       NEW.width IS DISTINCT FROM OLD.width
       OR NEW.height IS DISTINCT FROM OLD.height
       OR NEW.byte_size IS DISTINCT FROM OLD.byte_size
       OR NEW.ready_at IS DISTINCT FROM OLD.ready_at
       OR NEW.revoked_at IS DISTINCT FROM OLD.revoked_at
     ))
     OR (OLD.state = 'UPLOADING' AND NEW.state NOT IN ('READY', 'REVOKED'))
     OR (NEW.state = 'REVOKED' AND (
       NEW.width IS DISTINCT FROM OLD.width
       OR NEW.height IS DISTINCT FROM OLD.height
       OR NEW.byte_size IS DISTINCT FROM OLD.byte_size
       OR NEW.ready_at IS DISTINCT FROM OLD.ready_at
       OR NEW.public_credit IS DISTINCT FROM OLD.public_credit
       OR NEW.web_confirmed_at IS DISTINCT FROM OLD.web_confirmed_at
       OR NEW.web_confirmed_by_actor_id IS DISTINCT FROM OLD.web_confirmed_by_actor_id
     ))
     OR (OLD.public_credit IS NOT NULL AND (
       NEW.public_credit IS DISTINCT FROM OLD.public_credit
       OR NEW.web_confirmed_at IS DISTINCT FROM OLD.web_confirmed_at
       OR NEW.web_confirmed_by_actor_id IS DISTINCT FROM OLD.web_confirmed_by_actor_id
     ))
     OR (OLD.public_credit IS NULL AND NEW.public_credit IS NOT NULL AND NOT (
       (OLD.state = 'UPLOADING' AND NEW.state = 'READY')
       OR (OLD.state = 'READY' AND NEW.state = 'READY')
     ))
     OR (OLD.public_credit IS NULL AND NEW.public_credit IS NULL AND (
       NEW.web_confirmed_at IS NOT NULL OR NEW.web_confirmed_by_actor_id IS NOT NULL
     )) THEN
    RAISE EXCEPTION 'guide media asset identity, uploader, rights, and state are immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
