BEGIN;

-- A NIHO display profile belongs to the session that received it, not to the host account.
-- Revocation clears these display-only values immediately; normal session cleanup deletes expired rows.
ALTER TABLE host_sessions
  ADD COLUMN profile_name text,
  ADD COLUMN profile_picture_url text,
  ADD CONSTRAINT host_sessions_profile_name_check
    CHECK (profile_name IS NULL OR (length(profile_name) BETWEEN 1 AND 80 AND profile_name = btrim(profile_name) AND profile_name !~ '[[:cntrl:]]')),
  ADD CONSTRAINT host_sessions_profile_picture_url_check
    CHECK (profile_picture_url IS NULL OR (length(profile_picture_url) <= 1024 AND profile_picture_url LIKE 'https://%' AND profile_picture_url !~ '[[:cntrl:]]'));

COMMENT ON COLUMN host_sessions.profile_name IS 'NIHO profile name for this host session only; display use only.';
COMMENT ON COLUMN host_sessions.profile_picture_url IS 'NIHO HTTPS profile photo URL for this host session only; display use only.';

COMMIT;
