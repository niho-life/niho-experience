import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import type { Pool } from "pg";
import { StoreAccessDeniedError, StoreConflictError } from "../src/errors.ts";
import { ExperiencePublicationRepository } from "../src/experience-publication.ts";
import { GuideRepository } from "../src/guides.ts";
import { HostAccountDeletionRepository } from "../src/host-account-deletion.ts";
import { HostAccounts } from "../src/host-accounts.ts";
import { MemberProfileRepository } from "../src/member-profiles.ts";
import { PeopleListingRepository } from "../src/people-listings.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";

/** A person deletes their own host account (#942, the third PR; ADR 0004 §12). Synthetic data only. */
const databaseUrl = process.env.TEST_DATABASE_URL;
const ADMIN = { actorId: "adm_synthetic_deletion" } as const;
const PERSON = `hst_${"d1".repeat(16)}`;
const OTHER_OWNER = `hst_${"d2".repeat(16)}`;
const NEXT_OWNER = `hst_${"d3".repeat(16)}`;
const NIHO_SUBJECT = "niho-user-synthetic-deletion";
const JA = { role: "合成の役割", area: "長谷", quote: null, intro: "合成の紹介文です。" };

const total = async (pool: Pool, sql: string, params: unknown[] = []) => Number((await pool.query<{ n: string }>(sql, params)).rows[0]!.n);
const single = async (pool: Pool, sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0] as Record<string, unknown> | undefined;

async function account(pool: Pool, id: string) {
  await pool.query("INSERT INTO host_accounts (id,email,email_key,status,created_at,updated_at) VALUES ($1,$2,$2,'ACTIVE',clock_timestamp(),clock_timestamp())", [id, `${id}@example.test`]);
}

async function member(pool: Pool, providerId: string, id: string, role: string) {
  await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ($1,$2,$3,true)", [providerId, id, role]);
}

async function provider(pool: Pool, name: string): Promise<string> {
  return (await new ExperiencePublicationRepository(pool).createAdminProvider(ADMIN, { publicDisplayName: name, providerKind: "PERSON", consentVersion: "public-profile-v1" })).providerId;
}

/**
 * The person owns `owned` (with an article about it, published) and is a co-host of `joined` (with a public profile and a 街の人 listing),
 * bound to a NIHO account, signed in, with mail and push. Synthetic.
 */
async function person(pool: Pool) {
  for (const id of [PERSON, OTHER_OWNER, NEXT_OWNER]) await account(pool, id);
  const owned = await provider(pool, "Synthetic Owned Host");
  const joined = await provider(pool, "Synthetic Joined Host");
  await member(pool, owned, PERSON, "OWNER");
  await member(pool, joined, OTHER_OWNER, "OWNER");
  await member(pool, joined, PERSON, "COHOST");

  const profiles = new MemberProfileRepository(pool);
  const ref = { providerId: joined, memberId: PERSON };
  const saved = await profiles.save(ref, { name: "合成の人", ja: JA, en: null, photo: null, expectedVersion: null });
  const photoId = randomUUID();
  const withPhoto = await profiles.addPhoto(ref, saved.draft!.version, "合成写真", { id: photoId, objectKey: `experience-provider-media/${photoId}.jpg`, sourceRefHash: "a".repeat(64), width: 800, height: 800, byteSize: 4096 });
  await profiles.publish(ref, withPhoto.draft!.version, true);
  await new PeopleListingRepository(pool).adminSave(ADMIN.actorId, null, null, ref, { slug: "deleting-person", sortOrder: 100 });

  await pool.query("INSERT INTO guide_categories (slug,label_en,label_ja,display_order,active) VALUES ('walks','Walks','歩く',10,true) ON CONFLICT DO NOTHING");
  const guides = new GuideRepository(pool);
  const author = { name: "合成 花子", role: "合成のホスト", bio: "使い捨てのDBテスト用の紹介です。" };
  const content = { language: "ja" as const, markdown: "## 屋根の下で\n\n雨の日は、手を動かす体験がいいです。", author };
  const article = await guides.createArticle(PERSON, { id: "deleting-guide", slug: "deleting-guide", subject: { kind: "PROVIDER", providerId: owned }, title: "雨の日の鎌倉", categorySlug: "walks", content });
  const draft = await guides.saveDraft(PERSON, article.id, { slug: article.slug, title: article.title, description: "雨の日の過ごし方。", categorySlug: "walks", content }, article.revision);
  await guides.commitPublication(PERSON, article.id, { expectedRevision: draft.revision, visibility: "PUBLIC" });

  await pool.query(
    "INSERT INTO host_account_identities (host_account_id,provider,subject,linked_via,linked_at) VALUES ($1,'NIHO',$2,'SETTINGS',clock_timestamp())",
    [PERSON, NIHO_SUBJECT]);
  await pool.query(
    `INSERT INTO host_sessions (session_hash,session_ref,host_account_id,session_version,created_at,authenticated_at,last_seen_at,idle_expires_at,absolute_expires_at,profile_name)
     VALUES ($1,$2::uuid,$3,1,now(),now(),now(),now()+interval '14 days',now()+interval '30 days','合成の人')`,
    [randomBytes(32), randomUUID(), PERSON]);
  await pool.query("INSERT INTO host_notification_addresses (host_identity_id,login_email,login_email_at) VALUES ($1,$2,clock_timestamp())", [PERSON, `${PERSON}@example.test`]);
  await pool.query("INSERT INTO host_push_subscriptions (host_identity_id,connection_id,endpoint,p256dh,auth,device_label) VALUES ($1,'conn','https://push.example.test/person',$2,$3,'iphone')", [PERSON, "P".repeat(87), "A".repeat(22)]);
  await pool.query("INSERT INTO guide_writer_grants (niho_user_id,granted_by_actor_id) VALUES ($1,$2)", [PERSON, ADMIN.actorId]);
  return { owned, joined, photoId };
}

describe("Deleting one's host account (#942)", { skip: databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false }, () => {
  it("waits until the person owns no open host, then erases what identifies them and keeps the records; a second press changes nothing", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "host_account_delete");
    const { pool } = db;
    try {
      const { owned, joined, photoId } = await person(pool);
      const deletion = new HostAccountDeletionRepository(pool);
      const people = new PeopleListingRepository(pool);
      assert.equal((await people.getPublicBySlug("deleting-person"))?.name, "合成の人");

      // Still the OWNER of an open host: close it first. Nothing changes.
      assert.deepEqual(await deletion.delete({ hostAccountId: PERSON, commandId: randomUUID() }), { outcome: "BLOCKED", ownerOf: [owned] });
      assert.equal((await single(pool, "SELECT email IS NOT NULL AS email FROM host_accounts WHERE id=$1", [PERSON]))?.email, true);

      // The host gets another OWNER (as the office would do): the person's article about it is still published.
      await pool.query("UPDATE provider_memberships SET active=false WHERE provider_id=$1 AND member_identity_id=$2", [owned, PERSON]);
      await member(pool, owned, NEXT_OWNER, "OWNER");
      assert.equal((await single(pool, "SELECT status FROM guide_articles WHERE id='deleting-guide'"))?.status, "PUBLISHED");

      const commandId = randomUUID();
      const result = await deletion.delete({ hostAccountId: PERSON, commandId });
      assert.equal(result.outcome, "DELETED");
      if (result.outcome !== "DELETED") return;
      assert.deepEqual(result.summary, {
        memberships: 1, memberProfiles: 1, peopleListings: 1, photos: 1, articlesStopped: 1, authorsErased: 1, writerGrants: 1, operatorGrants: 0,
        nihoBindings: 1, sessions: 1, signInLinks: 0, accountInvitations: 0, notificationAddresses: 1, pushSubscriptions: 1,
      });

      // The account: no address, suspended, marked deleted; its ID stays.
      assert.deepEqual(await single(pool, "SELECT email,email_key,status,deleted_at IS NOT NULL AS deleted FROM host_accounts WHERE id=$1", [PERSON]),
        { email: null, email_key: null, status: "SUSPENDED", deleted: true });
      // The other host: the person left it (dated, why), its team moved on.
      assert.deepEqual(await single(pool, "SELECT active,ended_reason FROM provider_memberships WHERE provider_id=$1 AND member_identity_id=$2", [joined, PERSON]),
        { active: false, ended_reason: "LEFT" });
      assert.equal(await total(pool, "SELECT version AS n FROM provider_team_revisions WHERE provider_id=$1", [joined]), 1);
      // The profile is gone (name, text, photo), and so is the listing.
      assert.equal(await total(pool, "SELECT count(*) AS n FROM experience_provider_member_profiles WHERE member_id=$1", [PERSON]), 0);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM experience_provider_member_profile_publications WHERE member_id=$1", [PERSON]), 0);
      assert.equal((await single(pool, "SELECT state FROM experience_provider_media_assets WHERE id=$1", [photoId]))?.state, "REVOKED");
      assert.equal(await people.getPublicBySlug("deleting-person"), null);
      // Decision B: the article stopped and lost its author line; the published version is kept as it was.
      const article = await single(pool, "SELECT status,content ? 'author' AS has_author FROM guide_articles WHERE id='deleting-guide'");
      assert.deepEqual(article, { status: "STOPPED", has_author: false });
      assert.equal(await total(pool, "SELECT count(*) AS n FROM guide_publications WHERE article_id='deleting-guide' AND content ? 'author'"), 1);
      // The NIHO binding ended (its ID only in the audit trail), sign-ins and grants ended, mail and push gone.
      assert.equal(await total(pool, "SELECT count(*) AS n FROM host_account_identities WHERE host_account_id=$1 AND unlinked_at IS NULL", [PERSON]), 0);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM host_account_identity_events WHERE host_account_id=$1 AND event_kind='UNLINKED'", [PERSON]), 1);
      assert.deepEqual(await single(pool, "SELECT revoked_at IS NOT NULL AS revoked,profile_name FROM host_sessions WHERE host_account_id=$1", [PERSON]), { revoked: true, profile_name: null });
      assert.equal(await total(pool, "SELECT count(*) AS n FROM host_notification_addresses WHERE host_identity_id=$1", [PERSON]), 0);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM host_push_subscriptions WHERE host_identity_id=$1", [PERSON]), 0);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM guide_writer_grants WHERE niho_user_id=$1 AND active", [PERSON]), 0);
      // The record of the deletion, counts only.
      assert.deepEqual(await single(pool, "SELECT command_id::text,summary FROM host_account_deletions WHERE host_account_id=$1", [PERSON]), { command_id: commandId, summary: result.summary });

      // A second press: nothing changes.
      assert.deepEqual(await deletion.delete({ hostAccountId: PERSON, commandId: randomUUID() }), { outcome: "ALREADY_DELETED", deletedAtUtc: result.deletedAtUtc });
      assert.equal(await total(pool, "SELECT count(*) AS n FROM host_account_deletions"), 1);

      // Deleted for good: no new binding, no membership, no reactivation, the mark stays, the record does not change.
      const refused = { code: "23514" };
      await assert.rejects(pool.query("INSERT INTO host_account_identities (host_account_id,provider,subject,linked_via,linked_at) VALUES ($1,'NIHO','niho-user-other','SETTINGS',clock_timestamp())", [PERSON]), refused);
      await assert.rejects(pool.query("UPDATE provider_memberships SET active=true WHERE provider_id=$1 AND member_identity_id=$2", [joined, PERSON]), refused);
      await assert.rejects(new HostAccounts(pool).reactivateHostAccount({ hostAccountId: PERSON, nowUtc: new Date().toISOString(), actorId: ADMIN.actorId }), StoreConflictError);
      await assert.rejects(pool.query("UPDATE host_accounts SET deleted_at=NULL WHERE id=$1", [PERSON]), refused);
      await assert.rejects(pool.query("UPDATE host_account_deletions SET summary='{}' WHERE host_account_id=$1", [PERSON]), refused);
      // The same NIHO account can be bound to a new account.
      await account(pool, `hst_${"d9".repeat(16)}`);
      await pool.query("INSERT INTO host_account_identities (host_account_id,provider,subject,linked_via,linked_at) VALUES ($1,'NIHO',$2,'SETTINGS',clock_timestamp())", [`hst_${"d9".repeat(16)}`, NIHO_SUBJECT]);
    } finally {
      await db.dispose();
    }
  });

  it("refuses an unknown or suspended account, and deletes once when pressed twice at the same moment", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "host_account_delete_twice", { max: 4 });
    const { pool } = db;
    try {
      await person(pool);
      const deletion = new HostAccountDeletionRepository(pool);
      await assert.rejects(deletion.delete({ hostAccountId: `hst_${"0f".repeat(16)}`, commandId: randomUUID() }), StoreAccessDeniedError);
      await pool.query("UPDATE provider_memberships SET active=false WHERE member_identity_id=$1 AND role='OWNER'", [PERSON]);
      const results = await Promise.all([randomUUID(), randomUUID()].map((commandId) => deletion.delete({ hostAccountId: PERSON, commandId })));
      assert.deepEqual(results.map((result) => result.outcome).sort(), ["ALREADY_DELETED", "DELETED"]);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM host_account_deletions"), 1);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM host_account_identity_events WHERE event_kind='UNLINKED'"), 1);

      await account(pool, `hst_${"0e".repeat(16)}`);
      await pool.query("UPDATE host_accounts SET status='SUSPENDED',suspended_at=clock_timestamp() WHERE id=$1", [`hst_${"0e".repeat(16)}`]);
      await assert.rejects(deletion.delete({ hostAccountId: `hst_${"0e".repeat(16)}`, commandId: randomUUID() }), StoreAccessDeniedError);
    } finally {
      await db.dispose();
    }
  });

  it("leaves everything as it was when a step fails part-way", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "host_account_delete_rollback");
    const { pool } = db;
    try {
      const { owned } = await person(pool);
      await pool.query("UPDATE provider_memberships SET active=false WHERE provider_id=$1 AND member_identity_id=$2", [owned, PERSON]);
      const snapshot = async () => ({
        account: await single(pool, "SELECT email IS NOT NULL AS email,status,deleted_at FROM host_accounts WHERE id=$1", [PERSON]),
        memberships: await total(pool, "SELECT count(*) AS n FROM provider_memberships WHERE member_identity_id=$1 AND active", [PERSON]),
        profiles: await total(pool, "SELECT count(*) AS n FROM experience_provider_member_profiles WHERE member_id=$1", [PERSON]),
        article: (await single(pool, "SELECT status FROM guide_articles WHERE id='deleting-guide'"))?.status,
        binding: await total(pool, "SELECT count(*) AS n FROM host_account_identities WHERE host_account_id=$1 AND unlinked_at IS NULL", [PERSON]),
        sessions: await total(pool, "SELECT count(*) AS n FROM host_sessions WHERE host_account_id=$1 AND revoked_at IS NULL", [PERSON]),
        addresses: await total(pool, "SELECT count(*) AS n FROM host_notification_addresses WHERE host_identity_id=$1", [PERSON]),
      });
      const before = await snapshot();
      assert.deepEqual(before, { account: { email: true, status: "ACTIVE", deleted_at: null }, memberships: 1, profiles: 1, article: "PUBLISHED", binding: 1, sessions: 1, addresses: 1 });
      await pool.query(`CREATE FUNCTION synthetic_deletion_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic fault'; END; $$`);
      await pool.query("CREATE TRIGGER synthetic_deletion_fault BEFORE INSERT ON host_account_deletions FOR EACH ROW EXECUTE FUNCTION synthetic_deletion_fault()");
      const deletion = new HostAccountDeletionRepository(pool);
      await assert.rejects(deletion.delete({ hostAccountId: PERSON, commandId: randomUUID() }), /synthetic fault/);
      assert.deepEqual(await snapshot(), before);
      await pool.query("DROP TRIGGER synthetic_deletion_fault ON host_account_deletions");
      assert.equal((await deletion.delete({ hostAccountId: PERSON, commandId: randomUUID() })).outcome, "DELETED");
    } finally {
      await db.dispose();
    }
  });

  it("makes a membership given while a deletion is under way wait for it, then refuses it", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "host_account_delete_race", { max: 4 });
    const { pool } = db;
    try {
      await account(pool, PERSON);
      await account(pool, OTHER_OWNER);
      const elsewhere = await provider(pool, "Synthetic Inviting Host");
      await member(pool, elsewhere, OTHER_OWNER, "OWNER");
      const deleting = await db.extraPool().connect();
      try {
        // What the deletion holds on the account row, and its mark not yet committed.
        await deleting.query("BEGIN");
        await deleting.query("SELECT 1 FROM host_accounts WHERE id=$1 FOR UPDATE", [PERSON]);
        await deleting.query("UPDATE host_accounts SET email=NULL,email_key=NULL,status='SUSPENDED',suspended_at=clock_timestamp(),deleted_at=clock_timestamp() WHERE id=$1", [PERSON]);
        const joining = pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ($1,$2,'COHOST',true)", [elsewhere, PERSON]);
        const outcome = joining.then(() => "joined", (error: { code?: string }) => error.code ?? "error");
        for (let tries = 0; ; tries += 1) {
          if (await total(pool, "SELECT count(*) AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'") > 0) break;
          if (tries > 200) throw new Error("The membership never waited for the deletion.");
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        await deleting.query("COMMIT");
        assert.equal(await outcome, "23514");
      } finally {
        deleting.release();
      }
    } finally {
      await db.dispose();
    }
  });
});
