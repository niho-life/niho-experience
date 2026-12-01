import "server-only";
import type { Pool } from "pg";
import { addLocalDays, expandOccurrences, tokyoLocalToUtc, type BusyInterval } from "@niho-experience/experience-domain";
import { evaluateStoredInventories, ExperienceStore, googleBusyScreenState, StoreAccessDeniedError, type HostActor } from "@niho-experience/experience-store";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { config } from "@/lib/config";
import { hostProductMediaPath } from "@/lib/host/routes";

async function readCovers(pool: Pool, actor: HostActor, productIds: readonly string[]) {
  // The editor's first READY image, with the same owner authority as its private media route.
  const result = await pool.query<{ product_id: string; asset_id: string }>(
    `SELECT DISTINCT ON (selection.product_id) selection.product_id, selection.asset_id
       FROM experience_product_media_selection selection
       JOIN experience_product_media_assets asset
         ON asset.id=selection.asset_id AND asset.provider_id=selection.provider_id AND asset.product_id=selection.product_id
      WHERE selection.provider_id=$1 AND selection.product_id=ANY($2::text[]) AND asset.state='READY'
        AND EXISTS (SELECT 1 FROM provider_memberships m WHERE m.provider_id=$1 AND m.member_identity_id=$3 AND m.active=true AND m.role='OWNER')
      ORDER BY selection.product_id, CASE selection.placement WHEN 'GALLERY' THEN 0 WHEN 'PROVIDER_PHOTO' THEN 1 ELSE 2 END, selection.position`,
    [actor.providerId, productIds, actor.actorId],
  );
  return new Map(result.rows.map((row) => [row.product_id, hostProductMediaPath(actor.providerId, row.product_id, row.asset_id)]));
}

/** The Japan date of an instant (the host's days are Japan days). */
function japanDateOf(utc: string): string {
  return new Date(Date.parse(utc) + 9 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * Whether the busy read has a connection to read with, and whether Google took the permission back (#860). The row in
 * `provider_google_calendars` outlives both: a connection whose maker is no longer an active OWNER is not read any more
 * (the settings page already counts it as not connected), and a refused read leaves the failed row the notice is about.
 */
async function readGoogleConnection(pool: Pool, providerId: string, failed: boolean): Promise<{ readable: boolean; revoked: boolean }> {
  const result = await pool.query<{ readable: boolean; revoked: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM provider_google_connections c
                      JOIN provider_memberships m ON m.provider_id=c.provider_id AND m.member_identity_id=c.connected_by_actor_id
                       AND m.active=true AND m.role='OWNER'
                     WHERE c.provider_id=$1) AS readable,
            $2::boolean AND EXISTS (SELECT 1 FROM outbox_messages o JOIN provider_google_connections c ON c.provider_id=o.provider_id
                     WHERE o.provider_id=$1 AND o.deduplication_key='host-push:google-calendar:revoked:' || c.connection_generation::text) AS revoked`,
    [providerId, failed],
  );
  return { readable: result.rows[0]?.readable === true, revoked: result.rows[0]?.revoked === true };
}

/** A private host read model. Mutations and booking decisions remain in ExperienceStore. */
export async function readHostCalendar(pool: Pool, store: ExperienceStore, actor: HostActor, fromDate: string, toDate: string): Promise<HostCalendarData> {
  const products = await store.listCalendarProducts(actor);
  const scope = actor.calendarScope === "OPERATOR" || products.some((product) => product.access.basis === "OPERATOR") ? "OPERATOR" : "MEMBER";
  if (scope === "OPERATOR" && products.length === 0) throw new StoreAccessDeniedError();
  const membership = scope === "MEMBER" ? await store.verifyActiveMembership(actor) : null;
  if (scope === "MEMBER" && !membership) throw new StoreAccessDeniedError();
  const [schedule, covers] = await Promise.all([
    Promise.all(products.map(async (product) => ({ product, views: await store.listSchedule(actor, product.id) }))),
    config.experienceHostPublicationApiEnabled && membership?.role === "OWNER" && actor.calendarRoleCeiling !== "EDITOR" && products.length > 0
      ? readCovers(pool, actor, products.map(({ id }) => id)).catch(() => null)
      : null,
  ]);
  const rules = schedule.flatMap(({ product, views }) => views.map(({ rule }) => ({
    ...rule.rule,
    experienceId: product.id,
    version: rule.version,
  })));
  const expanded = schedule.flatMap(({ product, views }) => views.flatMap((view) => {
    const overrideVersions = new Map(view.overrides.map((entry) => [entry.override.occurrenceId, entry.version]));
    const salesStateVersions = new Map(view.salesStates.map((entry) => [entry.state.occurrenceId, entry.version]));
    return expandOccurrences({
      rule: view.rule.rule,
      overrides: view.overrides.map((entry) => entry.override),
      salesStates: view.salesStates.map((entry) => entry.state),
      fromDate,
      toDate,
    }).map((occurrence) => ({
      occurrence,
      experienceId: product.id,
      experienceTitle: product.publicTitle,
      overrideVersion: overrideVersions.get(occurrence.id),
      salesStateVersion: salesStateVersions.get(occurrence.id),
    }));
  }));
  if (expanded.length > 2_000) throw new RangeError("Too many occurrences in the requested range");

  const google = scope === "MEMBER" ? await store.getGoogleCalendar(actor) : null;
  const nowUtc = new Date().toISOString();
  const fromUtc = tokyoLocalToUtc(fromDate, "00:00");
  const untilUtc = tokyoLocalToUtc(addLocalDays(toDate, 1), "00:00");
  // The same row and the same rule as a booking's inventory (google-readiness.ts); the view's width does not change the answer.
  const state = google ? googleBusyScreenState(google, untilUtc, nowUtc) : null;
  const syncStatus = state?.status ?? "STALE";
  // An extra word about the connection must never take the calendar down: if it cannot be read, the screen simply says nothing more.
  const connection = google && scope === "MEMBER" ? await readGoogleConnection(pool, actor.providerId, syncStatus === "FAILED").catch(() => null) : null;
  const busyResult = scope === "MEMBER" && google ? await pool.query<{ start_at: Date; end_at: Date }>(
    `SELECT b.start_at, b.end_at FROM google_busy_intervals b
      WHERE b.provider_id=$1 AND b.opaque_calendar_id=$3 AND b.end_at>$4 AND b.start_at<$5
        AND EXISTS (SELECT 1 FROM provider_memberships m WHERE m.provider_id=b.provider_id AND m.member_identity_id=$2 AND m.active=true)
      ORDER BY b.start_at LIMIT 5000`,
    [actor.providerId, actor.actorId, google.opaqueCalendarId, fromUtc, untilUtc],
  ) : { rows: [] };
  const busyIntervals: BusyInterval[] = busyResult.rows.map((row) => ({ startUtc: row.start_at.toISOString(), endUtc: row.end_at.toISOString() }));

  const inventoryByOccurrence = await evaluateStoredInventories(pool, actor.providerId, expanded.map(({ occurrence, experienceId }) => ({
    productId: experienceId, occurrence, requestedSeats: 1,
  })), nowUtc);
  const occurrences = expanded.map(({ occurrence, experienceId, experienceTitle, overrideVersion, salesStateVersion }) => {
    const result = inventoryByOccurrence.get(occurrence.id)?.availability;
    if (result === undefined) throw new Error("Inventory evaluation did not return a host calendar occurrence.");
    const common = {
      ...occurrence,
      experienceId,
      experienceTitle,
      ...(overrideVersion === undefined ? {} : { overrideVersion }),
      ...(salesStateVersion === undefined ? {} : { salesStateVersion }),
      availabilityReason: result.reason,
      canReschedule: result.confirmedSeats === 0 && result.heldSeats === 0 && result.reason !== "EXTERNAL_RESERVATION_UNRESOLVED",
    };
    return scope === "MEMBER" ? { ...common, availableSeats: result.availableSeats, confirmedSeats: result.confirmedSeats, heldSeats: result.heldSeats } : common;
  });
  occurrences.sort((a, b) => a.startUtc.localeCompare(b.startUtc));

  return {
    scope,
    preview: false,
    canEdit: scope === "OPERATOR" || membership?.role === "OWNER" || membership?.role === "COHOST" || membership?.role === "EDITOR",
    experiences: products.map((product) => ({
      id: product.id, title: product.publicTitle, ...(scope === "MEMBER" ? { cover: covers?.get(product.id) ?? null } : {}),
    })),
    rules, occurrences, busyIntervals,
    google: scope === "OPERATOR"
      ? { connected: false, canManage: false, blockingEnabled: false, syncStatus: "STALE" }
      : {
        connected: google !== null, canManage: membership?.role === "OWNER", blockingEnabled: google?.blockingEnabled ?? false, syncStatus,
        ...(google?.lastSucceededAtUtc === undefined ? {} : { lastCheckedAt: google.lastSucceededAtUtc }),
        ...(state?.coveredThroughUtc === undefined ? {} : { coveredThrough: japanDateOf(state.coveredThroughUtc) }),
        ...(connection !== null && (!connection.readable || connection.revoked) ? { needsReconnect: true } : {}),
      },
  };
}
