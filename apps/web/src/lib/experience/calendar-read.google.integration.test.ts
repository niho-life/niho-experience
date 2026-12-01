import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addLocalDays } from "@niho-experience/experience-domain";
import { ExperienceStore, type HostActor } from "@niho-experience/experience-store";
import type { HostCalendarData } from "@/experience/calendar-contract";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: { experienceHostPublicationApiEnabled: false } }));

import { readHostCalendar } from "./calendar-read";
import { createIsolatedDatabase, type IsolatedDatabase } from "../../../../../packages/experience-store/test/helpers/isolated-database.ts";

/**
 * The host calendar and a booking's inventory read the same Google row (#860). The calendar said 「まだ確認できていません」
 * for every week and month that began before the read window did (the window used to start a day back) while every
 * upcoming occurrence was open. These pin that they now answer from the same facts, for the windows a read has left.
 */
const databaseUrl = process.env.TEST_DATABASE_URL;
const actor: HostActor = { providerId: "provider-a", actorId: "owner-a", calendarRoleCeiling: "OWNER" };
const DAY = 86_400_000;
const MINUTE = 60_000;
const jstToday = () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
const jstMonday = (date: string) => addLocalDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
type Google = HostCalendarData["google"];

describe.skipIf(!databaseUrl)("the host calendar's Google state against PostgreSQL (#860)", () => {
  let db: IsolatedDatabase;
  let store: ExperienceStore;

  beforeAll(async () => {
    db = await createIsolatedDatabase(databaseUrl, "calendar_google", { max: 4 });
    const pool = db.pool;
    store = new ExperienceStore(pool);
    await pool.query("INSERT INTO experience_providers (id) VALUES ('provider-a')");
    await pool.query("INSERT INTO provider_memberships (provider_id,member_identity_id,role) VALUES ('provider-a','owner-a','OWNER')");
    await pool.query(`INSERT INTO experience_products
      (provider_id,id,slug,status,public_title,content,currency,unit_amount,cancellation_terms_ref,seller_niho_account_ref,stripe_connect_account_ref,seller_display_name)
      VALUES ('provider-a','tea','tea','DRAFT','Synthetic Tea','{}','JPY',1000,'terms','seller','acct','Seller')`);
    await pool.query(`INSERT INTO schedule_rules
      (provider_id,id,product_id,time_zone,starts_on,local_start_time,duration_minutes,capacity,
       booking_cutoff_minutes,busy_buffer_before_minutes,busy_buffer_after_minutes,recurrence)
      VALUES ('provider-a','rule-a','tea','Asia/Tokyo','2000-01-01','10:00',60,4,0,0,0,'{"kind":"DAILY"}')`);
    await pool.query(`INSERT INTO provider_google_connections
      (provider_id,connected_by_actor_id,encrypted_refresh_token,granted_scopes,busy_calendar_id,booking_calendar_id)
      VALUES ('provider-a','owner-a',$1,ARRAY['https://www.googleapis.com/auth/calendar.freebusy'],'busy-a','booking-a')`, [`v1.${"a".repeat(40)}`]);
    await pool.query("INSERT INTO provider_google_calendars (provider_id,opaque_calendar_id,blocking_enabled,sync_status) VALUES ('provider-a','busy-a',true,'STALE')");
  });
  afterAll(async () => { await db?.dispose(); });

  /** What a successful read leaves, `ageMinutes` ago, over [attempt - back, attempt + ahead]. */
  async function read(ageMinutes: number, backDays: number, aheadDays: number) {
    const attempted = Date.now() - ageMinutes * MINUTE;
    await db.pool.query("UPDATE provider_google_calendars SET last_attempted_at=NULL");
    await store.recordGoogleBusySync({ providerId: "provider-a" }, {
      opaqueCalendarId: "busy-a", attemptedAtUtc: new Date(attempted).toISOString(), freshUntilUtc: new Date(attempted + 25 * MINUTE).toISOString(),
      coverageStartUtc: new Date(attempted - backDays * DAY).toISOString(), coverageEndUtc: new Date(attempted + aheadDays * DAY).toISOString(), busyIntervals: [],
    });
  }
  const view = (from: string, to: string) => readHostCalendar(db.pool, store, actor, from, to);
  const googleOf = (data: HostCalendarData): Google => data.google;

  it("says 接続中 for the week and the month that begin before the read does: the old window began a day back, the screen's view began on a Monday", async () => {
    await read(5, 1, 90);
    const today = jstToday();
    const week = await view(jstMonday(today), addLocalDays(jstMonday(today), 6));
    // A Tuesday-to-Sunday of every week used to be 「確認できていません」; the days before today cannot be booked, so they are not asked about.
    expect(googleOf(week)).toMatchObject({ connected: true, syncStatus: "FRESH" });
    expect(googleOf(week).coveredThrough).toBeUndefined();
    const month = await view(addLocalDays(jstMonday(today), -7), addLocalDays(jstMonday(today), 34));
    expect(googleOf(month)).toMatchObject({ syncStatus: "FRESH" });
    // Every occurrence that is still to come is open for Google's sake, which is what the screen said it could not confirm.
    const upcoming = month.occurrences.filter((item) => item.startUtc > new Date().toISOString());
    expect(upcoming.length).toBeGreaterThan(10);
    expect(upcoming.every((item) => item.availabilityReason === "AVAILABLE")).toBe(true);
  });

  it("says 接続中 for a month in the past and for the window the read has now (3 months back, a year ahead)", async () => {
    await read(5, 92, 366);
    const today = jstToday();
    const past = await view(addLocalDays(today, -200), addLocalDays(today, -171));
    expect(googleOf(past)).toMatchObject({ syncStatus: "FRESH" });
    expect(googleOf(past).coveredThrough).toBeUndefined();
    const farAhead = await view(addLocalDays(today, 330), addLocalDays(today, 360));
    expect(googleOf(farAhead)).toMatchObject({ syncStatus: "FRESH" });
    expect(googleOf(farAhead).coveredThrough).toBeUndefined();
  });

  it("names the last day read, only when the view reaches past it, and those days are exactly the occurrences that are 確認待ち", async () => {
    await read(5, 92, 366);
    const today = jstToday();
    const data = await view(addLocalDays(today, 360), addLocalDays(today, 389));
    const through = googleOf(data).coveredThrough;
    expect(googleOf(data).syncStatus).toBe("FRESH");
    expect(through).toBeDefined();
    const waiting = data.occurrences.filter((item) => item.availabilityReason === "GOOGLE_SYNC_UNAVAILABLE");
    const open = data.occurrences.filter((item) => item.availabilityReason === "AVAILABLE");
    expect(waiting.length).toBeGreaterThan(0);
    expect(open.length).toBeGreaterThan(0);
    // Same row, same answer: what the screen calls unread is what the booking path closes, and nothing it calls read is closed.
    expect(waiting.every((item) => item.localDate >= through!)).toBe(true);
    expect(open.every((item) => item.localDate <= through!)).toBe(true);
  });

  it("opens the screen of the new version on the narrow window the old version wrote: current now, the days it did not reach named, and gone after the next read (#860)", async () => {
    // The old version's last read (a day back, 90 ahead) is what the database holds when the screen is opened.
    await read(5, 1, 90);
    const today = jstToday();
    const week = await view(jstMonday(today), addLocalDays(jstMonday(today), 6));
    expect(googleOf(week)).toMatchObject({ syncStatus: "FRESH" });
    expect(googleOf(week).coveredThrough).toBeUndefined();
    const later = await view(addLocalDays(today, 100), addLocalDays(today, 130));
    expect(googleOf(later)).toMatchObject({ syncStatus: "FRESH", coveredThrough: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(later.occurrences.every((item) => item.availabilityReason === "GOOGLE_SYNC_UNAVAILABLE")).toBe(true);
    // The read that follows (any version with the wider window) takes the naming away, and those days open.
    await read(1, 92, 366);
    const after = await view(addLocalDays(today, 100), addLocalDays(today, 130));
    expect(googleOf(after).coveredThrough).toBeUndefined();
    expect(after.occurrences.every((item) => item.availabilityReason === "AVAILABLE")).toBe(true);
  });

  it("agrees with the booking path on every occurrence, over the windows, ages and views a read can leave", async () => {
    const today = jstToday();
    const views = [
      [jstMonday(today), addLocalDays(jstMonday(today), 6)], [addLocalDays(jstMonday(today), -7), addLocalDays(jstMonday(today), 34)],
      [addLocalDays(today, 80), addLocalDays(today, 110)], [addLocalDays(today, 350), addLocalDays(today, 380)], [addLocalDays(today, -120), addLocalDays(today, -90)],
    ] as const;
    for (const [ageMinutes, backDays, aheadDays] of [[5, 1, 90], [5, 92, 366], [24, 92, 366], [30, 92, 366], [200, 1, 90]] as const) {
      await read(ageMinutes, backDays, aheadDays);
      for (const [from, to] of views) {
        const data = await view(from, to);
        const { syncStatus, coveredThrough } = googleOf(data);
        const label = JSON.stringify({ ageMinutes, backDays, aheadDays, from, to, syncStatus, coveredThrough });
        for (const item of data.occurrences) {
          const closedForGoogle = item.availabilityReason === "GOOGLE_SYNC_UNAVAILABLE";
          // Something the screen calls current and complete is never closed for Google's sake...
          if (syncStatus === "FRESH" && coveredThrough === undefined) expect(closedForGoogle, `${label} ${item.localDate}`).toBe(false);
          // ...and an occurrence that is closed for it is never under a screen that says all is read.
          if (closedForGoogle) expect(syncStatus === "FRESH" && coveredThrough === undefined, `${label} ${item.localDate}`).toBe(false);
          if (syncStatus === "FRESH" && coveredThrough !== undefined && item.availabilityReason === "AVAILABLE") expect(item.localDate <= coveredThrough, `${label} ${item.localDate}`).toBe(true);
        }
      }
    }
  });

  it("says STALE (not 接続中, not a failure) when the read is older than its freshness, and the occurrences agree", async () => {
    await read(40, 92, 366);
    const today = jstToday();
    const data = await view(today, addLocalDays(today, 20));
    expect(googleOf(data)).toMatchObject({ connected: true, syncStatus: "STALE" });
    expect(googleOf(data).needsReconnect).toBeUndefined();
    const upcoming = data.occurrences.filter((item) => item.startUtc > new Date().toISOString());
    expect(upcoming.length).toBeGreaterThan(10);
    expect(upcoming.every((item) => item.availabilityReason === "GOOGLE_SYNC_UNAVAILABLE")).toBe(true);
    // The time of the last good read is what the sheet shows.
    expect(googleOf(data).lastCheckedAt).toBeDefined();
    expect(Math.abs(Date.parse(googleOf(data).lastCheckedAt!) - (Date.now() - 40 * MINUTE))).toBeLessThan(5_000);
  });

  it("says FAILED after a failed read, and 接続が切れた only once Google's refusal is on record or nobody can read the connection", async () => {
    await read(5, 92, 366);
    await store.recordGoogleSyncFailure({ providerId: "provider-a" }, { opaqueCalendarId: "busy-a", attemptedAtUtc: new Date().toISOString() });
    const today = jstToday();
    const failed = await view(today, addLocalDays(today, 20));
    expect(googleOf(failed)).toMatchObject({ syncStatus: "FAILED" });
    expect(googleOf(failed).needsReconnect).toBeUndefined();
    // Google refused the token: the notice is the record the settings page reads, too.
    const generation = (await db.pool.query("SELECT connection_generation AS g FROM provider_google_connections WHERE provider_id='provider-a'")).rows[0].g;
    await db.pool.query(
      `INSERT INTO outbox_messages (provider_id,aggregate_type,aggregate_id,topic,deduplication_key,payload)
       VALUES ('provider-a','google_calendar','provider-a','host.notify.google_calendar_attention',$1,'{}')`, [`host-push:google-calendar:revoked:${generation}`],
    );
    expect(googleOf(await view(today, addLocalDays(today, 20)))).toMatchObject({ syncStatus: "FAILED", needsReconnect: true });
    // A read that works again clears it (the notice stays on record; it is about a failed read).
    await read(1, 92, 366);
    expect(googleOf(await view(today, addLocalDays(today, 20))).needsReconnect).toBeUndefined();
    // Nobody who is an OWNER made this connection any more: it is not read, whatever the row says.
    await db.pool.query("UPDATE provider_memberships SET role='COHOST' WHERE member_identity_id='owner-a'");
    const orphan = await readHostCalendar(db.pool, store, { ...actor, calendarRoleCeiling: "COHOST" }, today, addLocalDays(today, 20)).catch(() => null);
    if (orphan !== null) expect(googleOf(orphan)).toMatchObject({ connected: true, needsReconnect: true, canManage: false });
    await db.pool.query("UPDATE provider_memberships SET role='OWNER' WHERE member_identity_id='owner-a'");
    expect(googleOf(await view(today, addLocalDays(today, 20))).needsReconnect).toBeUndefined();
  });
});
