import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import type { Pool, PoolClient } from "pg";
import { StoreAccessDeniedError, StoreConflictError } from "../src/errors.ts";
import { ExperiencePublicationRepository } from "../src/experience-publication.ts";
import { GuestQuestionRepository, bookingMessagesOpenSql } from "../src/guest-questions.ts";
import { GuideRepository } from "../src/guides.ts";
import { HostTeamRepository } from "../src/host-team.ts";
import { lockProviderInventory } from "../src/inventory.ts";
import { MemberProfileRepository } from "../src/member-profiles.ts";
import { PeopleListingRepository } from "../src/people-listings.ts";
import { ProviderClosureRepository } from "../src/provider-closure.ts";
import { ProviderHostBioRepository } from "../src/provider-host-bios.ts";
import { VISIBLE_PUBLICATIONS_CTE } from "../src/public-publication-scope.ts";
import { createIsolatedDatabase } from "./helpers/isolated-database.ts";

/** Closing a host (#942, the second PR): everything in one transaction, or nothing. Synthetic data only. */
const databaseUrl = process.env.TEST_DATABASE_URL;
const ADMIN = { actorId: "adm_synthetic_closure" } as const;
const OWNER = `hst_${"c1".repeat(16)}`;
const COHOST = `hst_${"c2".repeat(16)}`;
const OPERATOR = `hst_${"c3".repeat(16)}`;
const ELSEWHERE_OWNER = `hst_${"c4".repeat(16)}`;
const PRODUCT = "closing-product";
const GOOGLE_TOKEN = `v1.${"s".repeat(40)}`;
const JA = { role: "合成の役割", area: "長谷", quote: null, intro: "合成の紹介文です。" };

async function account(pool: Pool, id: string) {
  await pool.query("INSERT INTO host_accounts (id,email,email_key,status,created_at,updated_at) VALUES ($1,$2,$2,'ACTIVE',clock_timestamp(),clock_timestamp())", [id, `${id}@example.test`]);
}

async function member(pool: Pool, providerId: string, id: string, role: string) {
  await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ($1,$2,$3,true)", [providerId, id, role]);
}

/** A host with a selling page, an upcoming and a past session (no bookings yet). */
const HOST_NAME = "Synthetic Closing Host";

async function host(pool: Pool, name = HOST_NAME): Promise<string> {
  const { providerId } = await new ExperiencePublicationRepository(pool).createAdminProvider(ADMIN, { publicDisplayName: name, providerKind: "BUSINESS", consentVersion: "public-profile-v1" });
  await account(pool, OWNER);
  await member(pool, providerId, OWNER, "OWNER");
  await pool.query(
    `INSERT INTO experience_products (provider_id,id,slug,status,public_title,currency,unit_amount,cancellation_terms_ref,seller_niho_account_ref,stripe_connect_account_ref,seller_display_name)
     VALUES ($1,$2,$2,'PUBLISHED','Synthetic experience','JPY',5000,'terms','seller','acct_x','Seller')`, [providerId, PRODUCT],
  );
  const publication = await pool.query<{ id: string }>(
    `INSERT INTO experience_product_publications (provider_id,product_id,draft_version,slug,public_title,content,currency,unit_amount,cancellation_terms_ref,
       seller_niho_account_ref,stripe_connect_account_ref,seller_display_name,consent_version,published_by_actor_id,sale_terms_version,sale_terms_snapshot)
     VALUES ($1,$2,1,$2,'Synthetic experience','{}','JPY',5000,'terms','seller','acct_x','Seller','consent-v1',$3,1,'{"fixture":true}'::jsonb) RETURNING id::text`,
    [providerId, PRODUCT, OWNER],
  );
  await pool.query(
    "INSERT INTO experience_product_publication_states (provider_id,product_id,current_publication_id,booking_publication_id,first_published_at) VALUES ($1,$2,$3::bigint,$3::bigint,clock_timestamp())",
    [providerId, PRODUCT, publication.rows[0]!.id],
  );
  await pool.query(
    `INSERT INTO schedule_rules (provider_id,id,product_id,time_zone,starts_on,local_start_time,duration_minutes,capacity,
       booking_cutoff_minutes,busy_buffer_before_minutes,busy_buffer_after_minutes,recurrence)
     VALUES ($1,'rule-closing',$2,'Asia/Tokyo',current_date-30,'10:00',90,6,60,0,0,'{"kind":"DAILY"}')`,
    [providerId, PRODUCT],
  );
  for (const [occurrence, days] of [["occ-future", 3], ["occ-past", -3]] as const) {
    await pool.query(
      `INSERT INTO schedule_occurrences (provider_id,occurrence_id,product_id,rule_id,source_local_date,local_date,local_start_time,time_zone,
         start_at,end_at,duration_minutes,capacity,booking_cutoff_minutes,busy_buffer_before_minutes,busy_buffer_after_minutes,status,rescheduled,schedule_rule_version)
       VALUES ($1,$2,$3,'rule-closing',current_date+$4::int,current_date+$4::int,'10:00','Asia/Tokyo',
         (current_date+$4::int+time '10:00') AT TIME ZONE 'Asia/Tokyo',(current_date+$4::int+time '11:30') AT TIME ZONE 'Asia/Tokyo',90,6,60,0,0,'OPEN',false,1)`,
      [providerId, occurrence, PRODUCT, days],
    );
  }
  return providerId;
}

/** A hold on the upcoming session, written by `client` (inside its transaction when it has one). */
async function hold(client: Pool | PoolClient, providerId: string): Promise<void> {
  const publicId = randomUUID();
  await client.query(
    `INSERT INTO bookings (public_booking_id,provider_id,product_id,occurrence_id,status,seats,idempotency_key,hold_expires_at,
       occurrence_snapshot,pricing_snapshot,seller_snapshot,created_at)
     VALUES ($1,$2,$3,'occ-future','HOLD',1,$4,clock_timestamp()+interval '20 minutes',
       (SELECT jsonb_build_object('localDate', local_date::text,
                                  'startUtc', to_char(start_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                                  'endUtc', to_char(end_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
          FROM schedule_occurrences WHERE provider_id=$2 AND occurrence_id='occ-future'),
       '{}','{"chargeMode":"CONNECT_DIRECT"}'::jsonb,clock_timestamp())`,
    [publicId, providerId, PRODUCT, `key-${publicId}`],
  );
}

/** Everything a host shows and holds, as the screens would leave it. */
async function furnish(pool: Pool, providerId: string) {
  for (const id of [COHOST, OPERATOR, ELSEWHERE_OWNER]) await account(pool, id);
  await member(pool, providerId, COHOST, "COHOST");
  // The co-host also belongs to another host: they keep their mail address and push there.
  const { providerId: elsewhere } = await new ExperiencePublicationRepository(pool).createAdminProvider(ADMIN, { publicDisplayName: "Synthetic Other Host", providerKind: "PERSON", consentVersion: "public-profile-v1" });
  await member(pool, elsewhere, ELSEWHERE_OWNER, "OWNER");
  await member(pool, elsewhere, COHOST, "COHOST");

  // The co-host's public profile and its 街の人 listing.
  const profiles = new MemberProfileRepository(pool);
  const ref = { providerId, memberId: COHOST };
  const saved = await profiles.save(ref, { name: "合成の人", ja: JA, en: null, photo: null, expectedVersion: null });
  const photoId = randomUUID();
  const withPhoto = await profiles.addPhoto(ref, saved.draft!.version, "合成写真", { id: photoId, objectKey: `experience-provider-media/${photoId}.jpg`, sourceRefHash: "a".repeat(64), width: 800, height: 800, byteSize: 4096 });
  await profiles.publish(ref, withPhoto.draft!.version, true);
  await new PeopleListingRepository(pool).adminSave(ADMIN.actorId, null, null, ref, { slug: "closing-person", sortOrder: 100 });

  // The host's photo, bio and seller disclosure (特定商取引法の表示).
  const hostPhoto = randomUUID();
  await pool.query(
    `INSERT INTO experience_provider_media_assets (id,provider_id,object_key,source_ref_hash,width,height,byte_size,rights_confirmed_at)
     VALUES ($1,$2,$3,$4,800,600,4096,clock_timestamp())`,
    [hostPhoto, providerId, `experience-provider-media/${hostPhoto}.jpg`, "b".repeat(64)],
  );
  await pool.query("INSERT INTO experience_provider_media_selection (provider_id,placement,asset_id,alt_text,alt_text_ja) VALUES ($1,'PROVIDER_PHOTO',$2,'Synthetic photo','合成写真')", [providerId, hostPhoto]);
  await pool.query("INSERT INTO provider_host_bios (provider_id,bio_ja,consent_version,consented_at,consented_by_actor_id) VALUES ($1,'合成の紹介文です。','host-bio-v1',clock_timestamp(),$2)", [providerId, OWNER]);
  await pool.query(
    `INSERT INTO provider_seller_disclosures (provider_id,method,seller_kind,seller_display_name,representative_name,public_address,public_phone,public_email,consent_version,consented_at,consented_by_actor_id)
     VALUES ($1,'NATIVE','BUSINESS','Synthetic Seller KK','Synthetic Representative','1-2-3 Synthetic Town','+81 0 0000 0000','seller@example.test','seller-public-disclosure-v1',clock_timestamp(),$2)`,
    [providerId, OWNER],
  );

  // An article about the host.
  await pool.query("INSERT INTO guide_categories (slug,label_en,label_ja,display_order,active) VALUES ('walks','Walks','歩く',10,true) ON CONFLICT DO NOTHING");
  const guides = new GuideRepository(pool);
  const author = { name: "合成 花子", role: "合成のホスト", bio: "使い捨てのDBテスト用の紹介です。" };
  const content = { language: "ja" as const, markdown: "## 屋根の下で\n\n雨の日は、手を動かす体験がいいです。", author };
  const article = await guides.createArticle(OWNER, { id: "closing-guide", slug: "closing-guide", subject: { kind: "PROVIDER", providerId }, title: "雨の日の鎌倉", categorySlug: "walks", content });
  const draft = await guides.saveDraft(OWNER, article.id, { slug: article.slug, title: article.title, description: "雨の日の過ごし方。", categorySlug: "walks", content }, article.revision);
  await guides.commitPublication(OWNER, article.id, { expectedRevision: draft.revision, visibility: "PUBLIC" });

  // An open team invitation, a product operator and an open operator invitation.
  await pool.query(
    "INSERT INTO provider_team_invitations (provider_id,role,invited_by_host_account_id,email,email_key,created_at,expires_at) VALUES ($1,'COHOST',$2,'invitee@example.test','invitee@example.test',clock_timestamp(),clock_timestamp()+interval '7 days')",
    [providerId, OWNER],
  );
  for (const [accepted, state] of [[OPERATOR, "ACCEPTED"], [null, "PENDING"]] as const) {
    const invitation = randomUUID();
    await pool.query(
      `INSERT INTO product_operator_invitations (id,provider_id,product_id,token_hash,assignment_label,invited_by_actor_id,expires_at,state,accepted_by_actor_id,accepted_at)
       VALUES ($1::uuid,$2,$3,decode($7,'hex'),'Synthetic instructor',$4,clock_timestamp()+interval '1 day',$5,$6,CASE WHEN $6::text IS NULL THEN NULL ELSE clock_timestamp() END)`,
      [invitation, providerId, PRODUCT, OWNER, state, accepted, invitation.replaceAll("-", "").repeat(2)],
    );
    if (accepted) {
      await pool.query("INSERT INTO product_operator_grants (provider_id,product_id,operator_identity_id,invitation_id,assignment_label) VALUES ($1,$2,$3,$4,'Synthetic instructor')", [providerId, PRODUCT, accepted, invitation]);
    }
  }

  // Calendars, mail and push, and the payout-account consent.
  await pool.query(
    `INSERT INTO provider_google_connections (provider_id,connected_by_actor_id,encrypted_refresh_token,granted_scopes,busy_calendar_id,booking_calendar_id)
     VALUES ($1,$2,$3,ARRAY['https://www.googleapis.com/auth/calendar.freebusy'],'busy-closing','booking-closing')`,
    [providerId, OWNER, GOOGLE_TOKEN],
  );
  await pool.query("INSERT INTO provider_google_calendars (provider_id,opaque_calendar_id,blocking_enabled,sync_status) VALUES ($1,'busy-closing',true,'STALE')", [providerId]);
  await pool.query("INSERT INTO provider_calendar_feeds (provider_id,issued_by_actor_id,feed_salt,token_hash) VALUES ($1,$2,decode(repeat('ab',32),'hex'),decode(repeat('cd',32),'hex'))", [providerId, OWNER]);
  for (const id of [OWNER, COHOST, OPERATOR]) {
    await pool.query("INSERT INTO host_notification_addresses (host_identity_id,login_email,login_email_at) VALUES ($1,$2,clock_timestamp())", [id, `${id}@example.test`]);
    await pool.query("INSERT INTO host_push_subscriptions (host_identity_id,connection_id,endpoint,p256dh,auth,device_label) VALUES ($1,'conn',$2,$3,$4,'iphone')", [id, `https://push.example.test/${id}`, "P".repeat(87), "A".repeat(22)]);
  }
  await pool.query(
    "INSERT INTO provider_payout_account_consents (id,provider_id,stripe_connect_account_ref,consent_version,consented_by_actor_id,consented_at) VALUES ($1,$2,'acct_closing01','payout-v1',$3,clock_timestamp())",
    [randomUUID(), providerId, OWNER],
  );
  return { elsewhere, photoId, hostPhoto };
}

/** How many public pages the site's readers would find for the slug (the one CTE every page reader uses). */
const visiblePages = async (pool: Pool, slug: string) =>
  Number((await pool.query<{ n: string }>(`WITH ${VISIBLE_PUBLICATIONS_CTE} SELECT count(*) AS n FROM visible_publications WHERE slug=$1`, [slug])).rows[0]!.n);

const single = async (pool: Pool, sql: string, params: unknown[]) => (await pool.query(sql, params)).rows[0] as Record<string, unknown> | undefined;
const total = async (pool: Pool, sql: string, params: unknown[]) => Number((await pool.query<{ n: string }>(sql, params)).rows[0]!.n);

describe("Closing a host (#942)", { skip: databaseUrl === undefined ? "TEST_DATABASE_URL is not set" : false }, () => {
  it("takes the host down in one transaction, keeps the records, and a second press changes nothing", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "provider_close_all");
    const { pool } = db;
    try {
      const providerId = await host(pool);
      const { elsewhere, photoId } = await furnish(pool, providerId);
      const publications = new ExperiencePublicationRepository(pool);
      const people = new PeopleListingRepository(pool);
      const guides = new GuideRepository(pool);
      // Before: the page, the person, the article and the bio are public.
      assert.equal(await visiblePages(pool, PRODUCT), 1);
      assert.equal((await people.getPublicBySlug("closing-person"))?.name, "合成の人");
      assert.ok(await guides.getPublicArticleBySlug("closing-guide"));
      assert.ok(await publications.getPublicProviderMediaAsset(photoId));
      // A past booking, paid straight to the host, is a record and stays one.
      const past = randomUUID();
      await pool.query(
        `INSERT INTO bookings (public_booking_id,provider_id,product_id,occurrence_id,status,seats,idempotency_key,hold_expires_at,occurrence_snapshot,pricing_snapshot,seller_snapshot,stripe_payment_ref,confirmed_at,created_at)
         VALUES ($1,$2,$3,'occ-past','CONFIRMED',1,$4,clock_timestamp()-interval '4 days','{}','{}','{"chargeMode":"CONNECT_DIRECT"}','pi_closing_past',clock_timestamp()-interval '4 days',clock_timestamp()-interval '5 days')`,
        [past, providerId, PRODUCT, `key-${past}`],
      );
      await pool.query(
        `INSERT INTO channel_external_accounts
          (id,provider_id,site,external_account_id,display_name,operating_model,active)
         VALUES ('closing-account',$1,'Airbnb','external-closing-account','Synthetic external account',2,true)`,
        [providerId],
      );
      await pool.query(
        `INSERT INTO channel_listings
          (id,provider_id,account_id,product_id,external_product_id,external_option_id,adapter,adapter_version,connection_mode,active)
         VALUES ('closing-listing',$1,'closing-account',$2,'external-closing-product','morning','browser-v1','1','BROWSER',true)`,
        [providerId, PRODUCT],
      );

      const closure = new ProviderClosureRepository(pool);
      await assert.rejects(closure.close({ providerId, hostAccountId: COHOST, commandId: randomUUID(), confirmName: HOST_NAME }), StoreAccessDeniedError);
      // The name typed to confirm must be the host's (width and spacing folded); otherwise nothing changes.
      assert.deepEqual(await closure.close({ providerId, hostAccountId: OWNER, commandId: randomUUID(), confirmName: "Synthetic Host" }), { outcome: "NAME_MISMATCH" });
      assert.equal(await visiblePages(pool, PRODUCT), 1);
      const commandId = randomUUID();
      const result = await closure.close({ providerId, hostAccountId: OWNER, commandId, confirmName: "  Ｓｙｎｔｈｅｔｉｃ   Closing Host " });
      assert.equal(result.outcome, "CLOSED");
      if (result.outcome !== "CLOSED") return;
      assert.equal(result.sealedGoogleRefreshToken, GOOGLE_TOKEN);
      assert.deepEqual(result.summary, {
        listings: 1, articles: 1, peopleListings: 1, memberProfiles: 1, hostBio: 1, photos: 2, members: 2, invitations: 2, operatorGrants: 1,
        googleCalendar: 1, googleGrantKept: 0, calendarFeed: 1, notificationAddresses: 2, pushSubscriptions: 2, payoutConsents: 1, sellerDisclosure: 1,
      });

      // Pages and bookings stopped, with the reason.
      const state = await single(pool, "SELECT self_stopped_at FROM experience_product_publication_states WHERE provider_id=$1", [providerId]);
      assert.ok(state?.self_stopped_at);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM experience_product_booking_events WHERE provider_id=$1 AND kind='STOPPED' AND reason='PROVIDER_CLOSED'", [providerId]), 1);
      // The seller disclosure: a copy kept, then nothing personal left on the row.
      const disclosure = await single(pool, "SELECT method,representative_name,public_address,public_phone,public_email,withdrawn_by_actor_id FROM provider_seller_disclosures WHERE provider_id=$1", [providerId]);
      assert.deepEqual(disclosure, { method: "WITHDRAWN", representative_name: null, public_address: null, public_phone: null, public_email: null, withdrawn_by_actor_id: OWNER });
      const copy = await single(pool, "SELECT reason,seller_display_name,representative_name,public_address,public_email,captured_by_actor_id FROM provider_seller_disclosure_snapshots WHERE provider_id=$1", [providerId]);
      assert.deepEqual(copy, { reason: "PROVIDER_CLOSED", seller_display_name: "Synthetic Seller KK", representative_name: "Synthetic Representative", public_address: "1-2-3 Synthetic Town", public_email: "seller@example.test", captured_by_actor_id: OWNER });
      // Off the site: bio, photos, profile, listing, article.
      assert.equal(await total(pool, "SELECT count(*) AS n FROM provider_host_bios WHERE provider_id=$1", [providerId]), 0);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM experience_provider_media_assets WHERE provider_id=$1 AND state<>'REVOKED'", [providerId]), 0);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM experience_provider_media_selection WHERE provider_id=$1", [providerId]), 0);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM experience_provider_member_profile_publications WHERE provider_id=$1 AND withdrawn_at IS NULL", [providerId]), 0);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM experience_people_listings WHERE provider_id=$1", [providerId]), 0);
      assert.equal((await single(pool, "SELECT status FROM guide_articles WHERE id='closing-guide'", []))?.status, "STOPPED");
      assert.equal(await visiblePages(pool, PRODUCT), 0);
      assert.equal(await people.getPublicBySlug("closing-person"), null);
      assert.equal(await guides.getPublicArticleBySlug("closing-guide"), null);
      assert.equal(await publications.getPublicProviderMediaAsset(photoId), null);
      // The team: everyone out, dated and with the reason; invitations and operators ended.
      const memberships = await pool.query("SELECT member_identity_id,active,ended_reason,ended_at IS NOT NULL AS dated FROM provider_memberships WHERE provider_id=$1 ORDER BY member_identity_id", [providerId]);
      assert.deepEqual(memberships.rows, [
        { member_identity_id: OWNER, active: false, ended_reason: "PROVIDER_CLOSED", dated: true },
        { member_identity_id: COHOST, active: false, ended_reason: "PROVIDER_CLOSED", dated: true },
      ].sort((a, b) => a.member_identity_id.localeCompare(b.member_identity_id)));
      assert.deepEqual((await single(pool, "SELECT revoked_at IS NOT NULL AS revoked,email FROM provider_team_invitations WHERE provider_id=$1", [providerId])), { revoked: true, email: null });
      assert.equal(await total(pool, "SELECT count(*) AS n FROM product_operator_invitations WHERE provider_id=$1 AND state='PENDING'", [providerId]), 0);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM product_operator_grants WHERE provider_id=$1 AND active", [providerId]), 0);
      // Calendars cut; mail and push gone for those with no host left, kept for the co-host still in another.
      assert.equal(await total(pool, "SELECT count(*) AS n FROM provider_google_connections WHERE provider_id=$1", [providerId]), 0);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM provider_google_calendars WHERE provider_id=$1", [providerId]), 0);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM provider_calendar_feeds WHERE provider_id=$1", [providerId]), 0);
      const kept = await pool.query("SELECT host_identity_id FROM host_notification_addresses ORDER BY 1");
      assert.deepEqual(kept.rows.map((row) => row.host_identity_id), [COHOST]);
      const pushed = await pool.query("SELECT host_identity_id FROM host_push_subscriptions ORDER BY 1");
      assert.deepEqual(pushed.rows.map((row) => row.host_identity_id), [COHOST]);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM provider_memberships WHERE provider_id=$1 AND member_identity_id=$2 AND active", [elsewhere, COHOST]), 1);
      // The payout-account consent is withdrawn (its row stays as history).
      assert.equal(await total(pool, "SELECT count(*) AS n FROM provider_payout_account_consents WHERE provider_id=$1 AND revoked_at IS NOT NULL", [providerId]), 1);
      // Records stay: the booking, the provider, the closure.
      assert.equal(await total(pool, "SELECT count(*) AS n FROM bookings WHERE provider_id=$1", [providerId]), 1);
      const closed = await single(pool, "SELECT closed_at IS NOT NULL AS closed,closed_by_actor_id FROM experience_providers WHERE id=$1", [providerId]);
      assert.deepEqual(closed, { closed: true, closed_by_actor_id: OWNER });
      const record = await single(pool, "SELECT command_id::text,closed_by_actor_id,summary FROM experience_provider_closures WHERE provider_id=$1", [providerId]);
      assert.deepEqual(record, { command_id: commandId, closed_by_actor_id: OWNER, summary: result.summary });
      const notice = await single(pool, "SELECT dedupe_key,payload FROM experience_channel_office_notices WHERE provider_id=$1 AND kind='PROVIDER_CLOSED'", [providerId]);
      assert.equal(notice?.dedupe_key, "PROVIDER_CLOSED");
      assert.deepEqual((notice?.payload as { channelListings: unknown }).channelListings, [{
        site: "Airbnb", accountRef: "closing-account", productId: PRODUCT,
        externalProductId: "external-closing-product", externalOptionId: "morning",
      }]);

      // A second press, the same command or another: nothing changes. Someone else is refused.
      for (const again of [commandId, randomUUID()]) {
        const replay = await closure.close({ providerId, hostAccountId: OWNER, commandId: again, confirmName: "" });
        assert.deepEqual(replay, { outcome: "ALREADY_CLOSED", closedAtUtc: result.closedAtUtc });
      }
      await assert.rejects(closure.close({ providerId, hostAccountId: COHOST, commandId: randomUUID(), confirmName: HOST_NAME }), StoreAccessDeniedError);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM experience_provider_closures", []), 1);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM experience_channel_office_notices WHERE provider_id=$1 AND kind='PROVIDER_CLOSED'", [providerId]), 1);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM provider_seller_disclosure_snapshots", []), 1);

      // Closed for good: no one joins, nothing is published again, the office's suspension does not apply, the records do not change.
      const refused = { code: "23514" };
      await assert.rejects(pool.query("UPDATE provider_memberships SET active=true WHERE provider_id=$1 AND member_identity_id=$2", [providerId, OWNER]), refused);
      await assert.rejects(pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ($1,$2,'COHOST',true)", [providerId, OPERATOR]), refused);
      await assert.rejects(pool.query("UPDATE experience_product_publication_states SET self_stopped_at=NULL WHERE provider_id=$1", [providerId]), refused);
      await assert.rejects(pool.query("UPDATE guide_articles SET status='PUBLISHED',current_publication_id=(SELECT max(id) FROM guide_publications WHERE article_id='closing-guide') WHERE id='closing-guide'"), refused);
      await assert.rejects(pool.query("INSERT INTO provider_host_bios (provider_id,bio_ja,consent_version,consented_at,consented_by_actor_id) VALUES ($1,'再び','host-bio-v1',clock_timestamp(),$2)", [providerId, OWNER]), refused);
      await assert.rejects(pool.query("UPDATE experience_providers SET closed_at=NULL,closed_by_actor_id=NULL WHERE id=$1", [providerId]), refused);
      await assert.rejects(pool.query("UPDATE experience_provider_closures SET summary='{}' WHERE provider_id=$1", [providerId]), refused);
      await assert.rejects(pool.query("DELETE FROM provider_seller_disclosure_snapshots WHERE provider_id=$1", [providerId]), refused);
      await assert.rejects(publications.suspendProviderByOperations(ADMIN, providerId, "SYNTHETIC_REASON"), StoreConflictError);
      await assert.rejects(publications.clearProviderOperationsSuspension(ADMIN, providerId), StoreConflictError);
      assert.equal((await publications.getAdminHost(ADMIN, providerId))?.closedAtUtc, result.closedAtUtc);
      // The bio reader of a public page finds nothing either.
      assert.equal(await new ProviderHostBioRepository(pool).getPublicBySlug(PRODUCT), null);
    } finally {
      await db.dispose();
    }
  });

  it("is read by no public reader once closed, even where a row was left as it was (the second guard)", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "provider_close_readers");
    const { pool } = db;
    try {
      const providerId = await host(pool);
      const { photoId } = await furnish(pool, providerId);
      await pool.query("INSERT INTO experience_product_member_profiles (product_provider_id,product_id,profile_provider_id,member_id,sort_order) VALUES ($1,$2,$1,$3,0)", [providerId, PRODUCT, COHOST]);
      const publications = new ExperiencePublicationRepository(pool);
      const people = new PeopleListingRepository(pool);
      const guides = new GuideRepository(pool);
      const profiles = new MemberProfileRepository(pool);
      assert.equal((await profiles.listPublicForExperience(PRODUCT, "ja")).length, 1);
      // Only the mark, as if every step of the close had missed its row.
      await pool.query("UPDATE experience_providers SET closed_at=clock_timestamp(),closed_by_actor_id=$2 WHERE id=$1", [providerId, OWNER]);
      assert.equal(await visiblePages(pool, PRODUCT), 0);
      assert.equal(await people.getPublicBySlug("closing-person"), null);
      assert.deepEqual(await people.listPublic(), []);
      assert.deepEqual(await profiles.listPublicForExperience(PRODUCT, "ja"), []);
      assert.equal(await publications.getPublicProviderMediaAsset(photoId), null);
      assert.equal(await guides.getPublicArticleBySlug("closing-guide"), null);
      assert.deepEqual(await guides.listPublicArticles(), []);
      assert.equal(await new ProviderHostBioRepository(pool).getPublicBySlug(PRODUCT), null);
    } finally {
      await db.dispose();
    }
  });

  it("does not close while something is open, and sees a booking that came in while it waited for the lock", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "provider_close_race", { max: 4 });
    const { pool } = db;
    try {
      const providerId = await host(pool);
      const closure = new ProviderClosureRepository(pool);
      const untouched = async () => {
        assert.equal((await single(pool, "SELECT self_stopped_at FROM experience_product_publication_states WHERE provider_id=$1", [providerId]))?.self_stopped_at, null);
        assert.equal(await total(pool, "SELECT count(*) AS n FROM provider_memberships WHERE provider_id=$1 AND active", [providerId]), 1);
        assert.equal((await single(pool, "SELECT closed_at FROM experience_providers WHERE id=$1", [providerId]))?.closed_at, null);
      };

      // A checkout holds the inventory lock while it writes its hold; the close waits for it and then sees the hold.
      const checkout = await db.extraPool().connect();
      try {
        await checkout.query("BEGIN");
        await lockProviderInventory(checkout, providerId);
        await hold(checkout, providerId);
        const pressed = closure.close({ providerId, hostAccountId: OWNER, commandId: randomUUID(), confirmName: HOST_NAME });
        // Wait until the close is really waiting on the lock, then let the checkout commit.
        for (let tries = 0; ; tries += 1) {
          const waiting = await total(pool, "SELECT count(*) AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'", []);
          if (waiting > 0) break;
          if (tries > 200) throw new Error("The close never waited for the checkout's lock.");
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        await checkout.query("COMMIT");
        assert.deepEqual(await pressed, { outcome: "BLOCKED", blockers: [{ kind: "HOLDS", count: 1 }] });
      } finally {
        checkout.release();
      }
      await untouched();

      // An upcoming booking blocks too, and nothing changes.
      await pool.query("UPDATE bookings SET status='CONFIRMED',confirmed_at=clock_timestamp(),stripe_payment_ref='pi_closing_upcoming' WHERE provider_id=$1", [providerId]);
      assert.deepEqual(await closure.close({ providerId, hostAccountId: OWNER, commandId: randomUUID(), confirmName: HOST_NAME }), { outcome: "BLOCKED", blockers: [{ kind: "UPCOMING_BOOKINGS", count: 1 }] });
      await untouched();

      // Once it is over (and paid straight to the host), the host closes; after that no hold can start: the page is stopped for good.
      await pool.query("UPDATE schedule_occurrences SET start_at=start_at-interval '7 days',end_at=end_at-interval '7 days' WHERE provider_id=$1 AND occurrence_id='occ-future'", [providerId]);
      assert.equal((await closure.close({ providerId, hostAccountId: OWNER, commandId: randomUUID(), confirmName: HOST_NAME })).outcome, "CLOSED");
      const sellable = await single(pool, "SELECT self_stopped_at IS NOT NULL AS stopped FROM experience_product_publication_states WHERE provider_id=$1", [providerId]);
      assert.deepEqual(sellable, { stopped: true });
    } finally {
      await db.dispose();
    }
  });

  it("closes once when pressed twice at the same moment", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "provider_close_twice", { max: 4 });
    const { pool } = db;
    try {
      const providerId = await host(pool);
      const closure = new ProviderClosureRepository(pool);
      const results = await Promise.all([randomUUID(), randomUUID()].map((commandId) => closure.close({ providerId, hostAccountId: OWNER, commandId, confirmName: HOST_NAME })));
      assert.deepEqual(results.map((result) => result.outcome).sort(), ["ALREADY_CLOSED", "CLOSED"]);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM experience_provider_closures WHERE provider_id=$1", [providerId]), 1);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM experience_product_booking_events WHERE provider_id=$1 AND reason='PROVIDER_CLOSED'", [providerId]), 1);
    } finally {
      await db.dispose();
    }
  });

  it("leaves everything as it was when a step fails part-way", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "provider_close_rollback");
    const { pool } = db;
    try {
      const providerId = await host(pool);
      await furnish(pool, providerId);
      const snapshot = async () => ({
        stopped: await total(pool, "SELECT count(*) AS n FROM experience_product_publication_states WHERE provider_id=$1 AND self_stopped_at IS NOT NULL", [providerId]),
        members: await total(pool, "SELECT count(*) AS n FROM provider_memberships WHERE provider_id=$1 AND active", [providerId]),
        disclosure: (await single(pool, "SELECT method,public_address FROM provider_seller_disclosures WHERE provider_id=$1", [providerId])),
        copies: await total(pool, "SELECT count(*) AS n FROM provider_seller_disclosure_snapshots", []),
        bio: await total(pool, "SELECT count(*) AS n FROM provider_host_bios WHERE provider_id=$1", [providerId]),
        listings: await total(pool, "SELECT count(*) AS n FROM experience_people_listings WHERE provider_id=$1", [providerId]),
        article: (await single(pool, "SELECT status FROM guide_articles WHERE id='closing-guide'", []))?.status,
        google: await total(pool, "SELECT count(*) AS n FROM provider_google_connections WHERE provider_id=$1", [providerId]),
        addresses: await total(pool, "SELECT count(*) AS n FROM host_notification_addresses", []),
        consents: await total(pool, "SELECT count(*) AS n FROM provider_payout_account_consents WHERE revoked_at IS NULL", []),
        closed: (await single(pool, "SELECT closed_at FROM experience_providers WHERE id=$1", [providerId]))?.closed_at,
      });
      const before = await snapshot();
      assert.deepEqual(before, {
        stopped: 0, members: 2, disclosure: { method: "NATIVE", public_address: "1-2-3 Synthetic Town" }, copies: 0, bio: 1, listings: 1,
        article: "PUBLISHED", google: 1, addresses: 3, consents: 1, closed: null,
      });
      // The very last write fails (a synthetic fault): every step before it is rolled back with it.
      await pool.query(`CREATE FUNCTION synthetic_closure_fault() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'synthetic fault'; END; $$`);
      await pool.query("CREATE TRIGGER synthetic_closure_fault BEFORE INSERT ON experience_provider_closures FOR EACH ROW EXECUTE FUNCTION synthetic_closure_fault()");
      const closure = new ProviderClosureRepository(pool);
      await assert.rejects(closure.close({ providerId, hostAccountId: OWNER, commandId: randomUUID(), confirmName: HOST_NAME }), /synthetic fault/);
      assert.deepEqual(await snapshot(), before);

      await pool.query("DROP TRIGGER synthetic_closure_fault ON experience_provider_closures");
      assert.equal((await closure.close({ providerId, hostAccountId: OWNER, commandId: randomUUID(), confirmName: HOST_NAME })).outcome, "CLOSED");
    } finally {
      await db.dispose();
    }
  });

  it("keeps the Google grant when another host's connection is plainly the same person's, and revokes it otherwise", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "provider_close_google");
    const { pool } = db;
    try {
      const providerId = await host(pool);
      await account(pool, COHOST);
      const connect = (provider: string, actor: string, busy: string, booking: string) => pool.query(
        `INSERT INTO provider_google_connections (provider_id,connected_by_actor_id,encrypted_refresh_token,granted_scopes,busy_calendar_id,booking_calendar_id)
         VALUES ($1,$2,$3,ARRAY['https://www.googleapis.com/auth/calendar.freebusy'],$4,$5)`,
        [provider, actor, GOOGLE_TOKEN, busy, booking],
      );
      const other = async (name: string, owner: string) => {
        const { providerId: id } = await new ExperiencePublicationRepository(pool).createAdminProvider(ADMIN, { publicDisplayName: name, providerKind: "PERSON", consentVersion: "public-profile-v1" });
        await member(pool, id, owner, "OWNER");
        return id;
      };
      // The same host account connected another host (whatever its calendars): the grant may be the same, so it stays at Google.
      const mine = await other("Synthetic Second Host", OWNER);
      await connect(providerId, OWNER, "busy-a", "booking-a");
      await connect(mine, OWNER, "busy-b", "booking-b");
      const closure = new ProviderClosureRepository(pool);
      const kept = await closure.close({ providerId, hostAccountId: OWNER, commandId: randomUUID(), confirmName: HOST_NAME });
      assert.equal(kept.outcome, "CLOSED");
      if (kept.outcome !== "CLOSED") return;
      assert.equal(kept.sealedGoogleRefreshToken, null);
      assert.deepEqual([kept.summary.googleCalendar, kept.summary.googleGrantKept], [1, 1]);
      assert.equal(await total(pool, "SELECT count(*) AS n FROM provider_google_connections WHERE provider_id=$1", [mine]), 1);

      // Someone else, but one of the same calendars: kept too. Nothing in common: revoked.
      const shared = await other("Synthetic Shared Calendar", COHOST);
      await account(pool, ELSEWHERE_OWNER);
      const apart = await other("Synthetic Apart Host", ELSEWHERE_OWNER);
      await connect(shared, COHOST, "busy-c", "booking-shared");
      await connect(apart, ELSEWHERE_OWNER, "busy-d", "booking-d");
      await pool.query("DELETE FROM provider_google_connections WHERE provider_id=$1", [mine]);
      await connect(mine, OWNER, "busy-e", "booking-shared");
      assert.equal((await closure.close({ providerId: shared, hostAccountId: COHOST, commandId: randomUUID(), confirmName: "Synthetic Shared Calendar" }) as { sealedGoogleRefreshToken: string | null }).sealedGoogleRefreshToken, null);
      const revoked = await closure.close({ providerId: apart, hostAccountId: ELSEWHERE_OWNER, commandId: randomUUID(), confirmName: "Synthetic Apart Host" });
      assert.equal((revoked as { sealedGoogleRefreshToken: string | null }).sealedGoogleRefreshToken, GOOGLE_TOKEN);
      assert.equal((revoked as { summary: { googleGrantKept: number } }).summary.googleGrantKept, 0);
    } finally {
      await db.dispose();
    }
  });

  it("makes a member added while a close is under way wait for it and then refuses them; a foreign-key check does not wait", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "provider_close_member_race", { max: 4 });
    const { pool } = db;
    try {
      const providerId = await host(pool);
      await account(pool, COHOST);
      await account(pool, OPERATOR);
      const closing = await db.extraPool().connect();
      try {
        // What the close holds on the provider's row, and its closed mark not yet committed.
        await closing.query("BEGIN");
        await closing.query("SELECT 1 FROM experience_providers WHERE id=$1 FOR NO KEY UPDATE", [providerId]);
        await closing.query("UPDATE experience_providers SET closed_at=clock_timestamp(),closed_by_actor_id=$2 WHERE id=$1", [providerId, OWNER]);
        // A membership row that is not active (no trigger lock) only takes the foreign key's KEY SHARE: it does not wait.
        await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ($1,$2,'VIEWER',false)", [providerId, OPERATOR]);
        // An active member (as an OWNER added by the office, which takes no team lock) waits for the close, then is refused.
        const joining = pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role,active) VALUES ($1,$2,'OWNER',true)", [providerId, COHOST]);
        const outcome = joining.then(() => "joined", (error: { code?: string }) => error.code ?? "error");
        for (let tries = 0; ; tries += 1) {
          const waiting = await total(pool, "SELECT count(*) AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'", []);
          if (waiting > 0) break;
          if (tries > 200) throw new Error("The new member never waited for the close.");
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        await closing.query("COMMIT");
        assert.equal(await outcome, "23514");
      } finally {
        closing.release();
      }
      assert.equal(await total(pool, "SELECT count(*) AS n FROM provider_memberships WHERE provider_id=$1 AND member_identity_id=$2", [providerId, COHOST]), 0);
    } finally {
      await db.dispose();
    }
  });

  it("closes the booking messages and the reply links of a closed host, so nothing waits for a reply nobody reads", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "provider_close_messages");
    const { pool } = db;
    try {
      const providerId = await host(pool);
      await hold(pool, providerId);
      await pool.query("UPDATE bookings SET status='CONFIRMED',confirmed_at=clock_timestamp(),stripe_payment_ref='pi_closing_messages' WHERE provider_id=$1", [providerId]);
      const open = async () => (await pool.query<{ open: boolean }>(`SELECT ${bookingMessagesOpenSql("b")} AS open FROM bookings b WHERE b.provider_id=$1`, [providerId])).rows[0]!.open;
      // A question thread with the host's answer, and the guest's one-time reply link.
      const thread = randomUUID();
      const answer = randomUUID();
      const token = "r".repeat(43);
      await pool.query(
        `INSERT INTO guest_question_threads (id,provider_id,product_id,topic,guest_language,needs_reply,guest_name,guest_email,guest_email_key,client_request_key)
         VALUES ($1,$2,$3,'OTHER','EN',false,'Synthetic Guest','guest@example.test','guest@example.test',$4)`,
        [thread, providerId, PRODUCT, `question-${thread}`],
      );
      await pool.query(
        `INSERT INTO guest_question_messages (id,provider_id,thread_id,author,source,body,command_id,author_niho_user_id,delivery_status,delivered_at)
         VALUES ($1,$2,$3,'HOST','HOST_CONSOLE','Synthetic answer',$4,$5,'SENT',clock_timestamp())`,
        [answer, providerId, thread, randomUUID(), OWNER],
      );
      await pool.query(
        "INSERT INTO guest_question_reply_tokens (token_hash,provider_id,thread_id,host_message_id,expires_at,created_at) VALUES ($1,$2,$3,$4,clock_timestamp()+interval '7 days',clock_timestamp())",
        [createHash("sha256").update(token, "utf8").digest(), providerId, thread, answer],
      );
      const questions = new GuestQuestionRepository(pool);
      assert.equal(await open(), true);
      assert.equal((await questions.openReplyLink(token))?.hostClosed, false);

      await pool.query("UPDATE experience_providers SET closed_at=clock_timestamp(),closed_by_actor_id=$2 WHERE id=$1", [providerId, OWNER]);
      assert.equal(await open(), false);
      const link = await questions.openReplyLink(token);
      assert.equal(link?.hostClosed, true);
      await assert.rejects(questions.submitGuestReply(token, { message: "Still there?", clientRequestKey: "synthetic-reply-key" }), { name: "StoreNotFoundError" });
      assert.equal(await total(pool, "SELECT count(*) AS n FROM guest_question_threads WHERE provider_id=$1 AND needs_reply", [providerId]), 0);
    } finally {
      await db.dispose();
    }
  });

  it("dates every membership that ends, with why, and clears it when the person joins again", async () => {
    const db = await createIsolatedDatabase(databaseUrl, "provider_membership_ended");
    const { pool } = db;
    try {
      const providerId = await host(pool);
      for (const id of [COHOST, OPERATOR]) {
        await account(pool, id);
        await member(pool, providerId, id, "EDITOR");
      }
      const team = new HostTeamRepository(pool);
      assert.equal((await team.leave({ providerId, hostAccountId: COHOST })).outcome, "LEFT");
      await pool.query("UPDATE provider_memberships SET active=false WHERE provider_id=$1 AND member_identity_id=$2", [providerId, OPERATOR]);
      const ended = async () => (await pool.query("SELECT member_identity_id,ended_reason,ended_at IS NOT NULL AS dated FROM provider_memberships WHERE provider_id=$1 AND NOT active ORDER BY 1", [providerId])).rows;
      assert.deepEqual(await ended(), [
        { member_identity_id: COHOST, ended_reason: "LEFT", dated: true },
        { member_identity_id: OPERATOR, ended_reason: "REMOVED", dated: true },
      ]);
      await pool.query("UPDATE provider_memberships SET active=true WHERE provider_id=$1 AND member_identity_id=$2", [providerId, OPERATOR]);
      assert.deepEqual(await single(pool, "SELECT ended_at,ended_reason FROM provider_memberships WHERE provider_id=$1 AND member_identity_id=$2", [providerId, OPERATOR]), { ended_at: null, ended_reason: null });
    } finally {
      await db.dispose();
    }
  });
});
