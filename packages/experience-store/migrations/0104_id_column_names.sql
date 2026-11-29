BEGIN;

-- #689: introduce canonical Experience identity columns while retaining the prior names for
-- in-flight Cloud Run revisions and traffic rollback. Values are copied unchanged. A later
-- cleanup migration may drop the aliases after old revisions are no longer rollback targets.
-- History and sealed records keep their original values. Pause only the named protection
-- trigger for each alias copy under the transaction's table lock, then restore it immediately.
CREATE FUNCTION sync_identity_column_compatibility() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  current_row jsonb := to_jsonb(NEW);
  previous_row jsonb;
  old_column text;
  new_column text;
  old_value jsonb;
  new_value jsonb;
  old_before jsonb;
  new_before jsonb;
  pair_index integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    previous_row := to_jsonb(OLD);
  END IF;

  FOR pair_index IN 0..(TG_NARGS / 2) - 1 LOOP
    old_column := TG_ARGV[pair_index * 2];
    new_column := TG_ARGV[pair_index * 2 + 1];
    -- to_jsonb(record) represents SQL NULL as JSONB `null`; normalize it back to SQL NULL
    -- so old-only/new-only INSERTs and explicit NULL updates can synchronize correctly.
    old_value := NULLIF(current_row -> old_column, 'null'::jsonb);
    new_value := NULLIF(current_row -> new_column, 'null'::jsonb);

    IF TG_OP = 'INSERT' THEN
      IF old_value IS NOT NULL AND new_value IS NOT NULL AND old_value IS DISTINCT FROM new_value THEN
        RAISE EXCEPTION 'conflicting identity aliases: % and %', old_column, new_column USING ERRCODE = 'check_violation';
      ELSIF old_value IS NULL AND new_value IS NOT NULL THEN
        current_row := jsonb_set(current_row, ARRAY[old_column], COALESCE(new_value, 'null'::jsonb), true);
      ELSIF new_value IS NULL AND old_value IS NOT NULL THEN
        current_row := jsonb_set(current_row, ARRAY[new_column], COALESCE(old_value, 'null'::jsonb), true);
      END IF;
    ELSE
      old_before := NULLIF(previous_row -> old_column, 'null'::jsonb);
      new_before := NULLIF(previous_row -> new_column, 'null'::jsonb);
      IF old_value IS DISTINCT FROM old_before AND new_value IS DISTINCT FROM new_before THEN
        IF old_value IS DISTINCT FROM new_value THEN
          RAISE EXCEPTION 'conflicting identity aliases: % and %', old_column, new_column USING ERRCODE = 'check_violation';
        END IF;
      ELSIF old_value IS DISTINCT FROM old_before THEN
        current_row := jsonb_set(current_row, ARRAY[new_column], COALESCE(old_value, 'null'::jsonb), true);
      ELSIF new_value IS DISTINCT FROM new_before THEN
        current_row := jsonb_set(current_row, ARRAY[old_column], COALESCE(new_value, 'null'::jsonb), true);
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_populate_record(NEW, current_row);
END;
$$;

DO $$
BEGIN
  ALTER TABLE provider_memberships ADD COLUMN member_identity_id text;
  UPDATE provider_memberships SET member_identity_id = niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'provider_memberships'::regclass AND attname = 'niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE provider_memberships ALTER COLUMN member_identity_id SET NOT NULL;
  END IF;
  ALTER TABLE host_push_subscriptions ADD COLUMN host_identity_id text;
  UPDATE host_push_subscriptions SET host_identity_id = niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'host_push_subscriptions'::regclass AND attname = 'niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE host_push_subscriptions ALTER COLUMN host_identity_id SET NOT NULL;
  END IF;
  ALTER TABLE host_notification_addresses ADD COLUMN host_identity_id text;
  UPDATE host_notification_addresses SET host_identity_id = niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'host_notification_addresses'::regclass AND attname = 'niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE host_notification_addresses ALTER COLUMN host_identity_id SET NOT NULL;
  END IF;
  ALTER TABLE host_notification_address_confirmations ADD COLUMN host_identity_id text;
  UPDATE host_notification_address_confirmations SET host_identity_id = niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'host_notification_address_confirmations'::regclass AND attname = 'niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE host_notification_address_confirmations ALTER COLUMN host_identity_id SET NOT NULL;
  END IF;
  ALTER TABLE product_operator_grants ADD COLUMN operator_identity_id text;
  UPDATE product_operator_grants SET operator_identity_id = niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'product_operator_grants'::regclass AND attname = 'niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE product_operator_grants ALTER COLUMN operator_identity_id SET NOT NULL;
  END IF;
  ALTER TABLE product_operator_invitations ADD COLUMN accepted_by_actor_id text;
  UPDATE product_operator_invitations SET accepted_by_actor_id = accepted_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'product_operator_invitations'::regclass AND attname = 'accepted_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE product_operator_invitations ALTER COLUMN accepted_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE product_operator_audit_events ADD COLUMN grant_operator_identity_id text;
  UPDATE product_operator_audit_events SET grant_operator_identity_id = grant_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'product_operator_audit_events'::regclass AND attname = 'grant_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE product_operator_audit_events ALTER COLUMN grant_operator_identity_id SET NOT NULL;
  END IF;
  ALTER TABLE provider_publication_readiness ADD COLUMN owner_member_identity_id text;
  UPDATE provider_publication_readiness SET owner_member_identity_id = owner_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'provider_publication_readiness'::regclass AND attname = 'owner_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE provider_publication_readiness ALTER COLUMN owner_member_identity_id SET NOT NULL;
  END IF;
  ALTER TABLE occurrence_assignments ADD COLUMN assignee_identity_id text;
  ALTER TABLE occurrence_assignments DISABLE TRIGGER occurrence_assignments_protect;
  UPDATE occurrence_assignments SET assignee_identity_id = assignee_niho_user_id;
  ALTER TABLE occurrence_assignments ENABLE TRIGGER occurrence_assignments_protect;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'occurrence_assignments'::regclass AND attname = 'assignee_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE occurrence_assignments ALTER COLUMN assignee_identity_id SET NOT NULL;
  END IF;
  ALTER TABLE occurrence_assignment_events ADD COLUMN subject_identity_id text;
  ALTER TABLE occurrence_assignment_events DISABLE TRIGGER occurrence_assignment_events_append_only;
  UPDATE occurrence_assignment_events SET subject_identity_id = subject_niho_user_id;
  ALTER TABLE occurrence_assignment_events ENABLE TRIGGER occurrence_assignment_events_append_only;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'occurrence_assignment_events'::regclass AND attname = 'subject_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE occurrence_assignment_events ALTER COLUMN subject_identity_id SET NOT NULL;
  END IF;
  ALTER TABLE occurrence_assignment_commands ADD COLUMN subject_identity_id text;
  ALTER TABLE occurrence_assignment_commands DISABLE TRIGGER occurrence_assignment_commands_append_only;
  UPDATE occurrence_assignment_commands SET subject_identity_id = subject_niho_user_id;
  ALTER TABLE occurrence_assignment_commands ENABLE TRIGGER occurrence_assignment_commands_append_only;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'occurrence_assignment_commands'::regclass AND attname = 'subject_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE occurrence_assignment_commands ALTER COLUMN subject_identity_id SET NOT NULL;
  END IF;
  ALTER TABLE provider_google_connections ADD COLUMN connected_by_actor_id text;
  UPDATE provider_google_connections SET connected_by_actor_id = connected_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'provider_google_connections'::regclass AND attname = 'connected_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE provider_google_connections ALTER COLUMN connected_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE guide_writer_grants ADD COLUMN granted_by_actor_id text;
  UPDATE guide_writer_grants SET granted_by_actor_id = granted_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'guide_writer_grants'::regclass AND attname = 'granted_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE guide_writer_grants ALTER COLUMN granted_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE guide_product_link_memberships ADD COLUMN granted_by_actor_id text;
  UPDATE guide_product_link_memberships SET granted_by_actor_id = granted_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'guide_product_link_memberships'::regclass AND attname = 'granted_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE guide_product_link_memberships ALTER COLUMN granted_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE guide_articles ADD COLUMN creator_actor_id text;
  UPDATE guide_articles SET creator_actor_id = creator_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'guide_articles'::regclass AND attname = 'creator_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE guide_articles ALTER COLUMN creator_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE guide_publications ADD COLUMN published_by_actor_id text;
  -- The migration transaction holds the table lock, so no application write can run while
  -- the immutable snapshot guard is temporarily disabled for this compatibility backfill.
  ALTER TABLE guide_publications DISABLE TRIGGER guide_publications_protect_snapshot;
  UPDATE guide_publications SET published_by_actor_id = published_by_niho_user_id;
  ALTER TABLE guide_publications ENABLE TRIGGER guide_publications_protect_snapshot;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'guide_publications'::regclass AND attname = 'published_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE guide_publications ALTER COLUMN published_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE guide_publication_product_links ADD COLUMN link_created_by_actor_id text;
  ALTER TABLE guide_publication_product_links DISABLE TRIGGER guide_publication_product_links_protect;
  UPDATE guide_publication_product_links SET link_created_by_actor_id = link_created_by_niho_user_id;
  ALTER TABLE guide_publication_product_links ENABLE TRIGGER guide_publication_product_links_protect;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'guide_publication_product_links'::regclass AND attname = 'link_created_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE guide_publication_product_links ALTER COLUMN link_created_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE channel_admin_commands ADD COLUMN actor_id text;
  UPDATE channel_admin_commands SET actor_id = actor_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'channel_admin_commands'::regclass AND attname = 'actor_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE channel_admin_commands ALTER COLUMN actor_id SET NOT NULL;
  END IF;
  ALTER TABLE channel_audit_events ADD COLUMN actor_id text;
  UPDATE channel_audit_events SET actor_id = actor_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'channel_audit_events'::regclass AND attname = 'actor_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE channel_audit_events ALTER COLUMN actor_id SET NOT NULL;
  END IF;
  ALTER TABLE guide_product_link_invitations ADD COLUMN invited_by_actor_id text;
  UPDATE guide_product_link_invitations SET invited_by_actor_id = invited_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'guide_product_link_invitations'::regclass AND attname = 'invited_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE guide_product_link_invitations ALTER COLUMN invited_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE guide_media_assets ADD COLUMN creator_actor_id text;
  ALTER TABLE guide_media_assets DISABLE TRIGGER guide_media_assets_protect;
  UPDATE guide_media_assets SET creator_actor_id = creator_niho_user_id;
  ALTER TABLE guide_media_assets ENABLE TRIGGER guide_media_assets_protect;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'guide_media_assets'::regclass AND attname = 'creator_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE guide_media_assets ALTER COLUMN creator_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE guide_media_assets ADD COLUMN web_confirmed_by_actor_id text;
  ALTER TABLE guide_media_assets DISABLE TRIGGER guide_media_assets_protect;
  UPDATE guide_media_assets SET web_confirmed_by_actor_id = web_confirmed_by_niho_user_id;
  ALTER TABLE guide_media_assets ENABLE TRIGGER guide_media_assets_protect;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'guide_media_assets'::regclass AND attname = 'web_confirmed_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE guide_media_assets ALTER COLUMN web_confirmed_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE guide_admin_command_receipts ADD COLUMN actor_id text;
  ALTER TABLE guide_admin_command_receipts DISABLE TRIGGER guide_admin_command_receipts_immutable;
  UPDATE guide_admin_command_receipts SET actor_id = actor_niho_user_id;
  ALTER TABLE guide_admin_command_receipts ENABLE TRIGGER guide_admin_command_receipts_immutable;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'guide_admin_command_receipts'::regclass AND attname = 'actor_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE guide_admin_command_receipts ALTER COLUMN actor_id SET NOT NULL;
  END IF;
  ALTER TABLE product_operator_invitations ADD COLUMN invited_by_actor_id text;
  UPDATE product_operator_invitations SET invited_by_actor_id = invited_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'product_operator_invitations'::regclass AND attname = 'invited_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE product_operator_invitations ALTER COLUMN invited_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE product_operator_commands ADD COLUMN actor_id text;
  UPDATE product_operator_commands SET actor_id = actor_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'product_operator_commands'::regclass AND attname = 'actor_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE product_operator_commands ALTER COLUMN actor_id SET NOT NULL;
  END IF;
  ALTER TABLE product_operator_audit_events ADD COLUMN actor_id text;
  UPDATE product_operator_audit_events SET actor_id = actor_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'product_operator_audit_events'::regclass AND attname = 'actor_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE product_operator_audit_events ALTER COLUMN actor_id SET NOT NULL;
  END IF;
  ALTER TABLE google_channel_setup_journals ADD COLUMN created_by_actor_id text;
  UPDATE google_channel_setup_journals SET created_by_actor_id = created_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'google_channel_setup_journals'::regclass AND attname = 'created_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE google_channel_setup_journals ALTER COLUMN created_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE google_channel_anchor_journals ADD COLUMN actor_id text;
  UPDATE google_channel_anchor_journals SET actor_id = actor_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'google_channel_anchor_journals'::regclass AND attname = 'actor_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE google_channel_anchor_journals ALTER COLUMN actor_id SET NOT NULL;
  END IF;
  ALTER TABLE provider_notification_preferences ADD COLUMN updated_by_actor_id text;
  UPDATE provider_notification_preferences SET updated_by_actor_id = updated_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'provider_notification_preferences'::regclass AND attname = 'updated_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE provider_notification_preferences ALTER COLUMN updated_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE channel_runtime_incidents ADD COLUMN assignee_admin_actor_id text;
  UPDATE channel_runtime_incidents SET assignee_admin_actor_id = assignee_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'channel_runtime_incidents'::regclass AND attname = 'assignee_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE channel_runtime_incidents ALTER COLUMN assignee_admin_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE external_reservation_conflict_cases ADD COLUMN assignee_admin_actor_id text;
  UPDATE external_reservation_conflict_cases SET assignee_admin_actor_id = assignee_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'external_reservation_conflict_cases'::regclass AND attname = 'assignee_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE external_reservation_conflict_cases ALTER COLUMN assignee_admin_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE external_reservation_conflict_cases ADD COLUMN resolved_by_admin_actor_id text;
  UPDATE external_reservation_conflict_cases SET resolved_by_admin_actor_id = resolved_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'external_reservation_conflict_cases'::regclass AND attname = 'resolved_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE external_reservation_conflict_cases ALTER COLUMN resolved_by_admin_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE guest_question_messages ADD COLUMN author_actor_id text;
  UPDATE guest_question_messages SET author_actor_id = author_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'guest_question_messages'::regclass AND attname = 'author_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE guest_question_messages ALTER COLUMN author_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE guest_reviews ADD COLUMN reply_author_actor_id text;
  UPDATE guest_reviews SET reply_author_actor_id = reply_author_niho_user_id;
  ALTER TABLE guest_reviews ADD COLUMN reported_by_actor_id text;
  UPDATE guest_reviews SET reported_by_actor_id = reported_by_niho_user_id;
  ALTER TABLE google_channel_activation_commands ADD COLUMN actor_id text;
  UPDATE google_channel_activation_commands SET actor_id = actor_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'google_channel_activation_commands'::regclass AND attname = 'actor_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE google_channel_activation_commands ALTER COLUMN actor_id SET NOT NULL;
  END IF;
  ALTER TABLE provider_calendar_feeds ADD COLUMN issued_by_actor_id text;
  UPDATE provider_calendar_feeds SET issued_by_actor_id = issued_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'provider_calendar_feeds'::regclass AND attname = 'issued_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE provider_calendar_feeds ALTER COLUMN issued_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE experience_product_publications ADD COLUMN published_by_actor_id text;
  ALTER TABLE experience_product_publications DISABLE TRIGGER experience_product_publications_no_update;
  UPDATE experience_product_publications SET published_by_actor_id = published_by_niho_user_id;
  ALTER TABLE experience_product_publications ENABLE TRIGGER experience_product_publications_no_update;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'experience_product_publications'::regclass AND attname = 'published_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE experience_product_publications ALTER COLUMN published_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE experience_product_publication_states ADD COLUMN operations_suspended_by_actor_id text;
  UPDATE experience_product_publication_states SET operations_suspended_by_actor_id = operations_suspended_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'experience_product_publication_states'::regclass AND attname = 'operations_suspended_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE experience_product_publication_states ALTER COLUMN operations_suspended_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE admin_product_draft_audit_events ADD COLUMN actor_id text;
  ALTER TABLE admin_product_draft_audit_events DISABLE TRIGGER admin_product_draft_audit_immutable;
  UPDATE admin_product_draft_audit_events SET actor_id = actor_niho_user_id;
  ALTER TABLE admin_product_draft_audit_events ENABLE TRIGGER admin_product_draft_audit_immutable;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'admin_product_draft_audit_events'::regclass AND attname = 'actor_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE admin_product_draft_audit_events ALTER COLUMN actor_id SET NOT NULL;
  END IF;
  ALTER TABLE provider_seller_disclosures ADD COLUMN consented_by_actor_id text;
  UPDATE provider_seller_disclosures SET consented_by_actor_id = consented_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'provider_seller_disclosures'::regclass AND attname = 'consented_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE provider_seller_disclosures ALTER COLUMN consented_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE provider_seller_disclosures ADD COLUMN withdrawn_by_actor_id text;
  UPDATE provider_seller_disclosures SET withdrawn_by_actor_id = withdrawn_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'provider_seller_disclosures'::regclass AND attname = 'withdrawn_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE provider_seller_disclosures ALTER COLUMN withdrawn_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE provider_seller_disclosure_commands ADD COLUMN actor_id text;
  ALTER TABLE provider_seller_disclosure_commands DISABLE TRIGGER provider_seller_disclosure_commands_no_update;
  UPDATE provider_seller_disclosure_commands SET actor_id = actor_niho_user_id;
  ALTER TABLE provider_seller_disclosure_commands ENABLE TRIGGER provider_seller_disclosure_commands_no_update;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'provider_seller_disclosure_commands'::regclass AND attname = 'actor_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE provider_seller_disclosure_commands ALTER COLUMN actor_id SET NOT NULL;
  END IF;
  ALTER TABLE admin_product_english_reviews ADD COLUMN actor_id text;
  ALTER TABLE admin_product_english_reviews DISABLE TRIGGER admin_product_english_reviews_immutable;
  UPDATE admin_product_english_reviews SET actor_id = actor_niho_user_id;
  ALTER TABLE admin_product_english_reviews ENABLE TRIGGER admin_product_english_reviews_immutable;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'admin_product_english_reviews'::regclass AND attname = 'actor_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE admin_product_english_reviews ALTER COLUMN actor_id SET NOT NULL;
  END IF;
  ALTER TABLE admin_proxy_publication_audit_events ADD COLUMN actor_id text;
  ALTER TABLE admin_proxy_publication_audit_events DISABLE TRIGGER admin_proxy_publication_audit_immutable;
  UPDATE admin_proxy_publication_audit_events SET actor_id = actor_niho_user_id;
  ALTER TABLE admin_proxy_publication_audit_events ENABLE TRIGGER admin_proxy_publication_audit_immutable;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'admin_proxy_publication_audit_events'::regclass AND attname = 'actor_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE admin_proxy_publication_audit_events ALTER COLUMN actor_id SET NOT NULL;
  END IF;
  ALTER TABLE experience_product_publications ADD COLUMN published_by_admin_actor_id text;
  ALTER TABLE experience_product_publications DISABLE TRIGGER experience_product_publications_no_update;
  UPDATE experience_product_publications SET published_by_admin_actor_id = published_by_admin_niho_user_id;
  ALTER TABLE experience_product_publications ENABLE TRIGGER experience_product_publications_no_update;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'experience_product_publications'::regclass AND attname = 'published_by_admin_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE experience_product_publications ALTER COLUMN published_by_admin_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE provider_host_bios ADD COLUMN consented_by_actor_id text;
  UPDATE provider_host_bios SET consented_by_actor_id = consented_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'provider_host_bios'::regclass AND attname = 'consented_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE provider_host_bios ALTER COLUMN consented_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE provider_payout_account_consents ADD COLUMN consented_by_actor_id text;
  UPDATE provider_payout_account_consents SET consented_by_actor_id = consented_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'provider_payout_account_consents'::regclass AND attname = 'consented_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE provider_payout_account_consents ALTER COLUMN consented_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE provider_payout_account_consents ADD COLUMN revoked_by_actor_id text;
  UPDATE provider_payout_account_consents SET revoked_by_actor_id = revoked_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'provider_payout_account_consents'::regclass AND attname = 'revoked_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE provider_payout_account_consents ALTER COLUMN revoked_by_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE experience_provider_public_profiles ADD COLUMN consented_by_admin_actor_id text;
  UPDATE experience_provider_public_profiles SET consented_by_admin_actor_id = consented_by_admin_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'experience_provider_public_profiles'::regclass AND attname = 'consented_by_admin_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE experience_provider_public_profiles ALTER COLUMN consented_by_admin_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE experience_provider_media_assets ADD COLUMN rights_confirmed_by_admin_actor_id text;
  UPDATE experience_provider_media_assets SET rights_confirmed_by_admin_actor_id = rights_confirmed_by_admin_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'experience_provider_media_assets'::regclass AND attname = 'rights_confirmed_by_admin_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE experience_provider_media_assets ALTER COLUMN rights_confirmed_by_admin_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE experience_product_sales_plan_versions ADD COLUMN activated_by_admin_actor_id text;
  ALTER TABLE experience_product_sales_plan_versions DISABLE TRIGGER experience_product_sales_plan_versions_immutable;
  UPDATE experience_product_sales_plan_versions SET activated_by_admin_actor_id = activated_by_admin_niho_user_id;
  ALTER TABLE experience_product_sales_plan_versions ENABLE TRIGGER experience_product_sales_plan_versions_immutable;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'experience_product_sales_plan_versions'::regclass AND attname = 'activated_by_admin_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE experience_product_sales_plan_versions ALTER COLUMN activated_by_admin_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE managed_provider_compensations ADD COLUMN prepared_by_admin_actor_id text;
  UPDATE managed_provider_compensations SET prepared_by_admin_actor_id = prepared_by_admin_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'managed_provider_compensations'::regclass AND attname = 'prepared_by_admin_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE managed_provider_compensations ALTER COLUMN prepared_by_admin_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE managed_provider_compensations ADD COLUMN paid_by_admin_actor_id text;
  UPDATE managed_provider_compensations SET paid_by_admin_actor_id = paid_by_admin_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'managed_provider_compensations'::regclass AND attname = 'paid_by_admin_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE managed_provider_compensations ALTER COLUMN paid_by_admin_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE managed_provider_compensation_events ADD COLUMN admin_actor_id text;
  ALTER TABLE managed_provider_compensation_events DISABLE TRIGGER managed_provider_compensation_events_immutable;
  UPDATE managed_provider_compensation_events SET admin_actor_id = actor_admin_niho_user_id;
  ALTER TABLE managed_provider_compensation_events ENABLE TRIGGER managed_provider_compensation_events_immutable;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'managed_provider_compensation_events'::regclass AND attname = 'actor_admin_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE managed_provider_compensation_events ALTER COLUMN admin_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE booking_guests ADD COLUMN approval_decided_by_admin_actor_id text;
  UPDATE booking_guests SET approval_decided_by_admin_actor_id = approval_decided_by_admin_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'booking_guests'::regclass AND attname = 'approval_decided_by_admin_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE booking_guests ALTER COLUMN approval_decided_by_admin_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE occurrence_assignment_events ADD COLUMN actor_id text;
  ALTER TABLE occurrence_assignment_events DISABLE TRIGGER occurrence_assignment_events_append_only;
  UPDATE occurrence_assignment_events SET actor_id = actor_niho_user_id;
  ALTER TABLE occurrence_assignment_events ENABLE TRIGGER occurrence_assignment_events_append_only;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'occurrence_assignment_events'::regclass AND attname = 'actor_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE occurrence_assignment_events ALTER COLUMN actor_id SET NOT NULL;
  END IF;
  ALTER TABLE occurrence_assignment_commands ADD COLUMN actor_id text;
  ALTER TABLE occurrence_assignment_commands DISABLE TRIGGER occurrence_assignment_commands_append_only;
  UPDATE occurrence_assignment_commands SET actor_id = actor_niho_user_id;
  ALTER TABLE occurrence_assignment_commands ENABLE TRIGGER occurrence_assignment_commands_append_only;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'occurrence_assignment_commands'::regclass AND attname = 'actor_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE occurrence_assignment_commands ALTER COLUMN actor_id SET NOT NULL;
  END IF;
  ALTER TABLE experience_people_listings ADD COLUMN updated_by_admin_actor_id text;
  UPDATE experience_people_listings SET updated_by_admin_actor_id = updated_by_admin_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'experience_people_listings'::regclass AND attname = 'updated_by_admin_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE experience_people_listings ALTER COLUMN updated_by_admin_actor_id SET NOT NULL;
  END IF;
  ALTER TABLE experience_product_booking_events ADD COLUMN actor_id text;
  -- Backfill only the new alias column. The prior event values stay unchanged, and the
  -- append-only guard is restored before this transaction can commit.
  ALTER TABLE experience_product_booking_events DISABLE TRIGGER experience_product_booking_events_no_update;
  UPDATE experience_product_booking_events SET actor_id = actor_niho_user_id;
  ALTER TABLE experience_product_booking_events ENABLE TRIGGER experience_product_booking_events_no_update;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'experience_product_booking_events'::regclass AND attname = 'actor_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE experience_product_booking_events ALTER COLUMN actor_id SET NOT NULL;
  END IF;
  ALTER TABLE experience_provider_operations_events ADD COLUMN actor_id text;
  ALTER TABLE experience_provider_operations_events DISABLE TRIGGER experience_provider_operations_events_no_update;
  UPDATE experience_provider_operations_events SET actor_id = actor_niho_user_id;
  ALTER TABLE experience_provider_operations_events ENABLE TRIGGER experience_provider_operations_events_no_update;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'experience_provider_operations_events'::regclass AND attname = 'actor_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE experience_provider_operations_events ALTER COLUMN actor_id SET NOT NULL;
  END IF;
  ALTER TABLE experience_providers ADD COLUMN operations_suspended_by_actor_id text;
  UPDATE experience_providers SET operations_suspended_by_actor_id = operations_suspended_by_niho_user_id;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'experience_providers'::regclass AND attname = 'operations_suspended_by_niho_user_id' AND attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE experience_providers ALTER COLUMN operations_suspended_by_actor_id SET NOT NULL;
  END IF;
END;
$$;

-- Preserve the previous composite keys on the canonical names for new callers.
CREATE UNIQUE INDEX ON provider_memberships (provider_id, member_identity_id);
CREATE INDEX provider_memberships_member_identity_active_idx ON provider_memberships (member_identity_id, provider_id) WHERE active;
CREATE INDEX host_push_subscriptions_host_identity_idx ON host_push_subscriptions (host_identity_id);
CREATE UNIQUE INDEX ON host_notification_addresses (host_identity_id);
CREATE INDEX host_notification_address_confirmations_host_identity_idx ON host_notification_address_confirmations (host_identity_id, created_at);
CREATE UNIQUE INDEX ON product_operator_grants (provider_id, product_id, operator_identity_id);
CREATE INDEX product_operator_grants_operator_identity_active_idx ON product_operator_grants (operator_identity_id, provider_id, product_id) WHERE active;
CREATE INDEX guide_product_link_memberships_granted_by_actor_idx ON guide_product_link_memberships (granted_by_actor_id, provider_id) WHERE active;
CREATE INDEX guide_articles_creator_actor_updated_idx ON guide_articles (creator_actor_id, updated_at DESC, id);
CREATE INDEX occurrence_assignments_assignee_identity_idx ON occurrence_assignments (assignee_identity_id, provider_id) WHERE released_at IS NULL;

CREATE TRIGGER a_identity_column_compat_provider_memberships
BEFORE INSERT OR UPDATE ON provider_memberships
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('niho_user_id', 'member_identity_id');
CREATE TRIGGER a_identity_column_compat_host_push_subscriptions
BEFORE INSERT OR UPDATE ON host_push_subscriptions
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('niho_user_id', 'host_identity_id');
CREATE TRIGGER a_identity_column_compat_host_notification_addresses
BEFORE INSERT OR UPDATE ON host_notification_addresses
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('niho_user_id', 'host_identity_id');
CREATE TRIGGER a_identity_column_compat_host_notification_address_confirmations
BEFORE INSERT OR UPDATE ON host_notification_address_confirmations
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('niho_user_id', 'host_identity_id');
CREATE TRIGGER a_identity_column_compat_product_operator_grants
BEFORE INSERT OR UPDATE ON product_operator_grants
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('niho_user_id', 'operator_identity_id');
CREATE TRIGGER a_identity_column_compat_product_operator_invitations
BEFORE INSERT OR UPDATE ON product_operator_invitations
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('accepted_niho_user_id', 'accepted_by_actor_id', 'invited_by_niho_user_id', 'invited_by_actor_id');
CREATE TRIGGER a_identity_column_compat_product_operator_audit_events
BEFORE INSERT OR UPDATE ON product_operator_audit_events
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('grant_niho_user_id', 'grant_operator_identity_id', 'actor_niho_user_id', 'actor_id');
CREATE TRIGGER a_identity_column_compat_provider_publication_readiness
BEFORE INSERT OR UPDATE ON provider_publication_readiness
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('owner_niho_user_id', 'owner_member_identity_id');
CREATE TRIGGER a_identity_column_compat_occurrence_assignments
BEFORE INSERT OR UPDATE ON occurrence_assignments
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('assignee_niho_user_id', 'assignee_identity_id');
CREATE TRIGGER a_identity_column_compat_occurrence_assignment_events
BEFORE INSERT OR UPDATE ON occurrence_assignment_events
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('subject_niho_user_id', 'subject_identity_id', 'actor_niho_user_id', 'actor_id');
CREATE TRIGGER a_identity_column_compat_occurrence_assignment_commands
BEFORE INSERT OR UPDATE ON occurrence_assignment_commands
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('subject_niho_user_id', 'subject_identity_id', 'actor_niho_user_id', 'actor_id');
CREATE TRIGGER a_identity_column_compat_provider_google_connections
BEFORE INSERT OR UPDATE ON provider_google_connections
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('connected_by_niho_user_id', 'connected_by_actor_id');
CREATE TRIGGER a_identity_column_compat_guide_writer_grants
BEFORE INSERT OR UPDATE ON guide_writer_grants
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('granted_by_niho_user_id', 'granted_by_actor_id');
CREATE TRIGGER a_identity_column_compat_guide_product_link_memberships
BEFORE INSERT OR UPDATE ON guide_product_link_memberships
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('granted_by_niho_user_id', 'granted_by_actor_id');
CREATE TRIGGER a_identity_column_compat_guide_articles
BEFORE INSERT OR UPDATE ON guide_articles
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('creator_niho_user_id', 'creator_actor_id');
CREATE TRIGGER a_identity_column_compat_guide_publications
BEFORE INSERT OR UPDATE ON guide_publications
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('published_by_niho_user_id', 'published_by_actor_id');
CREATE TRIGGER a_identity_column_compat_guide_publication_product_links
BEFORE INSERT OR UPDATE ON guide_publication_product_links
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('link_created_by_niho_user_id', 'link_created_by_actor_id');
CREATE TRIGGER a_identity_column_compat_channel_admin_commands
BEFORE INSERT OR UPDATE ON channel_admin_commands
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('actor_niho_user_id', 'actor_id');
CREATE TRIGGER a_identity_column_compat_channel_audit_events
BEFORE INSERT OR UPDATE ON channel_audit_events
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('actor_niho_user_id', 'actor_id');
CREATE TRIGGER a_identity_column_compat_guide_product_link_invitations
BEFORE INSERT OR UPDATE ON guide_product_link_invitations
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('invited_by_niho_user_id', 'invited_by_actor_id');
CREATE TRIGGER a_identity_column_compat_guide_media_assets
BEFORE INSERT OR UPDATE ON guide_media_assets
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('creator_niho_user_id', 'creator_actor_id', 'web_confirmed_by_niho_user_id', 'web_confirmed_by_actor_id');
CREATE TRIGGER a_identity_column_compat_guide_admin_command_receipts
BEFORE INSERT OR UPDATE ON guide_admin_command_receipts
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('actor_niho_user_id', 'actor_id');
CREATE TRIGGER a_identity_column_compat_product_operator_commands
BEFORE INSERT OR UPDATE ON product_operator_commands
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('actor_niho_user_id', 'actor_id');
CREATE TRIGGER a_identity_column_compat_google_channel_setup_journals
BEFORE INSERT OR UPDATE ON google_channel_setup_journals
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('created_by_niho_user_id', 'created_by_actor_id');
CREATE TRIGGER a_identity_column_compat_google_channel_anchor_journals
BEFORE INSERT OR UPDATE ON google_channel_anchor_journals
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('actor_niho_user_id', 'actor_id');
CREATE TRIGGER a_identity_column_compat_provider_notification_preferences
BEFORE INSERT OR UPDATE ON provider_notification_preferences
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('updated_by_niho_user_id', 'updated_by_actor_id');
CREATE TRIGGER a_identity_column_compat_channel_runtime_incidents
BEFORE INSERT OR UPDATE ON channel_runtime_incidents
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('assignee_niho_user_id', 'assignee_admin_actor_id');
CREATE TRIGGER a_identity_column_compat_external_reservation_conflict_cases
BEFORE INSERT OR UPDATE ON external_reservation_conflict_cases
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('assignee_niho_user_id', 'assignee_admin_actor_id', 'resolved_by_niho_user_id', 'resolved_by_admin_actor_id');
CREATE TRIGGER a_identity_column_compat_guest_question_messages
BEFORE INSERT OR UPDATE ON guest_question_messages
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('author_niho_user_id', 'author_actor_id');
CREATE TRIGGER a_identity_column_compat_guest_reviews
BEFORE INSERT OR UPDATE ON guest_reviews
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('reply_author_niho_user_id', 'reply_author_actor_id', 'reported_by_niho_user_id', 'reported_by_actor_id');
CREATE TRIGGER a_identity_column_compat_google_channel_activation_commands
BEFORE INSERT OR UPDATE ON google_channel_activation_commands
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('actor_niho_user_id', 'actor_id');
CREATE TRIGGER a_identity_column_compat_provider_calendar_feeds
BEFORE INSERT OR UPDATE ON provider_calendar_feeds
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('issued_by_niho_user_id', 'issued_by_actor_id');
CREATE TRIGGER a_identity_column_compat_experience_product_publications
BEFORE INSERT OR UPDATE ON experience_product_publications
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('published_by_niho_user_id', 'published_by_actor_id', 'published_by_admin_niho_user_id', 'published_by_admin_actor_id');
CREATE TRIGGER a_identity_column_compat_experience_product_publication_states
BEFORE INSERT OR UPDATE ON experience_product_publication_states
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('operations_suspended_by_niho_user_id', 'operations_suspended_by_actor_id');
CREATE TRIGGER a_identity_column_compat_admin_product_draft_audit_events
BEFORE INSERT OR UPDATE ON admin_product_draft_audit_events
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('actor_niho_user_id', 'actor_id');
CREATE TRIGGER a_identity_column_compat_provider_seller_disclosures
BEFORE INSERT OR UPDATE ON provider_seller_disclosures
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('consented_by_niho_user_id', 'consented_by_actor_id', 'withdrawn_by_niho_user_id', 'withdrawn_by_actor_id');
CREATE TRIGGER a_identity_column_compat_provider_seller_disclosure_commands
BEFORE INSERT OR UPDATE ON provider_seller_disclosure_commands
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('actor_niho_user_id', 'actor_id');
CREATE TRIGGER a_identity_column_compat_admin_product_english_reviews
BEFORE INSERT OR UPDATE ON admin_product_english_reviews
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('actor_niho_user_id', 'actor_id');
CREATE TRIGGER a_identity_column_compat_admin_proxy_publication_audit_events
BEFORE INSERT OR UPDATE ON admin_proxy_publication_audit_events
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('actor_niho_user_id', 'actor_id');
CREATE TRIGGER a_identity_column_compat_provider_host_bios
BEFORE INSERT OR UPDATE ON provider_host_bios
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('consented_by_niho_user_id', 'consented_by_actor_id');
CREATE TRIGGER a_identity_column_compat_provider_payout_account_consents
BEFORE INSERT OR UPDATE ON provider_payout_account_consents
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('consented_by_niho_user_id', 'consented_by_actor_id', 'revoked_by_niho_user_id', 'revoked_by_actor_id');
CREATE TRIGGER a_identity_column_compat_experience_provider_public_profiles
BEFORE INSERT OR UPDATE ON experience_provider_public_profiles
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('consented_by_admin_niho_user_id', 'consented_by_admin_actor_id');
CREATE TRIGGER a_identity_column_compat_experience_provider_media_assets
BEFORE INSERT OR UPDATE ON experience_provider_media_assets
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('rights_confirmed_by_admin_niho_user_id', 'rights_confirmed_by_admin_actor_id');
CREATE TRIGGER a_identity_column_compat_experience_product_sales_plan_versions
BEFORE INSERT OR UPDATE ON experience_product_sales_plan_versions
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('activated_by_admin_niho_user_id', 'activated_by_admin_actor_id');
CREATE TRIGGER a_identity_column_compat_managed_provider_compensations
BEFORE INSERT OR UPDATE ON managed_provider_compensations
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('prepared_by_admin_niho_user_id', 'prepared_by_admin_actor_id', 'paid_by_admin_niho_user_id', 'paid_by_admin_actor_id');
CREATE TRIGGER a_identity_column_compat_managed_provider_compensation_events
BEFORE INSERT OR UPDATE ON managed_provider_compensation_events
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('actor_admin_niho_user_id', 'admin_actor_id');
CREATE TRIGGER a_identity_column_compat_booking_guests
BEFORE INSERT OR UPDATE ON booking_guests
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('approval_decided_by_admin_niho_user_id', 'approval_decided_by_admin_actor_id');
CREATE TRIGGER a_identity_column_compat_experience_people_listings
BEFORE INSERT OR UPDATE ON experience_people_listings
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('updated_by_admin_niho_user_id', 'updated_by_admin_actor_id');
CREATE TRIGGER a_identity_column_compat_experience_product_booking_events
BEFORE INSERT OR UPDATE ON experience_product_booking_events
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('actor_niho_user_id', 'actor_id');
CREATE TRIGGER a_identity_column_compat_experience_provider_operations_events
BEFORE INSERT OR UPDATE ON experience_provider_operations_events
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('actor_niho_user_id', 'actor_id');
CREATE TRIGGER a_identity_column_compat_experience_providers
BEFORE INSERT OR UPDATE ON experience_providers
FOR EACH ROW EXECUTE FUNCTION sync_identity_column_compatibility('operations_suspended_by_niho_user_id', 'operations_suspended_by_actor_id');

-- The alias trigger runs first so existing guards and foreign keys observe synchronized values.
-- Keep database guards aligned with the canonical names; the compatibility trigger syncs legacy aliases first.
CREATE OR REPLACE FUNCTION protect_guide_publication_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.sealed THEN
    RAISE EXCEPTION 'guide publication snapshots are immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.article_id IS DISTINCT FROM OLD.article_id
     OR NEW.publication_number IS DISTINCT FROM OLD.publication_number
     OR NEW.source_revision IS DISTINCT FROM OLD.source_revision
     OR NEW.slug IS DISTINCT FROM OLD.slug
     OR NEW.subject_kind IS DISTINCT FROM OLD.subject_kind
     OR NEW.subject_provider_id IS DISTINCT FROM OLD.subject_provider_id
     OR NEW.category_slug IS DISTINCT FROM OLD.category_slug
     OR NEW.category_label_en IS DISTINCT FROM OLD.category_label_en
     OR NEW.category_label_ja IS DISTINCT FROM OLD.category_label_ja
     OR NEW.category_display_order IS DISTINCT FROM OLD.category_display_order
     OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.content IS DISTINCT FROM OLD.content
     OR NEW.visibility IS DISTINCT FROM OLD.visibility
     OR NEW.published_by_actor_id IS DISTINCT FROM OLD.published_by_actor_id
     OR NEW.published_at IS DISTINCT FROM OLD.published_at
     OR NEW.sealed IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'guide publication snapshots may only be sealed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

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
     OR (OLD.public_credit IS NULL AND NEW.public_credit IS NOT NULL AND OLD.state <> 'READY')
     OR (OLD.public_credit IS NULL AND NEW.public_credit IS NULL AND (
       NEW.web_confirmed_at IS NOT NULL OR NEW.web_confirmed_by_actor_id IS NOT NULL
     )) THEN
    RAISE EXCEPTION 'guide media asset identity, uploader, rights, and state are immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION protect_guest_reviews() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
     OR NEW.product_id IS DISTINCT FROM OLD.product_id OR NEW.booking_id IS DISTINCT FROM OLD.booking_id
     OR NEW.rating IS DISTINCT FROM OLD.rating OR NEW.body IS DISTINCT FROM OLD.body
     OR NEW.tags IS DISTINCT FROM OLD.tags OR NEW.language IS DISTINCT FROM OLD.language
     OR NEW.display_name IS DISTINCT FROM OLD.display_name OR NEW.origin_label IS DISTINCT FROM OLD.origin_label
     OR NEW.note_to_host IS DISTINCT FROM OLD.note_to_host OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN
    RAISE EXCEPTION 'what a guest wrote in a review is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.body_ja IS NOT NULL AND NEW.body_ja IS DISTINCT FROM OLD.body_ja THEN
    RAISE EXCEPTION 'a review translation is set once' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.report_reason IS NOT NULL AND (
       NEW.report_reason IS DISTINCT FROM OLD.report_reason OR NEW.report_note IS DISTINCT FROM OLD.report_note
       OR NEW.report_command_id IS DISTINCT FROM OLD.report_command_id
       OR NEW.reported_by_actor_id IS DISTINCT FROM OLD.reported_by_actor_id
       OR NEW.reported_at IS DISTINCT FROM OLD.reported_at) THEN
    RAISE EXCEPTION 'a review is reported once' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.replied_at IS NOT NULL AND (
       NEW.replied_at IS DISTINCT FROM OLD.replied_at
       OR NEW.reply_author_actor_id IS DISTINCT FROM OLD.reply_author_actor_id) THEN
    RAISE EXCEPTION 'the first reply keeps its date and author' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.reply_revision < OLD.reply_revision THEN
    RAISE EXCEPTION 'a reply revision only grows' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION require_admin_proxy_publication_audit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.publisher_kind = 'ADMIN_PROXY' AND NOT EXISTS (
    SELECT 1
      FROM admin_proxy_publication_audit_events audit
      JOIN admin_product_english_reviews review
        ON review.provider_id = audit.provider_id
       AND review.product_id = audit.product_id
       AND review.draft_version = audit.draft_version
       AND review.actor_id = audit.actor_id
       AND review.content_fingerprint = audit.content_fingerprint
       AND review.japanese_fingerprint = audit.japanese_fingerprint
       AND review.english_fingerprint = audit.english_fingerprint
     WHERE audit.publication_id = NEW.id
       AND audit.provider_id = NEW.provider_id
       AND audit.product_id = NEW.product_id
       AND audit.actor_id = NEW.published_by_admin_actor_id
       AND audit.draft_version = NEW.draft_version
       AND audit.sale_terms_version = NEW.sale_terms_version
       AND audit.consent_version = NEW.consent_version
  ) THEN
    RAISE EXCEPTION 'admin proxy publication requires an immutable audit event' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION protect_booking_guest_approval() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.approval_status IS NULL AND NEW.approval_status IS NOT NULL THEN
    RAISE EXCEPTION 'instant bookings cannot become approval requests' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.approval_status IN ('APPROVED','DECLINED')
     AND (NEW.approval_status IS DISTINCT FROM OLD.approval_status
       OR NEW.approval_decided_by_admin_actor_id IS DISTINCT FROM OLD.approval_decided_by_admin_actor_id
       OR NEW.approval_decided_at IS DISTINCT FROM OLD.approval_decided_at) THEN
    RAISE EXCEPTION 'a booking approval decision is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.approval_status='PENDING'
     AND NEW.approval_status IS DISTINCT FROM 'PENDING'
     AND NEW.approval_status IS DISTINCT FROM 'APPROVED'
     AND NEW.approval_status IS DISTINCT FROM 'DECLINED' THEN
    RAISE EXCEPTION 'a booking approval request has an invalid transition' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION protect_occurrence_assignment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'occurrence assignments are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
     OR NEW.occurrence_id IS DISTINCT FROM OLD.occurrence_id
     OR NEW.assignee_identity_id IS DISTINCT FROM OLD.assignee_identity_id
     OR NEW.claimed_at IS DISTINCT FROM OLD.claimed_at THEN
    RAISE EXCEPTION 'an occurrence assignment term only changes by release or fee' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.released_at IS NOT NULL
     AND (NEW.released_at IS DISTINCT FROM OLD.released_at
       OR NEW.agreed_fee_yen IS DISTINCT FROM OLD.agreed_fee_yen
       OR NEW.agreed_fee_set_at IS DISTINCT FROM OLD.agreed_fee_set_at) THEN
    RAISE EXCEPTION 'a released occurrence assignment term is immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION enforce_host_provider_owner_limit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.role = 'OWNER' AND NEW.active AND NEW.member_identity_id ~ '^hst_[0-9a-f]{32}$' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('experience-host-owner:' || NEW.member_identity_id, 47));
    IF (SELECT count(*) FROM provider_memberships m
         WHERE m.member_identity_id = NEW.member_identity_id AND m.role = 'OWNER' AND m.active
           AND m.provider_id <> NEW.provider_id) >= 3 THEN
      RAISE EXCEPTION 'a host account is the OWNER of at most 3 providers' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
