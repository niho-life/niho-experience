import type { NextRequest } from "next/server";
import { DomainValidationError, addLocalDays, assertLocalDate, expandOccurrences, localDateDistance, parseScheduleRule, tokyoLocalToUtc, type ScheduleRule } from "@niho-experience/experience-domain";
import { StoreAccessDeniedError, StoreConflictError, StoreNotFoundError, StoreValidationError } from "@niho-experience/experience-store";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { readHostCalendar } from "@/lib/experience/calendar-read";
import { syncGoogleBusy } from "@/lib/experience/google-connection";
import { experiencePool, experienceStore } from "@/lib/experience/store-server";
import { calendarActor } from "@/lib/experience/calendar-actor";
import { mutationFromSameOrigin } from "@/lib/host/relay";
import { hostNotFound, isHostMock, noStoreJson, siteOrigin } from "@/lib/host/server";
import { config } from "@/lib/config";

export const runtime = "nodejs";
const MAX_BODY_BYTES = 16 * 1024;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function failure(error: unknown): Response {
  if (error instanceof StoreAccessDeniedError) return noStoreJson({ error: "forbidden" }, 403);
  if (error instanceof StoreNotFoundError) return noStoreJson({ error: "not_found" }, 404);
  // `error` stays as it was (an older screen reads only that); `reason` and what goes with it say why, for the host's screen (#866).
  if (error instanceof PastStartError) return noStoreJson(PAST_START, 400);
  if (error instanceof StoreConflictError) return noStoreJson({ error: "conflict", ...(error.detail ?? {}) }, 409);
  if (error instanceof StoreValidationError || error instanceof DomainValidationError || error instanceof RangeError || error instanceof URIError) return noStoreJson({ error: "invalid_input" }, 400);
  return noStoreJson({ error: "calendar_unavailable" }, 503);
}

/**
 * A start that has already begun cannot be created or moved to (#866). Kept here, at the host's own entrance, not in the store: the store's
 * schedule save also serves the admin's draft preparation and every fixture, which may legitimately hold past dates. It runs through the
 * store's `beforeWrite`, so a resend of a command that was already saved still answers with its receipt.
 */
const PAST_START = { error: "invalid_input", reason: "PAST_START" } as const;
class PastStartError extends StoreValidationError {
  constructor() {
    super("The start has already begun.");
    this.name = "PastStartError";
  }
}
function startedAlready(localDate: string, localStartTime: string): boolean {
  return tokyoLocalToUtc(localDate, localStartTime) <= new Date().toISOString();
}
/**
 * A new repeat is refused only when none of its first occurrences is still to come: it starts on the first matching day, not on `startsOn`
 * (a weekend rule added on a Tuesday starts on Saturday), and a matching day whose time has passed is skipped for the next one.
 */
function hasUpcomingStart(rule: ScheduleRule): boolean {
  const horizon = addLocalDays(rule.startsOn, 14);
  const toDate = rule.endsOn !== undefined && rule.endsOn < horizon ? rule.endsOn : horizon;
  const starts = expandOccurrences({ rule, fromDate: rule.startsOn, toDate });
  const now = new Date().toISOString();
  // No occurrence at all is not this check's to say (the rule's own validation and the store's already do).
  return starts.length === 0 || starts.some((item) => item.startUtc > now);
}

function preview(providerId: string, fromDate: string, toDate: string): HostCalendarData {
  const rule: ScheduleRule = {
    id: `preview-${providerId}`, timeZone: "Asia/Tokyo", startsOn: fromDate, localStartTime: "10:00", durationMinutes: 90,
    capacity: 4, bookingCutoffMinutes: 120, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, recurrence: { kind: "WEEKLY" },
  };
  const occurrences = expandOccurrences({ rule, fromDate, toDate }).map((item) => ({ ...item, experienceId: "synthetic-experience", experienceTitle: "合成データの体験", availableSeats: 4, availabilityReason: "AVAILABLE" as const }));
  return { scope: "MEMBER", preview: true, canEdit: false, experiences: [{ id: "synthetic-experience", title: "合成データの体験", cover: null }], rules: [{ ...rule, experienceId: "synthetic-experience" }], occurrences: occurrences.map((item) => ({ ...item, confirmedSeats: 0, heldSeats: 0, canReschedule: true })), busyIntervals: [], google: { connected: false, canManage: false, blockingEnabled: false, syncStatus: "STALE" } };
}

export async function GET(request: NextRequest) {
  if (!config.hostConsoleEnabled) return hostNotFound();
  const fromDate = request.nextUrl.searchParams.get("fromDate");
  const toDate = request.nextUrl.searchParams.get("toDate");
  try {
    assertLocalDate(fromDate, "fromDate");
    assertLocalDate(toDate, "toDate");
    if (localDateDistance(fromDate, toDate) < 0 || localDateDistance(fromDate, toDate) > 89) return noStoreJson({ error: "invalid_range" }, 400);
    const result = await calendarActor(request.nextUrl.searchParams.get("providerId"));
    if ("response" in result) return result.response;
    if (isHostMock()) return noStoreJson(preview(result.actor.providerId, fromDate, toDate));
    const pool = experiencePool();
    const store = experienceStore();
    if (!pool || !store) return noStoreJson({ error: "calendar_not_configured" }, 503);
    const google = result.access.kind === "MEMBER" ? await store.getGoogleCalendar(result.actor) : null;
    if (google && google.blockingEnabled && (google.syncStatus !== "FRESH" || !google.freshUntilUtc || google.freshUntilUtc <= new Date().toISOString())) {
      try { await syncGoogleBusy(pool, store, result.actor.providerId); } catch { /* The store marks this provider failed; availability stays closed. */ }
    }
    const data = await readHostCalendar(pool, store, result.actor, fromDate, toDate);
    const nihoCanEdit = result.access.kind === "OPERATOR" || result.access.nihoRole === "OWNER" || result.access.nihoRole === "EDITOR";
    const resourceSettingsEnabled = process.env.EXPERIENCE_RESOURCE_GOOGLE_ENABLED === "true" && result.access.kind === "MEMBER" && result.access.nihoRole === "OWNER";
    const resourceBlockingEnabled = resourceSettingsEnabled && (await pool.query(
      "SELECT 1 FROM resource_google_calendars WHERE provider_id=$1 AND enabled=true LIMIT 1", [result.actor.providerId],
    )).rows.length > 0;
    return noStoreJson({ ...data, canEdit: data.canEdit && nihoCanEdit, google: { ...data.google, canManage: data.google.canManage && result.access.kind === "MEMBER" && result.access.nihoRole === "OWNER", resourceSettingsEnabled, resourceBlockingEnabled } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  if (!config.hostConsoleEnabled) return hostNotFound();
  if (!mutationFromSameOrigin("POST", request.headers, siteOrigin())) return noStoreJson({ error: "cross_site_request" }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return noStoreJson({ error: "invalid_content_type" }, 415);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return noStoreJson({ error: "payload_too_large" }, 413);
  const bodyBytes = await request.arrayBuffer();
  if (bodyBytes.byteLength > MAX_BODY_BYTES) return noStoreJson({ error: "payload_too_large" }, 413);
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bodyBytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return noStoreJson({ error: "invalid_body" }, 400);
    body = parsed as Record<string, unknown>;
  } catch { return noStoreJson({ error: "invalid_body" }, 400); }

  const result = await calendarActor(body.providerId);
  if ("response" in result) return result.response;
  if (result.access.kind === "MEMBER" && result.access.nihoRole !== "OWNER" && result.access.nihoRole !== "EDITOR") return noStoreJson({ error: "forbidden" }, 403);
  if (isHostMock()) return noStoreJson({ error: "preview_read_only" }, 403);
  const pool = experiencePool();
  const store = experienceStore();
  if (!pool || !store) return noStoreJson({ error: "calendar_not_configured" }, 503);
  try {
    if (typeof body.commandId !== "string" || !UUID_V4.test(body.commandId)) return noStoreJson({ error: "invalid_command_id" }, 400);
    if (body.action === "createRule") {
      if (typeof body.experienceId !== "string" || !body.rule || typeof body.rule !== "object" || Array.isArray(body.rule)) return noStoreJson({ error: "invalid_body" }, 400);
      const rule = parseScheduleRule({ ...body.rule, id: body.commandId });
      const saved = await store.saveScheduleRule(result.actor, body.experienceId, rule, null, body.commandId, {
        beforeWrite: () => { if (!hasUpcomingStart(rule)) throw new PastStartError(); },
      });
      return noStoreJson({ id: saved.aggregateId, version: saved.version }, saved.repeated ? 200 : 201);
    }
    if (body.action === "removeRuleEnd") {
      const { experienceId, ruleId, expectedVersion } = body;
      if (typeof experienceId !== "string" || typeof ruleId !== "string" ||
        typeof expectedVersion !== "number" || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
        return noStoreJson({ error: "invalid_body" }, 400);
      }
      const stored = (await store.listSchedule(result.actor, experienceId)).find(({ rule }) => rule.rule.id === ruleId)?.rule;
      if (!stored) return noStoreJson({ error: "not_found" }, 404);
      if (stored.rule.endsOn === stored.rule.startsOn) return noStoreJson({ error: "invalid_input" }, 400);
      const rule = { ...stored.rule };
      delete rule.endsOn;
      const saved = await store.saveScheduleRule(result.actor, experienceId, rule, expectedVersion, body.commandId);
      return noStoreJson({ id: saved.aggregateId, version: saved.version });
    }
    if (body.action === "setRuleEnd") {
      // 「この日で終わりにする」(#866): an earlier end date on the repeat. The store refuses it, naming the first day, when a booking or a hold lies after it.
      const { experienceId, ruleId, expectedVersion, endsOn } = body;
      if (typeof experienceId !== "string" || typeof ruleId !== "string" || typeof endsOn !== "string" ||
        typeof expectedVersion !== "number" || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
        return noStoreJson({ error: "invalid_body" }, 400);
      }
      assertLocalDate(endsOn, "endsOn");
      const stored = (await store.listSchedule(result.actor, experienceId)).find(({ rule }) => rule.rule.id === ruleId)?.rule;
      if (!stored) return noStoreJson({ error: "not_found" }, 404);
      const saved = await store.shortenScheduleRule(result.actor, experienceId, { ...stored.rule, endsOn }, expectedVersion, body.commandId);
      return noStoreJson({ id: saved.aggregateId, version: saved.version });
    }
    if (body.action === "setSalesState" || body.action === "rescheduleOccurrence") {
      if (typeof body.occurrenceId !== "string" || body.occurrenceId.length > 256) return noStoreJson({ error: "invalid_body" }, 400);
      if (body.expectedVersion !== null && (!Number.isSafeInteger(body.expectedVersion) || (body.expectedVersion as number) < 1)) return noStoreJson({ error: "invalid_body" }, 400);
      if (body.action === "rescheduleOccurrence" && (typeof body.localDate !== "string" || typeof body.localStartTime !== "string")) return noStoreJson({ error: "invalid_body" }, 400);
      const separator = body.occurrenceId.lastIndexOf("@");
      if (separator < 1) return noStoreJson({ error: "invalid_body" }, 400);
      const ruleId = decodeURIComponent(body.occurrenceId.slice(0, separator));
      const productId = await store.resolveScheduleRuleProduct(result.actor, ruleId, true);
      if (body.action === "setSalesState") {
        if (body.desiredState !== "OPEN" && body.desiredState !== "CLOSED") return noStoreJson({ error: "invalid_body" }, 400);
        const saved = await store.setOccurrenceSalesState(
          result.actor,
          productId,
          ruleId,
          { occurrenceId: body.occurrenceId, desiredState: body.desiredState },
          body.expectedVersion as number | null,
          body.commandId,
        );
        return noStoreJson({ occurrenceId: saved.aggregateId, version: saved.version });
      }
      const saved = await store.saveOccurrenceOverride(
        result.actor,
        productId,
        ruleId,
        { kind: "RESCHEDULE", occurrenceId: body.occurrenceId, localDate: body.localDate as string, localStartTime: body.localStartTime as string },
        body.expectedVersion as number | null,
        body.commandId,
        { beforeWrite: () => { if (startedAlready(body.localDate as string, body.localStartTime as string)) throw new PastStartError(); } },
      );
      return noStoreJson({ occurrenceId: saved.aggregateId, version: saved.version });
    }
    return noStoreJson({ error: "invalid_action" }, 400);
  } catch (error) {
    return failure(error);
  }
}
