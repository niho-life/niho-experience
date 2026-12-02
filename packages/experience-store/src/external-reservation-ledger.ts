import { createHash } from "node:crypto";
import type { Occurrence } from "@niho-experience/experience-domain";
import type { PoolClient } from "pg";
import type { ExternalReservationObservation } from "./channels.ts";
import { StoreConflictError } from "./errors.ts";
import { evaluateStoredInventory } from "./inventory.ts";
import { enqueueCalendarRecalculation } from "./inventory-outbox.ts";
import {
  recordConflictCase,
  recordPropagationMeasurements,
  type ConflictPartner,
  type PendingPropagationMeasurement,
} from "./external-reservation-attention.ts";
import { externalReservationGuestName, upsertExternalReservationGuest } from "./external-reservation-guests.ts";
import { enqueueOtaBookingNotification, type OtaBookingChange } from "./host-notification-outbox.ts";
import { enqueueClosedProviderExternalReservationNotice } from "./office-notices.ts";
import { isoValue, type DbRow } from "./rows.ts";

export interface ExternalReservationReadAuthority {
  readonly readId: string;
  readonly generation: number;
  readonly providerId: string;
  readonly accountId: string;
  readonly listingId: string;
  readonly productId: string;
  readonly targetSite: string;
  readonly targetExternalAccountId: string;
  readonly targetExternalProductId: string;
  readonly targetExternalOptionId: string;
}

export interface ExternalReservationCanonicalTarget {
  readonly occurrence: Occurrence;
}

/**
 * What the ledger does besides the inventory (#194, both default OFF): keep the guest details a reader sent, and tell
 * the product's OWNER and operators of a reservation that is new, cancelled or moved.
 */
export interface ExternalReservationApplyOptions {
  readonly guestDetails: boolean;
  readonly notifications: boolean;
}

const NO_OTA_EXTRAS: ExternalReservationApplyOptions = { guestDetails: false, notifications: false };

export interface ExternalReservationApplyResult {
  readonly applied: number;
  readonly duplicates: number;
  readonly stale: number;
  readonly needsReview: number;
  readonly affectedOccurrences: ReadonlySet<string>;
}

function integer(row: DbRow, key: string): number {
  const value = Number(row[key]);
  if (!Number.isSafeInteger(value)) throw new StoreConflictError(`Database returned an invalid ${key}.`);
  return value;
}

function text(row: DbRow, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw new StoreConflictError(`Database returned an invalid ${key}.`);
  return value;
}

/**
 * The inventory facts' fingerprint: the guest details are left out, so that a name or a phone number the site adds
 * later is no new revision, and so that no digest of them is kept in the 7-year audit (they are erased after a year).
 */
export function externalReservationObservationFingerprint(observation: ExternalReservationObservation): string {
  const { guest: _guest, ...facts } = observation;
  return createHash("sha256").update(JSON.stringify(facts), "utf8").digest("hex");
}

/**
 * Applies already validated canonical reservation facts inside the caller's
 * provider-inventory transaction. Both occurrence and window reads use this
 * single ledger/inventory implementation.
 */
export async function applyExternalReservationObservations(
  client: PoolClient,
  authority: ExternalReservationReadAuthority,
  observations: readonly ExternalReservationObservation[],
  resolveTarget: (observation: ExternalReservationObservation) => Promise<ExternalReservationCanonicalTarget | null>,
  nowIso: () => string,
  options: ExternalReservationApplyOptions = NO_OTA_EXTRAS,
): Promise<ExternalReservationApplyResult> {
  const affectedOccurrences = new Set<string>();
  let applied = 0;
  let duplicates = 0;
  let stale = 0;
  let needsReview = 0;
  const pendingMeasurements: PendingPropagationMeasurement[] = [];
  const notifier = options.notifications ? otaBookingNotifier(client, authority) : null;

  const notifyOfficeIfClosed = async (observation: ExternalReservationObservation): Promise<void> => {
    if (observation.status !== "PENDING" && observation.status !== "CONFIRMED") return;
    await enqueueClosedProviderExternalReservationNotice(client, {
      providerId: authority.providerId,
      accountRef: authority.accountId,
      site: authority.targetSite,
      externalAccountId: authority.targetExternalAccountId,
      externalReservationId: observation.externalReservationId,
      productId: authority.productId,
      externalProductId: observation.externalProductId,
      externalOptionId: observation.externalOptionId ?? "",
      sourceStartAtUtc: observation.sourceStartAtUtc,
      sourceEndAtUtc: observation.sourceEndAtUtc,
      status: observation.status,
    });
  };

  for (const observation of observations) {
    const externalOptionId = observation.externalOptionId ?? "";
    const observationFingerprint = externalReservationObservationFingerprint(observation);
    const key: [string, string, string] = [authority.targetSite, authority.targetExternalAccountId, observation.externalReservationId];
    const ledgerResult = await client.query<DbRow>(
      `SELECT * FROM external_reservations
        WHERE source_site=$1 AND source_external_account_id=$2 AND external_reservation_id=$3 FOR UPDATE`, key,
    );
    let ledger = ledgerResult.rows[0];
    let disposition: "APPLIED" | "DUPLICATE" | "STALE" | "NEEDS_REVIEW" = "APPLIED";
    let reviewReason: string | null = null;
    if (ledger && integer(ledger, "last_read_generation") >= authority.generation) disposition = "STALE";
    if (disposition === "APPLIED" && ledger?.source_updated_at !== null && ledger?.source_updated_at !== undefined
      && observation.sourceUpdatedAtUtc !== undefined) {
      const previousUpdated = isoValue(ledger, "source_updated_at");
      if (observation.sourceUpdatedAtUtc < previousUpdated) disposition = "STALE";
      else if (observation.sourceUpdatedAtUtc === previousUpdated) {
        disposition = ledger.current_fingerprint === observationFingerprint ? "DUPLICATE" : "NEEDS_REVIEW";
        if (disposition === "NEEDS_REVIEW") reviewReason = "CONFLICTING_SOURCE_VERSION";
      }
    }
    if (disposition === "APPLIED" && ledger?.current_fingerprint === observationFingerprint) disposition = "DUPLICATE";
    if (disposition === "APPLIED" && observation.sourceRevision !== undefined
      && ledger?.source_revision === observation.sourceRevision) {
      disposition = "NEEDS_REVIEW";
      reviewReason = "CONFLICTING_SOURCE_VERSION";
    }
    const target = observation.externalProductId === authority.targetExternalProductId
      && externalOptionId === authority.targetExternalOptionId ? await resolveTarget(observation) : null;
    // A fresh exact read can resolve a previous bad target/source observation.
    if (disposition === "DUPLICATE" && target && (ledger?.occurrence_id === null
      || (ledger?.needs_review === true && ["TARGET_MISMATCH", "CONFLICTING_SOURCE_VERSION"].includes(String(ledger.review_reason))))) disposition = "APPLIED";
    if (disposition !== "STALE" && !target) {
      disposition = "NEEDS_REVIEW";
      reviewReason = "TARGET_MISMATCH";
    }

    if (disposition === "STALE" || disposition === "DUPLICATE") {
      if (!ledger) throw new StoreConflictError("Reservation ordering state is invalid.");
      if (disposition === "DUPLICATE") {
        await client.query(
          `UPDATE external_reservations SET last_read_generation=GREATEST(last_read_generation,$4),updated_at=$5
            WHERE source_site=$1 AND source_external_account_id=$2 AND external_reservation_id=$3`,
          [...key, authority.generation, nowIso()],
        );
        // The same reservation read again: details the site shows only now (a phone, a note) are still kept.
        if (options.guestDetails && observation.guest !== undefined) await upsertExternalReservationGuest(client, keyParts(key), observation.guest);
        duplicates += 1;
      } else stale += 1;
      await client.query(
        `INSERT INTO external_reservation_revisions
          (source_site,source_external_account_id,external_reservation_id,read_id,read_generation,local_revision,
           external_product_id,external_option_id,source_start_at,source_end_at,seats,status,source_updated_at,source_revision,
           observation_fingerprint,disposition,review_reason)
         VALUES ($1,$2,$3,$4::uuid,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,NULL)`,
        [...key, authority.readId, authority.generation, integer(ledger, "local_revision"), observation.externalProductId, externalOptionId,
          observation.sourceStartAtUtc, observation.sourceEndAtUtc, observation.seats, observation.status,
          observation.sourceUpdatedAtUtc ?? null, observation.sourceRevision ?? null, observationFingerprint, disposition],
      );
      continue;
    }

    if (disposition === "NEEDS_REVIEW") {
      if (!ledger) {
        const inserted = await client.query<DbRow>(
          `INSERT INTO external_reservations
            (source_site,source_external_account_id,external_reservation_id,provider_id,account_id,listing_id,product_id,occurrence_id,
             external_product_id,external_option_id,source_start_at,source_end_at,seats,status,local_revision,source_updated_at,
             source_revision,last_read_generation,current_fingerprint,needs_review,review_reason)
           VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,$8,$9,$10,$11,$12,$13,1,$14,$15,$16,$17,true,$18)
           RETURNING *`,
          [...key, authority.providerId, authority.accountId, authority.listingId, authority.productId, observation.externalProductId, externalOptionId,
            observation.sourceStartAtUtc, observation.sourceEndAtUtc, observation.seats, observation.status,
            observation.sourceUpdatedAtUtc ?? null, observation.sourceRevision ?? null, authority.generation, observationFingerprint, reviewReason],
        );
        ledger = inserted.rows[0]!;
      } else {
        await client.query(
          `UPDATE external_reservations SET needs_review=true,review_reason=$4,updated_at=$5,
             last_read_generation=GREATEST(last_read_generation,$6)
            WHERE source_site=$1 AND source_external_account_id=$2 AND external_reservation_id=$3`,
          [...key, reviewReason, nowIso(), authority.generation],
        );
      }
      await client.query(
        `INSERT INTO external_reservation_revisions
          (source_site,source_external_account_id,external_reservation_id,read_id,read_generation,local_revision,
           external_product_id,external_option_id,source_start_at,source_end_at,seats,status,source_updated_at,source_revision,
           observation_fingerprint,disposition,review_reason)
         VALUES ($1,$2,$3,$4::uuid,$5,NULL,$6,$7,$8,$9,$10,$11,$12,$13,$14,'NEEDS_REVIEW',$15)`,
        [...key, authority.readId, authority.generation, observation.externalProductId, externalOptionId, observation.sourceStartAtUtc,
          observation.sourceEndAtUtc, observation.seats, observation.status, observation.sourceUpdatedAtUtc ?? null,
          observation.sourceRevision ?? null, observationFingerprint, reviewReason],
      );
      await notifyOfficeIfClosed(observation);
      needsReview += 1;
      continue;
    }

    if (!target) throw new StoreConflictError("Reservation target resolution is invalid.");
    const occurrence = target.occurrence;
    const oldOccurrenceId = ledger?.occurrence_id === null || ledger?.occurrence_id === undefined ? undefined : text(ledger, "occurrence_id");
    const localRevision = ledger === undefined ? 1 : integer(ledger, "local_revision") + 1;
    const inventory = await evaluateStoredInventory(client, authority.providerId, authority.productId, occurrence, nowIso(), observation.seats);
    const active = observation.status === "PENDING" || observation.status === "CONFIRMED";
    const wasActiveAnywhere = ledger !== undefined && (ledger.status === "PENDING" || ledger.status === "CONFIRMED")
      && oldOccurrenceId !== undefined;
    const wasActiveHere = wasActiveAnywhere && oldOccurrenceId === occurrence.id;
    let inventoryConflict = false;
    let partners: ConflictPartner[] = [];
    if (active) {
      const direct = await client.query<DbRow>(
        `SELECT COALESCE(sum(seats),0)::text AS seats,count(*)::text AS groups FROM bookings
          WHERE provider_id=$1 AND occurrence_id=$2
            AND (status='CONFIRMED' OR (status='HOLD' AND hold_expires_at>$3))`,
        [authority.providerId, occurrence.id, nowIso()],
      );
      const external = await client.query<DbRow>(
        `SELECT COALESCE(sum(seats),0)::text AS seats,count(*)::text AS groups FROM external_reservations
          WHERE provider_id=$1 AND occurrence_id=$2 AND status IN ('PENDING','CONFIRMED')
            AND NOT (source_site=$3 AND source_external_account_id=$4 AND external_reservation_id=$5)`,
        [authority.providerId, occurrence.id, ...key],
      );
      const directSeats = Number(direct.rows[0]?.seats ?? 0);
      const externalSeats = Number(external.rows[0]?.seats ?? 0);
      const otherGroups = Number(direct.rows[0]?.groups ?? 0) + Number(external.rows[0]?.groups ?? 0);
      inventoryConflict = inventory.bookingMode === "PRIVATE_GROUP"
        ? otherGroups > 0
        : directSeats + externalSeats + observation.seats > occurrence.capacity;
      const resourceIds = inventory.occupancies.map((occupancy) => occupancy.resourceId);
      if (!inventoryConflict && resourceIds.length > 0) {
        const collision = await client.query<DbRow>(
          `WITH requested AS (
             SELECT * FROM unnest($2::text[],$3::timestamptz[],$4::timestamptz[]) AS r(resource_id,start_at,end_at)
           )
           (SELECT DISTINCT 'DIRECT'::text AS kind,b.id::text AS booking_id,NULL::text AS source_site,NULL::text AS source_external_account_id,
                   NULL::text AS external_reservation_id,NULL::bigint AS local_revision,b.seats
             FROM booking_resource_occupancies o
             JOIN requested r ON r.resource_id=o.resource_id AND o.end_at>r.start_at AND o.start_at<r.end_at
             JOIN bookings b ON b.provider_id=o.provider_id AND b.id=o.booking_id
            WHERE o.provider_id=$1
              AND (b.status='CONFIRMED' OR (b.status='HOLD' AND b.hold_expires_at>$5))
              AND NOT (b.product_id=$9 AND b.occurrence_id=$10))
           UNION ALL
           (SELECT DISTINCT 'EXTERNAL'::text,NULL::text,e.source_site,e.source_external_account_id,e.external_reservation_id,e.local_revision,e.seats
             FROM external_reservation_resource_occupancies o
             JOIN requested r ON r.resource_id=o.resource_id AND o.end_at>r.start_at AND o.start_at<r.end_at
             JOIN external_reservations e ON e.source_site=o.source_site
              AND e.source_external_account_id=o.source_external_account_id AND e.external_reservation_id=o.external_reservation_id
              AND e.local_revision=o.local_revision
            WHERE o.provider_id=$1 AND e.status IN ('PENDING','CONFIRMED')
              AND NOT (e.source_site=$6 AND e.source_external_account_id=$7 AND e.external_reservation_id=$8)
              AND NOT (e.product_id=$9 AND e.occurrence_id=$10))
           LIMIT 50`,
          [authority.providerId, resourceIds, inventory.occupancies.map((item) => item.startAtUtc),
            inventory.occupancies.map((item) => item.endAtUtc), nowIso(), ...key, authority.productId, occurrence.id],
        );
        inventoryConflict = collision.rows[0] !== undefined;
        partners = collision.rows.map((row): ConflictPartner => row.kind === "DIRECT"
          ? { kind: "DIRECT", bookingId: text(row, "booking_id"), seats: integer(row, "seats") }
          : {
            kind: "EXTERNAL", localRevision: integer(row, "local_revision"), seats: integer(row, "seats"),
            key: { site: text(row, "source_site"), externalAccountId: text(row, "source_external_account_id"), externalReservationId: text(row, "external_reservation_id") },
          });
      }
    }
    const ledgerValues = [...key, authority.providerId, authority.accountId, authority.listingId, authority.productId, occurrence.id,
      observation.externalProductId, externalOptionId, observation.sourceStartAtUtc, observation.sourceEndAtUtc,
      observation.seats, observation.status, localRevision, observation.sourceUpdatedAtUtc ?? null,
      observation.sourceRevision ?? null, authority.generation, observationFingerprint, inventoryConflict, inventoryConflict ? "INVENTORY_CONFLICT" : null];
    const written = await client.query<DbRow>(
      `INSERT INTO external_reservations
        (source_site,source_external_account_id,external_reservation_id,provider_id,account_id,listing_id,product_id,occurrence_id,
         external_product_id,external_option_id,source_start_at,source_end_at,seats,status,local_revision,source_updated_at,
         source_revision,last_read_generation,current_fingerprint,needs_review,review_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
       ON CONFLICT (source_site,source_external_account_id,external_reservation_id) DO UPDATE SET
         provider_id=EXCLUDED.provider_id,account_id=EXCLUDED.account_id,listing_id=EXCLUDED.listing_id,product_id=EXCLUDED.product_id,
         occurrence_id=EXCLUDED.occurrence_id,external_product_id=EXCLUDED.external_product_id,external_option_id=EXCLUDED.external_option_id,
         source_start_at=EXCLUDED.source_start_at,source_end_at=EXCLUDED.source_end_at,seats=EXCLUDED.seats,status=EXCLUDED.status,
         local_revision=EXCLUDED.local_revision,source_updated_at=EXCLUDED.source_updated_at,source_revision=EXCLUDED.source_revision,
         last_read_generation=EXCLUDED.last_read_generation,current_fingerprint=EXCLUDED.current_fingerprint,
         needs_review=EXCLUDED.needs_review,review_reason=EXCLUDED.review_reason,updated_at=clock_timestamp()
       RETURNING host_ref::text AS host_ref`, ledgerValues,
    );
    const hostRef = text(written.rows[0] ?? {}, "host_ref");
    const guestName = !options.guestDetails ? null : observation.guest !== undefined
      ? await upsertExternalReservationGuest(client, keyParts(key), observation.guest)
      : await externalReservationGuestName(client, keyParts(key));
    await client.query(
      `INSERT INTO external_reservation_inventory_snapshots
        (source_site,source_external_account_id,external_reservation_id,local_revision,provider_id,product_id,occurrence_id,
         booking_mode,occurrence_start_at,occurrence_end_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [...key, localRevision, authority.providerId, authority.productId, occurrence.id, inventory.bookingMode, occurrence.startUtc, occurrence.endUtc],
    );
    for (const occupancy of inventory.occupancies) {
      await client.query(
        `INSERT INTO external_reservation_resource_occupancies
          (source_site,source_external_account_id,external_reservation_id,local_revision,provider_id,product_id,occurrence_id,
           resource_id,resource_kind,prepare_minutes,cleanup_minutes,start_at,end_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [...key, localRevision, authority.providerId, authority.productId, occurrence.id, occupancy.resourceId, occupancy.resourceKind,
          occupancy.prepareMinutes, occupancy.cleanupMinutes, occupancy.startAtUtc, occupancy.endAtUtc],
      );
    }
    const writtenAtUtc = nowIso();
    await notifyOfficeIfClosed(observation);
    await client.query(
      `INSERT INTO external_reservation_revisions
        (source_site,source_external_account_id,external_reservation_id,read_id,read_generation,local_revision,
         external_product_id,external_option_id,source_start_at,source_end_at,seats,status,source_updated_at,source_revision,
         observation_fingerprint,disposition,review_reason)
       VALUES ($1,$2,$3,$4::uuid,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'APPLIED',$16)`,
      [...key, authority.readId, authority.generation, localRevision, observation.externalProductId, externalOptionId,
        observation.sourceStartAtUtc, observation.sourceEndAtUtc, observation.seats, observation.status,
        observation.sourceUpdatedAtUtc ?? null, observation.sourceRevision ?? null, observationFingerprint,
        inventoryConflict ? "INVENTORY_CONFLICT" : null],
    );
    const reservationKey = { site: key[0], externalAccountId: key[1], externalReservationId: key[2] };
    // Attention only: a conflict is queued for staff and nothing is cancelled or contacted.
    if (active && inventoryConflict) {
      await recordConflictCase(client, {
        providerId: authority.providerId, productId: authority.productId, occurrenceId: occurrence.id, nowUtc: writtenAtUtc,
        reservation: { key: reservationKey, localRevision, seats: observation.seats }, partners,
      });
    }
    // Measured once per revision that newly occupies this occurrence (new, moved, or restored).
    if (active && !wasActiveHere) {
      pendingMeasurements.push({
        providerId: authority.providerId, productId: authority.productId, occurrenceId: occurrence.id, sourceListingId: authority.listingId,
        key: reservationKey, localRevision, detectedAtUtc: writtenAtUtc,
        ...(observation.sourceUpdatedAtUtc === undefined ? {} : { sourceUpdatedAtUtc: observation.sourceUpdatedAtUtc }),
      });
    }
    if (notifier) {
      // New here (first seen, restored, or out of quarantine), cancelled after being active, or moved while active.
      const change: OtaBookingChange | null = active && !wasActiveAnywhere ? "NEW"
        : !active && wasActiveAnywhere ? "CANCELLED"
          : active && oldOccurrenceId !== occurrence.id ? "RESCHEDULED" : null;
      if (change) {
        await notifier({
          change, hostRef, localRevision, occurrence, seats: observation.seats, guestName, nowUtc: writtenAtUtc,
          ...(change === "RESCHEDULED" && ledger ? { previousStartsAt: isoValue(ledger, "source_start_at") } : {}),
        });
      }
    }
    if (oldOccurrenceId) affectedOccurrences.add(oldOccurrenceId);
    affectedOccurrences.add(occurrence.id);
    applied += 1;
    if (inventoryConflict) needsReview += 1;
  }

  for (const occurrenceId of affectedOccurrences) {
    await enqueueCalendarRecalculation(client, {
      providerId: authority.providerId, aggregateType: "schedule_occurrence", aggregateId: occurrenceId, cause: "external_reservation_changed",
    });
  }
  if (needsReview > 0) {
    await enqueueCalendarRecalculation(client, {
      providerId: authority.providerId, aggregateType: "provider_inventory", aggregateId: authority.providerId, cause: "external_reservation_review",
    });
  }
  // After the outbox events above, so each measurement's watermark covers the event that reflects it.
  await recordPropagationMeasurements(client, authority.providerId, pendingMeasurements);
  return { applied, duplicates, stale, needsReview, affectedOccurrences };
}

function keyParts(key: readonly [string, string, string]): { site: string; externalAccountId: string; externalReservationId: string } {
  return { site: key[0], externalAccountId: key[1], externalReservationId: key[2] };
}

interface OtaBookingEvent {
  readonly change: OtaBookingChange;
  readonly hostRef: string;
  readonly localRevision: number;
  readonly occurrence: Occurrence;
  readonly previousStartsAt?: string;
  readonly seats: number;
  readonly guestName: string | null;
  readonly nowUtc: string;
}

/**
 * Writes the push rows of one apply call (#194). The first complete read of a listing is its baseline: the bookings it
 * finds were made before this site read them, so a listing without a complete read yet tells nobody. A session that
 * already began is no news either. The product's title is read once.
 */
function otaBookingNotifier(client: PoolClient, authority: ExternalReservationReadAuthority): (event: OtaBookingEvent) => Promise<void> {
  let context: Promise<{ readonly baseline: boolean; readonly title: string | null }> | null = null;
  const load = async () => {
    const health = await client.query(
      "SELECT 1 FROM external_reservation_listing_health WHERE provider_id=$1 AND listing_id=$2", [authority.providerId, authority.listingId],
    );
    const product = await client.query<DbRow>(
      "SELECT public_title FROM experience_products WHERE provider_id=$1 AND id=$2", [authority.providerId, authority.productId],
    );
    const title = product.rows[0]?.public_title;
    return { baseline: health.rows.length === 0, title: typeof title === "string" ? title : null };
  };
  return async (event) => {
    context ??= load();
    const { baseline, title } = await context;
    if (baseline || title === null || event.occurrence.startUtc <= event.nowUtc) return;
    await enqueueOtaBookingNotification(client, {
      providerId: authority.providerId, change: event.change, site: authority.targetSite, ref: event.hostRef,
      localRevision: event.localRevision, productId: authority.productId, experienceTitle: title,
      startsAt: event.occurrence.startUtc, seats: event.seats, guestName: event.guestName,
      ...(event.previousStartsAt === undefined ? {} : { previousStartsAt: event.previousStartsAt }),
    });
  };
}
