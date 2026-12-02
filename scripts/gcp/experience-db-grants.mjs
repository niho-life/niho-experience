// Runtime privileges for the dedicated Experience database, one entry per table.
// Every table gets SELECT. `write` lists table-level privileges; `updateColumns`
// gives column-only UPDATE where PostgreSQL needs it for SELECT ... FOR UPDATE/SHARE
// but the runtime never changes the row. A new table or a new INSERT/UPDATE/DELETE,
// upsert, or row lock in the store must be declared here; the store test
// `runtime-grants.test.ts` fails otherwise.

const I = ["INSERT"];
const IU = ["INSERT", "UPDATE"];
const ID = ["INSERT", "DELETE"];
const IUD = ["INSERT", "UPDATE", "DELETE"];

export const RUNTIME_TABLE_GRANTS = Object.freeze({
  // Verified Admin writes are immutable and contain actor/resource/action metadata only.
  admin_product_draft_audit_events: { write: I },
  admin_product_english_reviews: { write: I },
  admin_proxy_publication_audit_events: { write: I },
  // Admin のログイン (ADR 0003, 0066): sessions of admins signed in with Google; the mail job deletes ended ones.
  admin_sessions: { write: IUD },
  // DELETE: the mail job removes grants and sessions that can no longer open or read a booking.
  booking_access_grants: { write: IUD },
  // 出欠 (#107): one row per booking, its mark replaced when the host corrects it.
  booking_attendance: { write: IU },
  // 取消と返金 (#285 slice 7): commands are append-only; refunds and requests move through their states.
  booking_cancellation_commands: { write: I },
  booking_cancellation_requests: { write: IU },
  // 予約の日時変更 (#720): commands and the history of moves are append-only.
  booking_change_commands: { write: I },
  booking_changes: { write: I },
  // Short-lived, HMAC-only IP counters for public Checkout (#374); no address or guest reference is stored.
  booking_checkout_ip_buckets: { write: IUD },
  booking_guests: { write: IU },
  // Immutable after-booking logistics; DELETE is only used after the booking page's 30-day retention window.
  booking_meeting_guide_snapshots: { write: ID },
  booking_inventory_snapshots: { write: I },
  booking_refunds: { write: IU },
  booking_resource_occupancies: { write: I },
  booking_sessions: { write: IUD },
  bookings: { write: IU },
  calendar_commands: { write: I, updateColumns: ["created_at"] },
  calendar_outbox_events: { write: IU },
  calendar_reconciliation_ticks: { write: IU },
  channel_admin_commands: { write: I },
  channel_audit_events: { write: I },
  channel_desired_states: { write: IU },
  channel_ensured_slots: { write: IU },
  channel_external_accounts: { write: IU },
  channel_job_results: { write: I },
  channel_jobs: { write: IU },
  channel_listings: { write: IU },
  channel_provider_closure_confirmations: { write: I },
  channel_propagation_measurements: { write: IU },
  channel_propagation_targets: { write: IU },
  channel_runtime_incidents: { write: IU },
  channel_slot_retirements: { write: IU },
  channel_watchdog_state: { write: IU },
  channel_worker_accounts: { write: IU },
  channel_workers: { write: IU },
  experience_offer_prices: { write: IUD },
  // 検索での見つかり方 (#950): the daily job replaces the last days (DELETE then INSERT) and deletes days older than two years.
  experience_search_daily: { write: ID },
  experience_search_ingestion: { write: IU },
  experience_search_queries_daily: { write: ID },
  experience_product_sale_terms: { write: IU },
  experience_product_sales_plan_versions: { write: I },
  experience_product_sales_plan_states: { write: IU },
  experience_sales_plan_transition_checkouts: { write: IU },
  experience_product_media_assets: { write: I },
  experience_product_media_selection: { write: ID },
  // Provider originals are append-only except for revoking the replaced or removed asset.
  experience_provider_media_assets: { write: IU },
  experience_provider_media_selection: { write: IUD },
  experience_provider_media_state: { write: IU },
  // Admin-confirmed public identity is provider-owned, not seller- or membership-owned.
  experience_provider_public_profiles: { write: IU },
  // How a provider was registered by its own OWNER (#707): written with the provider, never changed.
  experience_provider_self_registrations: { write: I },
  experience_product_publication_media: { write: I },
  // Immutable public copies are inserted; state and short-lived NIHO/Connect readiness move independently.
  experience_product_publications: { write: I },
  experience_product_booking_guides: { write: IU },
  experience_product_publication_states: { write: IU },
  // When bookings of a published page opened and stopped (#705): append-only, the state row is the truth.
  experience_product_booking_events: { write: I },
  experience_products: { write: IU },
  // Support case content is private to current Admins; its event ledger stores only actor/action/outcome metadata.
  experience_support_cases: { write: IU },
  experience_support_case_commands: { write: I, updateColumns: ["created_at"] },
  experience_support_case_events: { write: I },
  // Notification producers are database triggers in the booking transaction; each Admin's read is append-only.
  experience_support_admin_notifications: { write: I },
  experience_support_admin_notification_reads: { write: I },
  // Financial snapshots are updated by the reconciliation worker; transfer commands remain durable and auditable.
  experience_booking_settlements: { write: IU },
  experience_settlement_commands: { write: IU },
  // A host workspace is created only after the BFF verifies the current NIHO OWNER.
  // A seller mapping is operator-provisioned; the BFF binds OWNER after the current NIHO identity matches it.
  // 運営停止 (#711): the three columns move together, by the store's suspend / clear only.
  // 閉じる (#942, 0116): closed_at and closed_by_actor_id are written once, by the store's close only (a trigger refuses changing them).
  experience_providers: {
    write: I,
    updateColumns: ["created_at", "operations_suspended_at", "operations_suspension_code", "operations_suspended_by_actor_id", "closed_at", "closed_by_actor_id"],
  },
  // The log of those suspensions and lifts (#711): append-only.
  experience_provider_operations_events: { write: I },
  // ホストを閉じた記録 (#942, 0116): one row per closed host, written with the close; a trigger refuses any change.
  experience_provider_closures: { write: I },
  // The office's suspension and reactivation of a host account (#711): append-only.
  host_account_operation_events: { write: I },
  // 受取口座 (#710, 0095): a row is reserved before Stripe is asked and its account ID written once (a trigger refuses any other
  // change, and DELETE); retiring is the office's act (connect-account-retirement.ts, operator-only). The last state read is replaced.
  experience_connect_accounts: { write: I, updateColumns: ["stripe_account_ref"] },
  experience_connect_account_snapshots: { write: IU },
  // 代理受領の送金 (#725, 0097): one row per booking, moved by the payout job and the office's tools (a trigger refuses deleting and changing the
  // facts); a taking-back after a payout is inserted and moved; the offsets and the events are append-only.
  experience_agent_payouts: { write: IU },
  // NIHOサポート 15% の月次の報酬 (#507, migration 0103): statements and their lines are replaced while open, a command is only inserted, the transfer moves forward.
  experience_support_payout_statements: { write: IU },
  experience_support_payout_lines: { write: IUD },
  experience_support_payout_commands: { write: I },
  experience_support_payout_transfers: { write: IU },
  experience_support_payout_events: { write: I },
  experience_agent_payout_adjustments: { write: IU },
  experience_agent_payout_offsets: { write: I },
  experience_agent_payout_events: { write: I },
  // Notices to the office's mailbox (#711): one row per host and kind, claimed and reported by the mail job.
  experience_office_notices: { write: IU },
  experience_channel_office_notices: { write: IU },
  // 出欠 of OTA bookings (#194 PR B, 0039): one row per reservation, its mark replaced when the host corrects it.
  external_reservation_attendance: { write: IU },
  external_reservation_conflict_cases: { write: IU },
  external_reservation_conflict_members: { write: IU },
  // OTA の予約者 (#194): the ledger keeps what a reader sent; the mail job's erasure blanks it (no DELETE).
  external_reservation_guests: { write: IU },
  external_reservation_inventory_snapshots: { write: I },
  external_reservation_listing_health: { write: IU },
  external_reservation_read_dispatch_states: { write: IU },
  external_reservation_read_manifest_occurrences: { write: I },
  external_reservation_reads: { write: IU },
  external_reservation_receipts: { write: I },
  external_reservation_resource_occupancies: { write: I },
  external_reservation_revisions: { write: I },
  external_reservation_window_facts: { write: I },
  external_reservation_window_page_receipts: { write: IU },
  external_reservations: { write: IU },
  google_busy_intervals: { write: ID },
  // What the booking-events job wrote to each booking calendar (#238): claimed, then marked written or absent.
  google_booking_calendar_events: { write: IU },
  google_channel_activation_commands: { write: I },
  google_channel_anchor_journals: { write: IU },
  google_channel_deliveries: { write: IU },
  google_channel_output_bindings: { write: I, updateColumns: ["active", "binding_version", "initialize_missing_open_anchor", "updated_at"] },
  google_channel_setup_journals: { write: IU },
  google_airbnb_propagation_waits: { write: IU },
  guest_question_messages: { write: IU },
  guest_question_reply_tokens: { write: IU },
  // DELETE: the mail job erases a question a year after its last message; its messages and reply
  // links go by ON DELETE CASCADE, which PostgreSQL runs as the table owner.
  guest_question_threads: { write: IUD },
  // 団体・個別の相談 (#532, 0074): kept, edited by hand in the Admin console and mailed; v0 deletes by hand with a
  // separate operator role (docs/group-inquiry.md), so no DELETE here. The mail rows are removed with the inquiry (CASCADE).
  group_inquiries: { write: IU },
  group_inquiry_mails: { write: IU },
  // 街の人 (#564, #680): the Admin manages featured-listing metadata; profile drafts and public versions have separate tables.
  experience_people_listings: { write: IUD },
  // Read-only history retained for old people-page assignments; new product selections use the member-profile relation.
  experience_people_listing_experiences: { write: [] },
  // 体験のメンバー (#680): an OWNER replaces the selected members as a whole (delete and insert).
  experience_product_member_profiles: { write: ID },
  guest_review_invitations: { write: IU },
  guest_reviews: { write: IU },
  // PII-free post-accept mail feedback; DELETE with the booking guest's PII erasure.
  guest_mail_delivery_feedback: { write: ID, updateColumns: ["created_at"] },
  guide_admin_command_receipts: { write: I },
  guide_articles: { write: IU },
  guide_categories: { write: IU },
  guide_draft_product_links: { write: ID },
  guide_legacy_slug_reservations: { write: [] },
  guide_media_assets: { write: IU },
  guide_product_link_invitations: { write: IU },
  guide_product_link_memberships: { write: IU },
  guide_publication_media: { write: I },
  guide_publication_product_links: { write: I },
  guide_publications: { write: IU },
  guide_writer_grants: { write: IU },
  // ホストのアカウント (ADR 0003, 0064): an account is suspended, never deleted. Sign-in link requests (their own mail
  // queue) and sessions are deleted by the mail job once they can no longer open or read anything.
  host_accounts: { write: IU },
  // 本人がアカウントを消した記録 (#942, 0117): one row per deleted account, written with the deletion; a trigger refuses any change.
  host_account_deletions: { write: I },
  // NIHO アカウントとの結び付け (#593, 0083): a binding is added, then its last sign-in and its unlinking are marked; never deleted.
  // The audit trail of bindings is append-only.
  host_account_identities: { write: I, updateColumns: ["last_login_at", "unlinked_at"] },
  host_account_identity_events: { write: I },
  // ホストの招待リンク (#596, 0084): created, minted and opened, then used up or superseded; never deleted.
  host_account_invitations: { write: IU },
  host_login_requests: { write: IUD },
  // ホストへのメールの宛先 (#194, 0038): the sign-in's copy and the host's choice; DELETE when access ends (the mail job).
  host_notification_address_confirmations: { write: IUD },
  host_notification_addresses: { write: IUD },
  host_push_subscriptions: { write: IUD },
  host_sessions: { write: IUD },
  inventory_resources: { write: IU },
  managed_booking_disputes: { write: IU },
  managed_booking_dispute_events: { write: I },
  managed_provider_compensations: { write: IU },
  managed_provider_compensation_events: { write: I },
  // 商品の分類 (#529, 0075): the product's OWNER or the office sets the whole row; never deleted.
  experience_product_classifications: { write: IU },
  // 開催回の担当 (#535, 0073): a term is opened, then released or given an agreed fee; its history is append-only.
  occurrence_assignment_commands: { write: I },
  occurrence_assignment_events: { write: I },
  occurrence_assignments: { write: I, updateColumns: ["released_at", "agreed_fee_yen", "agreed_fee_set_at"] },
  // 運営の CLI (#576): the audit trail of changes an admin made from the command line; written once, never changed.
  operator_cli_requests: { write: I },
  // Read by the host notification and guest mail jobs, which also mark rows done and move their lease.
  outbox_messages: { write: IU },
  // Append-only; the ledger trigger also rejects mutation.
  payment_ledger_entries: { write: I },
  // 予約の日時変更 (#720): a product's switch for guest changes (no row: ON).
  product_guest_change_settings: { write: IU },
  product_inventory_resources: { write: ID },
  product_inventory_settings: { write: IU },
  product_operator_audit_events: { write: I },
  product_operator_commands: { write: I },
  product_operator_grants: { write: IU },
  product_operator_invitations: { write: IU },
  // 設定 › カレンダー's bookings feed (#109): issued again in place, deleted when the OWNER stops it.
  provider_calendar_feeds: { write: IUD },
  provider_google_calendar_inventory: { write: ID, updateColumns: ["fetched_at"] },
  provider_google_calendars: { write: IUD },
  provider_google_connections: { write: IUD },
  // The publication BFF binds only the verified NIHO identity to its explicitly mapped Experience seller.
  provider_memberships: { write: IU },
  provider_notification_preferences: { write: IU },
  // Reservation-free interpreting is enabled per provider by its current OWNER (#758, migration 0107).
  provider_standalone_translation_settings: { write: IU },
  // Experience-native team CAS. Receipts are append-only; revisions and fixed-hour lookup buckets are upserted.
  provider_team_commands: { write: I },
  provider_team_resolve_buckets: { write: IU },
  provider_team_revisions: { write: IU },
  // メンバーの招待 (#636, 0088): created, minted, opened, then accepted, revoked or run out; never deleted.
  provider_team_invitations: { write: IU },
  // 受取口座の利用同意 (ADR 0003, 0065): the current host-account OWNER records a consent; a withdrawal or a replacement
  // only marks the active row revoked (the rows are the consent's history: no DELETE, no other column changes).
  provider_payout_account_consents: { write: I, updateColumns: ["revoked_at", "revoked_by_actor_id"] },
  // 代理受領の同意 (#725, 0096): the same shape. The OWNER's consent is inserted; a withdrawal only marks the active row revoked
  // (a trigger refuses DELETE, any other column, and a second seller reference for the provider).
  provider_agent_sales_consents: { write: I, updateColumns: ["revoked_at", "revoked_by_host_account_id"] },
  provider_publication_readiness: { write: IU },
  // Current OWNER writes only explicitly public seller fields. Idempotency receipts are append-only metadata
  // (actor, request fingerprint, action and applied version) and never duplicate disclosure/contact bodies.
  provider_seller_disclosures: { write: IU },
  provider_seller_disclosure_commands: { write: I },
  // 販売者表示の写し (#942, 0116): written by the close before the disclosure's personal fields are erased; kept 7 years, never changed.
  provider_seller_disclosure_snapshots: { write: I },
  // ホスト紹介文 (#146): the current OWNER saves and withdraws (DELETE) the provider's one public bio. No history.
  provider_host_bios: { write: IUD },
  // Member profile drafts, current public snapshots and proxy-input permissions (#680).
  // DELETE: deleting one's account (#942) erases one's own profiles (their name, text and photo), drafts and published copies alike.
  experience_provider_member_profiles: { write: IUD },
  experience_provider_member_profile_publications: { write: IUD },
  experience_provider_member_proxy_permissions: { write: IU },
  // Explicit Connect lookup mappings and host-account sellers (0065) are written by the operator registration scripts
  // (the migration identity). The runtime inserts one profile only, for the host's own Stripe account (0099, #726: a trigger
  // refuses any other insert from a role that is not the table's owner). The BFF's FOR SHARE needs UPDATE on a non-identity
  // timestamp column to lock the matched row; no runtime path changes it.
  experience_host_seller_profiles: { write: I, updateColumns: ["updated_at"] },
  provider_sale_settings: { write: IU },
  resource_google_busy_intervals: { write: ID },
  resource_google_calendars: { write: IU },
  resource_google_sync_receipts: { write: I },
  resource_google_watch_channels: { write: IU },
  schedule_occurrence_overrides: { write: IU },
  schedule_occurrence_sales_states: { write: IU },
  schedule_occurrences: { write: IU },
  schedule_rules: { write: IU },
  stripe_webhook_events: { write: I },
  // 旅行者のアカウント (#597, 0085): made at the first sign-in, then its last sign-in and suspension are marked; its sessions end and are cleaned up.
  traveler_accounts: { write: IU },
  // 分析の数え始め (#945): 日ごとの数は、集計の job が足し（INSERT … ON CONFLICT DO UPDATE）、2年を越えたら消す。
  traveler_metric_daily: { write: IUD },
  // 生のできごと：公開の受け口が足し、集計の job が日ごとの数にしてから消す（最大2日）。IP・URL・個人情報は持たない。
  traveler_metric_events: { write: ID },
  traveler_sessions: { write: IUD },
  // 共有リンクの印 (#945)：分析タブ（#946）で OWNER が作り・消す。置き場所の名前は変えない（作り直す）。
  traveler_share_links: { write: ID },
});

/** Owned by the migration role; the runtime may read only migration names for deployment preflight. */
export const MIGRATION_LEDGER_TABLE = "experience_schema_migrations";
export const MIGRATION_LEDGER_READ_COLUMNS = Object.freeze(["name"]);

// Store sources that only the operator's scripts run, with the migration identity (never the runtime).
// `runtime-grants.test.ts` leaves them out of the runtime scan and checks that web and the public store
// entrypoint never reach them.
export const OPERATOR_ONLY_SOURCES = Object.freeze([
  "packages/experience-store/src/site-sale-registration.ts",
  "packages/experience-store/src/host-seller-provisioning.ts",
  "packages/experience-store/src/legacy-guide-import.ts",
  "packages/experience-store/src/connect-account-retirement.ts",
]);
