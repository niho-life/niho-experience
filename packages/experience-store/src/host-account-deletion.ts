import type { Pool, PoolClient } from "pg";
import { StoreAccessDeniedError, StoreValidationError } from "./errors.ts";
import { lockAccountBindingsIn, unlinkForAccountDeletionIn } from "./host-account-identities.ts";
import { FORGET_ACCOUNT_PUSH, isHostAccountId, lockHostOwnerIn, REVOKE_ACCOUNT_SESSIONS } from "./host-accounts.ts";
import { lockTeam } from "./host-team.ts";
import { isoValue, type DbRow } from "./rows.ts";
import { withTransaction } from "./transaction.ts";

/*
 * 本人がホストのアカウントを消す (#942, the third part; ADR 0004 §12; owner decisions A and B, 2026-12-02). Possible once the person is the
 * OWNER of no host that is still open: a host is closed first (ProviderClosureRepository.close), so its bookings and money are settled.
 * Everything below happens in one transaction, or (on any failure) nothing. The account row and its ID (hst_) stay, for the records that
 * name it (bookings, consents, published versions, audit trails); what identifies the person goes.
 */

/** What deleting took away, by count only (no names, contacts or NIHO IDs). Written to the deletion record. */
export interface HostAccountDeletionSummary {
  /** Memberships the person left (hosts that are still open). */
  readonly memberships: number;
  /** Member profiles erased (name, text, photo; drafts and published copies), and their 街の人 listings. */
  readonly memberProfiles: number;
  readonly peopleListings: number;
  /** Photos of those profiles revoked: the media cleanup job deletes their files. */
  readonly photos: number;
  /** The person's published articles stopped, and the articles whose author lines (name, role, introduction) were erased (decision B). */
  readonly articlesStopped: number;
  readonly authorsErased: number;
  /** Writer and product-operator grants ended. */
  readonly writerGrants: number;
  readonly operatorGrants: number;
  /** The NIHO binding ended (0 or 1). */
  readonly nihoBindings: number;
  /** Sign-ins ended, unused sign-in links and invitation links ended. */
  readonly sessions: number;
  readonly signInLinks: number;
  readonly accountInvitations: number;
  /** Mail addresses and push subscriptions deleted. */
  readonly notificationAddresses: number;
  readonly pushSubscriptions: number;
}

export type HostAccountDeletionResult =
  | { readonly outcome: "DELETED"; readonly deletedAtUtc: string; readonly summary: HostAccountDeletionSummary }
  /** Deleted already (a second press, another tab): nothing changed. */
  | { readonly outcome: "ALREADY_DELETED"; readonly deletedAtUtc: string }
  /** The person is still the OWNER of these open hosts: close them first. Nothing changed. */
  | { readonly outcome: "BLOCKED"; readonly ownerOf: readonly string[] };

const COMMAND_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function rowCount(client: PoolClient, sql: string, params: readonly unknown[]): Promise<number> {
  const result = await client.query(sql, params as unknown[]);
  return result.rowCount ?? 0;
}

/** The person's member profiles in every host: erased (drafts and published copies), their listings and their photos with them. */
async function eraseMemberProfiles(client: PoolClient, account: string): Promise<{ readonly profiles: number; readonly listings: number; readonly photos: number }> {
  const photos = await client.query<{ provider_id: string; asset_id: string }>(
    `SELECT photo_provider_id AS provider_id, photo_asset_id::text AS asset_id FROM experience_provider_member_profiles
      WHERE member_id=$1 AND photo_asset_id IS NOT NULL
     UNION
     SELECT photo_provider_id, photo_asset_id::text FROM experience_provider_member_profile_publications WHERE member_id=$1`,
    [account],
  );
  await client.query("DELETE FROM experience_product_member_profiles WHERE member_id=$1", [account]);
  const listings = await rowCount(client, "DELETE FROM experience_people_listings WHERE member_id=$1", [account]);
  await client.query("DELETE FROM experience_provider_member_profile_publications WHERE member_id=$1", [account]);
  await client.query("UPDATE experience_provider_member_proxy_permissions SET revoked_at=clock_timestamp() WHERE member_id=$1 AND revoked_at IS NULL", [account]);
  const profiles = await rowCount(client, "DELETE FROM experience_provider_member_profiles WHERE member_id=$1", [account]);
  let revoked = 0;
  for (const photo of photos.rows) {
    // Only a photo no other profile still shows (a profile shares no photo today; this keeps it so if one ever does).
    revoked += await rowCount(client,
      `UPDATE experience_provider_media_assets asset SET state='REVOKED'
        WHERE asset.id=$1::uuid AND asset.provider_id=$2 AND asset.state='READY'
          AND NOT EXISTS (SELECT 1 FROM experience_provider_media_selection selection WHERE selection.asset_id=asset.id)
          AND NOT EXISTS (SELECT 1 FROM experience_provider_member_profiles other WHERE other.photo_asset_id=asset.id)
          AND NOT EXISTS (SELECT 1 FROM experience_provider_member_profile_publications other WHERE other.photo_asset_id=asset.id AND other.withdrawn_at IS NULL)`,
      [photo.asset_id, photo.provider_id]);
  }
  return { profiles, listings, photos: revoked };
}

/** Deletes a host account at its own person's request (#942). */
export class HostAccountDeletionRepository {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  /**
   * Deletes `hostAccountId`, by its own session (the caller has checked a sign-in within 30 minutes), in one transaction:
   *
   * - Refused (BLOCKED, nothing changed) while the person is the OWNER of a host that is not closed: closing it is how its bookings and
   *   money are settled first.
   * - The person leaves every other host (`ended_reason='LEFT'`); their member profiles in every host are erased with their photos and
   *   listings; their published articles stop and every article of theirs loses its author lines, while the published versions stay as
   *   records (decision B); writer and product-operator grants end.
   * - The NIHO binding ends (recorded as UNLINKED); every sign-in, unused sign-in link and invitation link ends; mail addresses and push
   *   subscriptions are deleted; the email address goes from the account, which stays SUSPENDED with its deletion mark for good.
   * - Idempotent: deleted already gives ALREADY_DELETED. A later sign-in with the same NIHO account makes a new account.
   */
  async delete(input: { readonly hostAccountId: string; readonly commandId: string }): Promise<HostAccountDeletionResult> {
    if (!isHostAccountId(input?.hostAccountId)) throw new StoreValidationError("hostAccountId must be an Experience host account ID.");
    if (typeof input.commandId !== "string" || !COMMAND_ID.test(input.commandId)) throw new StoreValidationError("commandId must be a lowercase UUID.");
    const { hostAccountId: account, commandId } = input;
    return withTransaction(this.#pool, async (client) => {
      // The order the account's other writers take: its OWNER bindings, its NIHO binding, the account row, then each host's team.
      await lockHostOwnerIn(client, account);
      await lockAccountBindingsIn(client, account);
      const found = await client.query<DbRow>("SELECT status,deleted_at FROM host_accounts WHERE id=$1 FOR UPDATE", [account]);
      const row = found.rows[0];
      if (!row) throw new StoreAccessDeniedError();
      if (row.deleted_at !== null) return { outcome: "ALREADY_DELETED", deletedAtUtc: isoValue(row, "deleted_at") };
      if (row.status !== "ACTIVE") throw new StoreAccessDeniedError();

      const owned = await client.query<{ provider_id: string }>(
        `SELECT m.provider_id FROM provider_memberships m JOIN experience_providers p ON p.id=m.provider_id
          WHERE m.member_identity_id=$1 AND m.active AND m.role='OWNER' AND p.closed_at IS NULL
          ORDER BY m.provider_id COLLATE "C"`,
        [account],
      );
      if (owned.rows.length > 0) return { outcome: "BLOCKED", ownerOf: owned.rows.map((owner) => owner.provider_id) };
      const at = isoValue((await client.query<DbRow>("SELECT clock_timestamp() AS at")).rows[0]!, "at");

      // Every other host: the person leaves it, as 「抜ける」 does, each under its team lock (in a fixed order).
      const teams = await client.query<{ provider_id: string }>(
        `SELECT provider_id FROM provider_memberships WHERE member_identity_id=$1 AND active ORDER BY provider_id COLLATE "C"`,
        [account],
      );
      let memberships = 0;
      for (const team of teams.rows) {
        const revision = await lockTeam(client, team.provider_id);
        memberships += await rowCount(client,
          `UPDATE provider_memberships SET active=false,ended_reason='LEFT',updated_at=clock_timestamp()
            WHERE provider_id=$1 AND member_identity_id=$2 AND active`,
          [team.provider_id, account]);
        await client.query("UPDATE provider_team_revisions SET version=$2,updated_at=clock_timestamp() WHERE provider_id=$1", [team.provider_id, revision + 1]);
      }

      const profiles = await eraseMemberProfiles(client, account);

      // Decision B: the person's published articles stop, and no article of theirs keeps an author line. The published versions stay.
      const stopped = await rowCount(client,
        `UPDATE guide_articles SET status='STOPPED',current_publication_id=NULL,revision=revision+1,updated_at=clock_timestamp()
          WHERE creator_actor_id=$1 AND status='PUBLISHED'`,
        [account]);
      const authors = await rowCount(client,
        `UPDATE guide_articles SET content=content-'author',revision=revision+1,updated_at=clock_timestamp()
          WHERE creator_actor_id=$1 AND content ? 'author'`,
        [account]);
      const writerGrants = await rowCount(client,
        "UPDATE guide_writer_grants SET active=false,updated_at=clock_timestamp() WHERE niho_user_id=$1 AND active",
        [account]);
      const operatorGrants = await rowCount(client,
        `UPDATE product_operator_grants SET active=false,revoked_at=clock_timestamp(),version=version+1,updated_at=clock_timestamp()
          WHERE operator_identity_id=$1 AND active`,
        [account]);

      const nihoBindings = await unlinkForAccountDeletionIn(client, account, at);
      const sessions = await rowCount(client, REVOKE_ACCOUNT_SESSIONS, [account, at]);
      const pushSubscriptions = await rowCount(client, FORGET_ACCOUNT_PUSH, [account]);
      const signInLinks = await rowCount(client, "DELETE FROM host_login_requests WHERE host_account_id=$1", [account]);
      const accountInvitations = await rowCount(client,
        `UPDATE host_account_invitations SET revoked_at=GREATEST(clock_timestamp(),created_at)
          WHERE host_account_id=$1 AND consumed_at IS NULL AND revoked_at IS NULL`,
        [account]);
      const notificationAddresses = await rowCount(client, "DELETE FROM host_notification_addresses WHERE host_identity_id=$1", [account]);
      await client.query("DELETE FROM host_notification_address_confirmations WHERE host_identity_id=$1", [account]);

      const summary: HostAccountDeletionSummary = {
        memberships, memberProfiles: profiles.profiles, peopleListings: profiles.listings, photos: profiles.photos,
        articlesStopped: stopped, authorsErased: authors, writerGrants, operatorGrants, nihoBindings,
        sessions, signInLinks, accountInvitations, notificationAddresses, pushSubscriptions,
      };
      const deleted = await client.query<DbRow>(
        `UPDATE host_accounts
            SET email=NULL,email_key=NULL,email_verified_at=NULL,status='SUSPENDED',suspended_at=COALESCE(suspended_at,clock_timestamp()),
                session_version=session_version+1,deleted_at=clock_timestamp(),updated_at=GREATEST(updated_at,clock_timestamp())
          WHERE id=$1 RETURNING deleted_at`,
        [account]);
      await client.query(
        "INSERT INTO host_account_deletions (host_account_id,command_id,deleted_at,summary) VALUES ($1,$2::uuid,$3,$4::jsonb)",
        [account, commandId, deleted.rows[0]!.deleted_at, JSON.stringify(summary)]);
      return { outcome: "DELETED", deletedAtUtc: isoValue(deleted.rows[0]!, "deleted_at"), summary };
    });
  }
}
