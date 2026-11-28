# Experience identity column migration (#689)

Migration [`0104_id_column_names.sql`](../packages/experience-store/migrations/0104_id_column_names.sql) adds the canonical identity and actor columns below. It copies each old value unchanged, then keeps the old and new columns synchronized for rolling deploy and traffic rollback. The old columns remain the compatibility contract until no rollback target reads them; this migration does not rewrite identity namespaces or history.

## Naming rules

- `*_niho_user_id` remains only when the value is an actual NIHO user ID.
- `*_host_account_id` identifies an Experience host account (`hst_...`). These existing columns remain as named.
- `*_identity_id` identifies a membership or login identity that can be a NIHO user ID or an Experience host account ID.
- `*_actor_id` records who performed an action. The stored value and its original namespace stay unchanged; admin actor columns use `*_admin_actor_id`.
- The migration keeps existing foreign keys and constraints on the compatibility columns. The sync trigger maintains those values while application queries and new indexes use the canonical columns.

## Stored values, meaning, and references

| Canonical column family | Tables in this migration | Meaning and value namespace | Reference / constraint behavior |
| --- | --- | --- | --- |
| `member_identity_id`, `owner_member_identity_id` | `provider_memberships`, `provider_publication_readiness` | The person who is a member or the OWNER of a provider. Existing values may be a NIHO user ID or an Experience host account ID (`hst_...`). | `owner_member_identity_id` is the same identity as an OWNER row in `provider_memberships`. The old membership key and foreign-key relationships remain enforced through synchronized aliases. |
| `host_identity_id` | `host_push_subscriptions`, `host_notification_addresses`, `host_notification_address_confirmations` | The person's identity for host push and email notification settings. Existing NIHO IDs and `hst_...` IDs remain distinct and unchanged. | These are per-person records, not provider-scoped seller records. Existing primary/unique keys remain enforced by the old synchronized columns; confirmation rows continue to name the same identity. |
| `operator_identity_id`, `grant_operator_identity_id` | `product_operator_grants`, `product_operator_audit_events` | The identity receiving a product-specific operator grant. It can be a NIHO user ID or `hst_...` Experience identity. | The grant primary key remains equivalent on the new identity. Audit events continue to point to the same grant recipient and are append-only. |
| `assignee_identity_id`, `subject_identity_id` | `occurrence_assignments`, `occurrence_assignment_events`, `occurrence_assignment_commands` | A person assigned to an occurrence or named in its history. The identity can be a provider member or an `OPERATOR`, so it is intentionally not called a member ID. | Existing assignment and command/history constraints remain on synchronized aliases; event history values are not rewritten. |
| `*_actor_id`, `*_admin_actor_id` | All remaining mapped columns | The identity that performed the named action (created, granted, connected, consented, published, decided, or updated). It is copied unchanged; depending on the action path, it may be a NIHO user ID or an Experience host account ID. `*_admin_actor_id` identifies an administrative actor. | These are historical actor references, not authentication inputs. Existing constraints and history rows are preserved on the compatibility columns. No ID is resolved or converted during migration. |

Actual `*_host_account_id` references continue to point at `host_accounts.id` (`hst_...`). Columns already named this way are not renamed. Actual `*_niho_user_id` fields such as `host_account_identities.niho_user_id`, `guide_writer_grants.niho_user_id`, and `guide_product_link_memberships.niho_user_id` remain NIHO identities and are not in this migration.

The compatibility trigger is installed on every mapped table and handles all mapped pairs on that table. Canonical indexes added for the new queries are:

- Unique keys: `provider_memberships(provider_id, member_identity_id)`, `host_notification_addresses(host_identity_id)`, and `product_operator_grants(provider_id, product_id, operator_identity_id)`.
- Lookups: active provider members, host push subscriptions, notification confirmations, active product operators, guide membership grants, guide article creators, and unreleased occurrence assignees.

The original columns retain their existing primary keys, foreign keys, checks, and indexes until a later cleanup migration. The synchronization trigger writes the old alias before those constraints run, so old and new application revisions continue to read and write the same rows.

## Old column → canonical column

| Table | Compatibility column | Canonical column |
| --- | --- | --- |
| provider_memberships | `niho_user_id` | `member_identity_id` |
| host_push_subscriptions | `niho_user_id` | `host_identity_id` |
| host_notification_addresses | `niho_user_id` | `host_identity_id` |
| host_notification_address_confirmations | `niho_user_id` | `host_identity_id` |
| product_operator_grants | `niho_user_id` | `operator_identity_id` |
| product_operator_invitations | `accepted_niho_user_id` | `accepted_by_actor_id` |
| product_operator_audit_events | `grant_niho_user_id` | `grant_operator_identity_id` |
| provider_publication_readiness | `owner_niho_user_id` | `owner_member_identity_id` |
| occurrence_assignments | `assignee_niho_user_id` | `assignee_identity_id` |
| occurrence_assignment_events | `subject_niho_user_id` | `subject_identity_id` |
| occurrence_assignment_commands | `subject_niho_user_id` | `subject_identity_id` |
| provider_google_connections | `connected_by_niho_user_id` | `connected_by_actor_id` |
| guide_writer_grants | `granted_by_niho_user_id` | `granted_by_actor_id` |
| guide_product_link_memberships | `granted_by_niho_user_id` | `granted_by_actor_id` |
| guide_articles | `creator_niho_user_id` | `creator_actor_id` |
| guide_publications | `published_by_niho_user_id` | `published_by_actor_id` |
| guide_publication_product_links | `link_created_by_niho_user_id` | `link_created_by_actor_id` |
| channel_admin_commands | `actor_niho_user_id` | `actor_id` |
| channel_audit_events | `actor_niho_user_id` | `actor_id` |
| guide_product_link_invitations | `invited_by_niho_user_id` | `invited_by_actor_id` |
| guide_media_assets | `creator_niho_user_id` | `creator_actor_id` |
| guide_media_assets | `web_confirmed_by_niho_user_id` | `web_confirmed_by_actor_id` |
| guide_admin_command_receipts | `actor_niho_user_id` | `actor_id` |
| product_operator_invitations | `invited_by_niho_user_id` | `invited_by_actor_id` |
| product_operator_commands | `actor_niho_user_id` | `actor_id` |
| product_operator_audit_events | `actor_niho_user_id` | `actor_id` |
| google_channel_setup_journals | `created_by_niho_user_id` | `created_by_actor_id` |
| google_channel_anchor_journals | `actor_niho_user_id` | `actor_id` |
| provider_notification_preferences | `updated_by_niho_user_id` | `updated_by_actor_id` |
| channel_runtime_incidents | `assignee_niho_user_id` | `assignee_admin_actor_id` |
| external_reservation_conflict_cases | `assignee_niho_user_id` | `assignee_admin_actor_id` |
| external_reservation_conflict_cases | `resolved_by_niho_user_id` | `resolved_by_admin_actor_id` |
| guest_question_messages | `author_niho_user_id` | `author_actor_id` |
| guest_reviews | `reply_author_niho_user_id` | `reply_author_actor_id` |
| guest_reviews | `reported_by_niho_user_id` | `reported_by_actor_id` |
| google_channel_activation_commands | `actor_niho_user_id` | `actor_id` |
| provider_calendar_feeds | `issued_by_niho_user_id` | `issued_by_actor_id` |
| experience_product_publications | `published_by_niho_user_id` | `published_by_actor_id` |
| experience_product_publication_states | `operations_suspended_by_niho_user_id` | `operations_suspended_by_actor_id` |
| admin_product_draft_audit_events | `actor_niho_user_id` | `actor_id` |
| provider_seller_disclosures | `consented_by_niho_user_id` | `consented_by_actor_id` |
| provider_seller_disclosures | `withdrawn_by_niho_user_id` | `withdrawn_by_actor_id` |
| provider_seller_disclosure_commands | `actor_niho_user_id` | `actor_id` |
| admin_product_english_reviews | `actor_niho_user_id` | `actor_id` |
| admin_proxy_publication_audit_events | `actor_niho_user_id` | `actor_id` |
| experience_product_publications | `published_by_admin_niho_user_id` | `published_by_admin_actor_id` |
| provider_host_bios | `consented_by_niho_user_id` | `consented_by_actor_id` |
| provider_payout_account_consents | `consented_by_niho_user_id` | `consented_by_actor_id` |
| provider_payout_account_consents | `revoked_by_niho_user_id` | `revoked_by_actor_id` |
| experience_provider_public_profiles | `consented_by_admin_niho_user_id` | `consented_by_admin_actor_id` |
| experience_provider_media_assets | `rights_confirmed_by_admin_niho_user_id` | `rights_confirmed_by_admin_actor_id` |
| experience_product_sales_plan_versions | `activated_by_admin_niho_user_id` | `activated_by_admin_actor_id` |
| managed_provider_compensations | `prepared_by_admin_niho_user_id` | `prepared_by_admin_actor_id` |
| managed_provider_compensations | `paid_by_admin_niho_user_id` | `paid_by_admin_actor_id` |
| managed_provider_compensation_events | `actor_admin_niho_user_id` | `admin_actor_id` |
| booking_guests | `approval_decided_by_admin_niho_user_id` | `approval_decided_by_admin_actor_id` |
| occurrence_assignment_events | `actor_niho_user_id` | `actor_id` |
| occurrence_assignment_commands | `actor_niho_user_id` | `actor_id` |
| experience_people_listings | `updated_by_admin_niho_user_id` | `updated_by_admin_actor_id` |
| experience_product_booking_events | `actor_niho_user_id` | `actor_id` |
| experience_provider_operations_events | `actor_niho_user_id` | `actor_id` |
| experience_providers | `operations_suspended_by_niho_user_id` | `operations_suspended_by_actor_id` |

## Deliberately unchanged

Actual NIHO identity columns and host-account references are not part of this mapping. Examples include `host_account_identities.niho_user_id`, `guide_writer_grants.niho_user_id`, `guide_product_link_memberships.niho_user_id`, `guide_product_link_invitations.writer_niho_user_id`, and columns already named `*_host_account_id`. Their meanings and referenced rows stay as they are.

## Compatibility and verification

The `a_identity_column_compat_*` triggers copy writes in either direction. When one statement changes both aliases to different values, it raises a check violation rather than choosing an identity. Canonical lookup indexes are added alongside the original constraints; old foreign keys remain valid through the synchronized aliases. There is no authorization or public-page behavior change.

`migration-0104-upgrade.integration.test.ts` applies this migration to a database with pre-migration rows and checks exact value preservation, old/new inserts and updates, and rejection of conflicting writes. The existing history rows remain append-only and keep the same actor value.
