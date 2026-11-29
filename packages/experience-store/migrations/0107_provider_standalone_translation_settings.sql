BEGIN;

-- #758: providers opt in to reservation-free, in-person interpreting independently.
-- Absence is the default false for both existing and newly provisioned providers.
CREATE TABLE provider_standalone_translation_settings (
  provider_id text PRIMARY KEY REFERENCES experience_providers(id) ON DELETE RESTRICT,
  enabled boolean NOT NULL DEFAULT false,
  updated_by_actor_id text NOT NULL CHECK (length(updated_by_actor_id) BETWEEN 1 AND 256),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

COMMIT;
