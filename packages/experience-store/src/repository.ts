import { createHash, randomUUID } from "node:crypto";
import {
  addLocalDays,
  expandOccurrences,
  findOverlappingOpenOccurrenceIds,
  occurrenceIdFor,
  parseOccurrenceOverrides,
  parseScheduleRule,
  type Occurrence,
  type OccurrenceOverride,
  type OccurrenceSalesState,
  type ScheduleRule,
} from "@niho-experience/experience-domain";
import type { Pool, PoolClient } from "pg";
import { isNihoPlatformApprovalSale, salesKindOf } from "./sales-kind.ts";
import {
  BookingUnavailableError,
  StoreAccessDeniedError,
  StoreConflictError,
  StoreNotFoundError,
  StoreValidationError,
} from "./errors.ts";
import {
  bookingFromRow,
  googleCalendarFromRow,
  isoValue,
  overrideFromRow,
  productFromRow,
  salesStateFromRow,
  scheduleRuleFromRow,
  type DbRow,
} from "./rows.ts";
import { withTransaction } from "./transaction.ts";
import { GUEST_NOTICE_TOPICS } from "./booking-cancellations.ts";
import { snapshotGuestMeetingGuide } from "./guest-meeting-guides.ts";
import { enqueueNewBookingNotification } from "./host-notification-outbox.ts";
import { enqueueCalendarRecalculation } from "./inventory-outbox.ts";
import { enqueueManagedBookingConfirmed } from "./managed-booking-mail.ts";
import { calendarMembershipRole, effectiveCalendarRole, listCalendarProductsForActor, requireProductCalendarAccess } from "./product-calendar-authorization.ts";
import { assertStatusFollowsBooking } from "./booking-status.ts";
import {
  evaluateStoredInventory,
  lockGoogleCalendarUsage,
  lockProviderInventory,
  persistBookingInventorySnapshot,
} from "./inventory.ts";
import type {
  BookingMode,
  BookingRecord,
  CalendarAccess,
  CalendarCommandReceipt,
  CalendarProduct,
  ConfirmBookingInput,
  ConfirmBookingResult,
  CreateBookingHoldInput,
  GoogleCalendarConfiguration,
  HostActor,
  InventoryAdminActor,
  InventoryAdminProduct,
  InventoryAdminProvider,
  InventoryAdminSnapshot,
  InventoryResourceInput,
  InventoryResourceRecord,
  MembershipRole,
  ProductInput,
  ProductInventorySetting,
  ProductInventorySettingInput,
  ProductRecord,
  PublicationAdminDraftActor,
  ProviderMembership,
  ProviderScope,
  RecordGoogleBusySyncInput,
  ScheduleView,
} from "./types.ts";
import {
  assertCanonicalInstant,
  assertMoney,
  assertNonEmptyText,
  assertSeats,
  assertStoreIdentifier,
  buildSnapshots,
  normalizeCurrency,
  validateBusySync,
  type GuestPricingInput,
} from "./validation.ts";

export const PRODUCT_COLUMNS = `
  provider_id, id, slug, status, public_title, content, currency, unit_amount,
  cancellation_terms_ref, seller_niho_account_ref, stripe_connect_account_ref,
  seller_display_name, version, created_at, updated_at`;

export const RULE_COLUMNS = `
  provider_id, id, product_id, time_zone, starts_on::text AS starts_on,
  ends_on::text AS ends_on, to_char(local_start_time, 'HH24:MI') AS local_start_time,
  duration_minutes, capacity, booking_cutoff_minutes, busy_buffer_before_minutes,
  busy_buffer_after_minutes, recurrence, version`;

export const OVERRIDE_COLUMNS = `
  occurrence_id, kind, local_date::text AS local_date,
  to_char(local_start_time, 'HH24:MI') AS local_start_time, duration_minutes, version`;

export const SALES_STATE_COLUMNS = `occurrence_id, desired_state, version`;
const COMMAND_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const BOOKING_COLUMNS = `
  public_booking_id::text AS public_booking_id, provider_id, product_id, occurrence_id,
  status, seats, idempotency_key, hold_expires_at, occurrence_snapshot, pricing_snapshot,
  seller_snapshot, stripe_payment_ref, created_at, confirmed_at`;

const GOOGLE_COLUMNS = `
  provider_id, opaque_calendar_id, blocking_enabled, sync_status, last_attempted_at,
  last_succeeded_at, fresh_until, coverage_start, coverage_end, version`;

interface ExperienceStoreOptions {
  readonly defaultHoldSeconds?: number;
}

function oneRow(rows: readonly DbRow[], resource: string): DbRow {
  const row = rows[0];
  if (row === undefined) throw new StoreNotFoundError(resource);
  return row;
}

function validateActor(actor: HostActor, allowOperator = false): void {
  if (actor.calendarScope === "OPERATOR" && !allowOperator) throw new StoreAccessDeniedError();
  assertStoreIdentifier(actor.providerId, "actor.providerId");
  assertStoreIdentifier(actor.actorId, "actor.actorId");
}

function validateScope(scope: ProviderScope): void {
  assertStoreIdentifier(scope.providerId, "scope.providerId");
}

function validateInventoryAdmin(actor: InventoryAdminActor): void {
  assertStoreIdentifier(actor.actorId, "actor.actorId");
}

function validateCommandId(commandId: string): void {
  if (!COMMAND_ID_PATTERN.test(commandId)) throw new StoreValidationError("commandId must be a UUID v4.");
}

function inventoryCommandFingerprint(value: unknown): string {
  return `sha256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
}

function commandReceipt(value: unknown, repeated: boolean): CalendarCommandReceipt {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new StoreConflictError("Calendar command result is invalid.");
  const result = value as Record<string, unknown>;
  if (typeof result.aggregateId !== "string" || !Number.isSafeInteger(result.version) || (result.version as number) < 1) {
    throw new StoreConflictError("Calendar command result is invalid.");
  }
  return { aggregateId: result.aggregateId, version: result.version as number, repeated };
}

async function previousCalendarCommand(
  client: PoolClient,
  providerId: string,
  commandId: string,
  action: string,
  requestFingerprint: string,
): Promise<CalendarCommandReceipt | null> {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 2))", [`${providerId}:${commandId}`]);
  const previous = await client.query<DbRow>(
    "SELECT action, request_fingerprint, result FROM calendar_commands WHERE provider_id=$1 AND command_id=$2::uuid",
    [providerId, commandId],
  );
  const row = previous.rows[0];
  if (row === undefined) return null;
  if (row.action !== action || row.request_fingerprint !== requestFingerprint) {
    throw new StoreConflictError("The calendar command ID was already used with different input.");
  }
  return commandReceipt(row.result, true);
}

async function completeCalendarCommand(
  client: PoolClient,
  providerId: string,
  commandId: string,
  action: string,
  requestFingerprint: string,
  aggregateType: "schedule_rule" | "schedule_occurrence" | "inventory_resource" | "product_inventory",
  receipt: CalendarCommandReceipt,
): Promise<CalendarCommandReceipt> {
  const result = { aggregateId: receipt.aggregateId, version: receipt.version };
  await client.query(
    `INSERT INTO calendar_commands (provider_id, command_id, action, request_fingerprint, result)
     VALUES ($1,$2::uuid,$3,$4,$5::jsonb)`,
    [providerId, commandId, action, requestFingerprint, JSON.stringify(result)],
  );
  await client.query(
    `INSERT INTO calendar_outbox_events
       (provider_id, command_id, aggregate_type, aggregate_id, topic, payload)
     VALUES ($1,$2::uuid,$3,$4,'calendar.changed',$5::jsonb)`,
    [providerId, commandId, aggregateType, receipt.aggregateId, JSON.stringify({ providerId, aggregateType, aggregateId: receipt.aggregateId, action, version: receipt.version })],
  );
  return { ...receipt, repeated: false };
}

/** The provider-membership check of product edits (OWNER/EDITOR); also used by GuestBookingRepository.setSaleTerms. */
export async function requireMembership(
  client: PoolClient,
  actor: HostActor,
  allowedRoles: readonly MembershipRole[],
): Promise<ProviderMembership> {
  validateActor(actor);
  const role = await calendarMembershipRole(client, actor, allowedRoles);
  if (!role) throw new StoreAccessDeniedError();
  return {
    providerId: actor.providerId,
    memberIdentityId: actor.actorId,
    role,
    active: true,
  };
}

export function validateProduct(input: ProductInput): ProductInput & { readonly currency: string } {
  assertStoreIdentifier(input.id, "product.id");
  assertNonEmptyText(input.slug, "product.slug", 160);
  assertNonEmptyText(input.publicTitle, "product.publicTitle", 300);
  assertMoney(input.unitAmount, "product.unitAmount");
  assertNonEmptyText(input.cancellationTermsRef, "product.cancellationTermsRef");
  assertNonEmptyText(input.sellerNihoAccountRef, "product.sellerNihoAccountRef", 256);
  assertNonEmptyText(input.stripeConnectAccountRef, "product.stripeConnectAccountRef", 256);
  assertNonEmptyText(input.sellerDisplayName, "product.sellerDisplayName", 300);
  if (input.status !== "DRAFT" && input.status !== "PUBLISHED" && input.status !== "ARCHIVED") {
    throw new StoreValidationError("product.status is invalid.");
  }
  if (typeof input.content !== "object" || input.content === null || Array.isArray(input.content)) {
    throw new StoreValidationError("product.content must be a JSON object.");
  }
  try {
    JSON.stringify(input.content);
  } catch (error) {
    throw new StoreValidationError("product.content must be JSON serializable.", { cause: error });
  }
  return { ...input, currency: normalizeCurrency(input.currency) };
}

function sourceDateFromOccurrence(ruleId: string, occurrenceId: string): string {
  const marker = occurrenceId.lastIndexOf("@");
  const sourceDate = marker < 0 ? "" : occurrenceId.slice(marker + 1);
  try {
    if (occurrenceIdFor(ruleId, sourceDate) !== occurrenceId) throw new Error("mismatch");
  } catch (error) {
    throw new StoreValidationError("occurrenceId does not belong to the requested schedule rule.", { cause: error });
  }
  return sourceDate;
}

function occurrenceForSource(
  rule: ScheduleRule,
  override: OccurrenceOverride | undefined,
  salesState: OccurrenceSalesState | undefined,
  occurrenceId: string,
): Occurrence {
  const sourceDate = sourceDateFromOccurrence(rule.id, occurrenceId);
  const targetDate = override?.kind === "RESCHEDULE" ? override.localDate : sourceDate;
  const occurrence = expandOccurrences({
    rule,
    overrides: override === undefined ? [] : [override],
    salesStates: salesState === undefined ? [] : [salesState],
    fromDate: targetDate,
    toDate: targetDate,
  }).find((candidate) => candidate.id === occurrenceId);
  if (occurrence === undefined) throw new StoreNotFoundError("schedule occurrence");
  return occurrence;
}

async function productScheduleOccurrences(
  client: PoolClient,
  providerId: string,
  productId: string,
  fromDate: string,
  toDate: string,
  replacements: {
    readonly rule?: ScheduleRule;
    readonly salesState?: { readonly ruleId: string; readonly state: OccurrenceSalesState };
  } = {},
): Promise<Occurrence[]> {
  const ruleResult = await client.query<DbRow>(
    `SELECT ${RULE_COLUMNS} FROM schedule_rules WHERE provider_id=$1 AND product_id=$2 ORDER BY id COLLATE "C"`,
    [providerId, productId],
  );
  const rulesById = new Map(ruleResult.rows.map((row) => {
    const stored = scheduleRuleFromRow(row);
    return [stored.rule.id, stored.rule] as const;
  }));
  if (replacements.rule !== undefined) rulesById.set(replacements.rule.id, replacements.rule);
  const ruleIds = [...rulesById.keys()];
  if (ruleIds.length === 0) return [];

  const overrideResult = await client.query<DbRow>(
    `SELECT rule_id,${OVERRIDE_COLUMNS} FROM schedule_occurrence_overrides WHERE provider_id=$1 AND rule_id=ANY($2::text[])`,
    [providerId, ruleIds],
  );
  const salesStateResult = await client.query<DbRow>(
    `SELECT rule_id,${SALES_STATE_COLUMNS} FROM schedule_occurrence_sales_states WHERE provider_id=$1 AND rule_id=ANY($2::text[])`,
    [providerId, ruleIds],
  );
  const overridesByRule = new Map<string, OccurrenceOverride[]>();
  for (const row of overrideResult.rows) {
    const ruleId = String(row.rule_id);
    overridesByRule.set(ruleId, [...(overridesByRule.get(ruleId) ?? []), overrideFromRow(row).override]);
  }
  const salesStatesByRule = new Map<string, OccurrenceSalesState[]>();
  for (const row of salesStateResult.rows) {
    const ruleId = String(row.rule_id);
    salesStatesByRule.set(ruleId, [...(salesStatesByRule.get(ruleId) ?? []), salesStateFromRow(row).state]);
  }
  const replacement = replacements.salesState;
  if (replacement !== undefined) {
    const states = (salesStatesByRule.get(replacement.ruleId) ?? [])
      .filter((state) => state.occurrenceId !== replacement.state.occurrenceId);
    salesStatesByRule.set(replacement.ruleId, [...states, replacement.state]);
  }

  return [...rulesById].flatMap(([ruleId, rule]) => expandOccurrences({
    rule,
    overrides: overridesByRule.get(ruleId) ?? [],
    salesStates: salesStatesByRule.get(ruleId) ?? [],
    fromDate,
    toDate,
  }));
}

function assertNoOverlappingOpenOccurrences(occurrences: readonly Occurrence[], targetRuleId: string): void {
  const conflicted = findOverlappingOpenOccurrenceIds(occurrences);
  const target = occurrences.filter((item) => item.ruleId === targetRuleId && conflicted.has(item.id))
    .sort((left, right) => left.startUtc.localeCompare(right.startUtc) || left.id.localeCompare(right.id))[0];
  if (target === undefined) return;
  // The first thing in the way, for the host to see: an open occurrence of the same product (never another product's or a booking's details).
  const other = occurrences.filter((item) => item.status === "OPEN" && item.id !== target.id && item.startUtc < target.endUtc && item.endUtc > target.startUtc)
    .sort((left, right) => left.startUtc.localeCompare(right.startUtc) || left.id.localeCompare(right.id))[0];
  throw new StoreConflictError("This schedule overlaps another open occurrence for the same product.", other === undefined ? undefined : {
    reason: "OVERLAP",
    with: { localDate: other.localDate, localStartTime: other.localStartTime, durationMinutes: other.durationMinutes, sameRule: other.ruleId === targetRuleId },
  });
}

/**
 * A caller's check on a calendar write that is new (#866): run inside the transaction once the command is known not to be a resend of one
 * already saved, so a saved command's resend still answers with its receipt after the thing the check looks at (the clock, say) has moved on.
 * It throws to refuse. The store itself holds no opinion about it.
 */
export interface CalendarWriteOptions {
  readonly beforeWrite?: () => void;
}

export class ExperienceStore {
  readonly #pool: Pool;
  readonly #defaultHoldSeconds: number;

  constructor(pool: Pool, options: ExperienceStoreOptions = {}) {
    this.#pool = pool;
    this.#defaultHoldSeconds = options.defaultHoldSeconds ?? 900;
    if (!Number.isInteger(this.#defaultHoldSeconds) || this.#defaultHoldSeconds < 60 || this.#defaultHoldSeconds > 3_600) {
      throw new StoreValidationError("defaultHoldSeconds must be between 60 and 3600.");
    }
  }

  async verifyActiveMembership(actor: HostActor): Promise<ProviderMembership | null> {
    validateActor(actor);
    const result = await this.#pool.query<DbRow>(
      `SELECT provider_id, member_identity_id, role, active
         FROM provider_memberships
        WHERE provider_id = $1 AND member_identity_id = $2 AND active = true`,
      [actor.providerId, actor.actorId],
    );
    const row = result.rows[0];
    return row === undefined
      ? null
      : {
          providerId: String(row.provider_id),
          memberIdentityId: String(row.member_identity_id),
          role: effectiveCalendarRole(actor, String(row.role) as MembershipRole)!,
          active: true,
        };
  }

  async verifyProductCalendarAccess(actor: HostActor, productId: string, write = false): Promise<CalendarAccess> {
    return requireProductCalendarAccess(this.#pool, actor, productId, write ? ["OWNER", "COHOST", "EDITOR"] : ["OWNER", "COHOST", "EDITOR", "VIEWER"]);
  }

  async listCalendarProducts(actor: HostActor): Promise<readonly CalendarProduct[]> {
    validateActor(actor, true);
    return listCalendarProductsForActor(this.#pool, actor);
  }

  async resolveScheduleRuleProduct(actor: HostActor, ruleId: string, write = false): Promise<string> {
    validateActor(actor, true);
    assertStoreIdentifier(ruleId, "ruleId");
    const result = await this.#pool.query<DbRow>(
      "SELECT product_id FROM schedule_rules WHERE provider_id=$1 AND id=$2",
      [actor.providerId, ruleId],
    );
    const row = result.rows[0];
    if (!row) throw new StoreNotFoundError("schedule rule");
    const productId = String(row.product_id);
    await requireProductCalendarAccess(this.#pool, actor, productId, write ? ["OWNER", "COHOST", "EDITOR"] : ["OWNER", "COHOST", "EDITOR", "VIEWER"]);
    return productId;
  }

  async createProduct(actor: HostActor, rawInput: ProductInput): Promise<ProductRecord> {
    const input = validateProduct(rawInput);
    return withTransaction(this.#pool, async (client) => {
      await requireMembership(client, actor, ["OWNER", "EDITOR"]);
      const result = await client.query<DbRow>(
        `INSERT INTO experience_products (
           provider_id, id, slug, status, public_title, content, currency, unit_amount,
           cancellation_terms_ref, seller_niho_account_ref, stripe_connect_account_ref, seller_display_name
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12)
         ON CONFLICT DO NOTHING
         RETURNING ${PRODUCT_COLUMNS}`,
        [
          actor.providerId,
          input.id,
          input.slug,
          input.status,
          input.publicTitle,
          JSON.stringify(input.content),
          input.currency,
          input.unitAmount,
          input.cancellationTermsRef,
          input.sellerNihoAccountRef,
          input.stripeConnectAccountRef,
          input.sellerDisplayName,
        ],
      );
      const row = result.rows[0];
      if (row === undefined) throw new StoreConflictError("The product ID or slug is already in use in this provider.");
      return productFromRow(row);
    });
  }

  async getProduct(actor: HostActor, productId: string): Promise<ProductRecord> {
    validateActor(actor);
    assertStoreIdentifier(productId, "productId");
    const result = await this.#pool.query<DbRow>(
      `SELECT ${PRODUCT_COLUMNS}
         FROM experience_products p
        WHERE p.provider_id = $1 AND p.id = $3
          AND EXISTS (
            SELECT 1 FROM provider_memberships m
             WHERE m.provider_id=p.provider_id AND m.member_identity_id=$2 AND m.active=true
          )`,
      [actor.providerId, actor.actorId, productId],
    );
    return productFromRow(oneRow(result.rows, "product"));
  }

  async getPublishedProduct(scope: ProviderScope, productId: string): Promise<ProductRecord> {
    validateScope(scope);
    assertStoreIdentifier(productId, "productId");
    const result = await this.#pool.query<DbRow>(
      `SELECT ${PRODUCT_COLUMNS} FROM experience_products
        WHERE provider_id=$1 AND id=$2 AND status='PUBLISHED'`,
      [scope.providerId, productId],
    );
    return productFromRow(oneRow(result.rows, "published product"));
  }

  async updateProduct(actor: HostActor, rawInput: ProductInput, expectedVersion: number): Promise<ProductRecord> {
    const input = validateProduct(rawInput);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
      throw new StoreValidationError("expectedVersion must be a positive integer.");
    }
    return withTransaction(this.#pool, async (client) => {
      await requireMembership(client, actor, ["OWNER", "EDITOR"]);
      const result = await client.query<DbRow>(
        `UPDATE experience_products
            SET slug = $3, status = $4, public_title = $5, content = $6::jsonb,
                currency = $7, unit_amount = $8, cancellation_terms_ref = $9,
                seller_niho_account_ref = $10, stripe_connect_account_ref = $11,
                seller_display_name = $12, version = version + 1, updated_at = clock_timestamp()
          WHERE provider_id = $1 AND id = $2 AND version = $13
          RETURNING ${PRODUCT_COLUMNS}`,
        [
          actor.providerId,
          input.id,
          input.slug,
          input.status,
          input.publicTitle,
          JSON.stringify(input.content),
          input.currency,
          input.unitAmount,
          input.cancellationTermsRef,
          input.sellerNihoAccountRef,
          input.stripeConnectAccountRef,
          input.sellerDisplayName,
          expectedVersion,
        ],
      );
      const row = result.rows[0];
      if (row === undefined) throw new StoreConflictError("Product version mismatch or product not found in this provider.");
      await assertStatusFollowsBooking(client, actor.providerId, input.id, input.status);
      return productFromRow(row);
    });
  }

  async saveInventoryResource(
    actor: HostActor,
    input: InventoryResourceInput,
    expectedVersion: number | null,
    commandId: string,
  ): Promise<CalendarCommandReceipt> {
    validateActor(actor);
    assertStoreIdentifier(input.id, "resource.id");
    assertNonEmptyText(input.displayName, "resource.displayName", 200);
    if (!(input.kind === "VENUE" || input.kind === "INSTRUCTOR" || input.kind === "EQUIPMENT")) {
      throw new StoreValidationError("resource.kind is invalid.");
    }
    if (expectedVersion !== null && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
      throw new StoreValidationError("expectedVersion must be null or a positive integer.");
    }
    validateCommandId(commandId);
    const requestFingerprint = inventoryCommandFingerprint({ input, expectedVersion });
    return this.#saveInventoryResource(actor.providerId, input, expectedVersion, commandId, requestFingerprint,
      (client) => requireMembership(client, actor, ["OWNER", "COHOST", "EDITOR"]));
  }

  async listInventoryResources(actor: HostActor): Promise<readonly InventoryResourceRecord[]> {
    validateActor(actor);
    const result = await this.#pool.query<DbRow>(
      `SELECT r.provider_id,r.id,r.kind,r.display_name,r.active,r.version,r.created_at,r.updated_at
         FROM inventory_resources r
        WHERE r.provider_id=$1 AND EXISTS (
          SELECT 1 FROM provider_memberships m
           WHERE m.provider_id=r.provider_id AND m.member_identity_id=$2 AND m.active=true)
        ORDER BY r.id COLLATE "C"`,
      [actor.providerId, actor.actorId],
    );
    return result.rows.map((row) => ({
      providerId: String(row.provider_id), id: String(row.id), kind: String(row.kind) as InventoryResourceRecord["kind"],
      displayName: String(row.display_name), active: row.active === true, version: Number(row.version),
      createdAtUtc: isoValue(row, "created_at"), updatedAtUtc: isoValue(row, "updated_at"),
    }));
  }

  async listInventoryAdminProviders(actor: InventoryAdminActor): Promise<readonly InventoryAdminProvider[]> {
    validateInventoryAdmin(actor);
    const result = await this.#pool.query<DbRow>(
      `SELECT providers.id,providers.display_name FROM (
         SELECT p.id,COALESCE(MIN(NULLIF(BTRIM(e.seller_display_name),'')),p.id) AS display_name
           FROM experience_providers p
           LEFT JOIN experience_products e ON e.provider_id=p.id AND e.status<>'ARCHIVED'
          GROUP BY p.id
        ) providers ORDER BY providers.display_name COLLATE "C",providers.id COLLATE "C" LIMIT 500`,
    );
    return result.rows.map((row) => ({ id: String(row.id), displayName: String(row.display_name) }));
  }

  async getInventoryAdminSnapshot(actor: InventoryAdminActor, providerId: string): Promise<InventoryAdminSnapshot> {
    validateInventoryAdmin(actor);
    assertStoreIdentifier(providerId, "providerId");
    return withTransaction(this.#pool, async (client) => {
    await lockProviderInventory(client, providerId);
    const provider = await client.query("SELECT 1 FROM experience_providers WHERE id=$1", [providerId]);
    if (!provider.rows[0]) throw new StoreNotFoundError("provider");
    const [productsResult, resources, settingsResult, assignmentsResult] = await Promise.all([
      client.query<DbRow>(
        `SELECT id,public_title,COALESCE(seller_display_name,'') AS seller_display_name,status FROM experience_products
          WHERE provider_id=$1 AND status<>'ARCHIVED'
          ORDER BY public_title COLLATE "C",id COLLATE "C" LIMIT 500`, [providerId],
      ),
      this.#listInventoryResources(providerId, client),
      client.query<DbRow>(
        `SELECT product_id,booking_mode,version FROM product_inventory_settings
          WHERE provider_id=$1 ORDER BY product_id COLLATE "C"`, [providerId],
      ),
      client.query<DbRow>(
        `SELECT product_id,resource_id,prepare_minutes,cleanup_minutes FROM product_inventory_resources
          WHERE provider_id=$1 ORDER BY product_id COLLATE "C",resource_id COLLATE "C"`, [providerId],
      ),
    ]);
    const assignments = new Map<string, ProductInventorySetting["resources"] extends readonly (infer T)[] ? T[] : never>();
    for (const row of assignmentsResult.rows) {
      const productId = String(row.product_id);
      const current = assignments.get(productId) ?? [];
      current.push({ resourceId: String(row.resource_id), prepareMinutes: Number(row.prepare_minutes), cleanupMinutes: Number(row.cleanup_minutes) });
      assignments.set(productId, current);
    }
    const settings = new Map(settingsResult.rows.map((row) => {
      const productId = String(row.product_id);
      return [productId, {
        providerId, productId, bookingMode: String(row.booking_mode) as BookingMode,
        version: Number(row.version), resources: assignments.get(productId) ?? [],
      } satisfies ProductInventorySetting] as const;
    }));
    const products: InventoryAdminProduct[] = productsResult.rows.map((row) => {
      const id = String(row.id);
      const inventory = settings.get(id);
      return {
        id, publicTitle: String(row.public_title), sellerDisplayName: String(row.seller_display_name),
        status: String(row.status) as InventoryAdminProduct["status"], ...(inventory ? { inventory } : {}),
      };
    });
    return { providerId, products, resources };
    });
  }

  async saveInventoryResourceAsAdmin(
    actor: InventoryAdminActor,
    providerId: string,
    input: InventoryResourceInput,
    expectedVersion: number | null,
    commandId: string,
  ): Promise<CalendarCommandReceipt> {
    validateInventoryAdmin(actor);
    assertStoreIdentifier(providerId, "providerId");
    assertStoreIdentifier(input.id, "resource.id");
    assertNonEmptyText(input.displayName, "resource.displayName", 200);
    if (!(input.kind === "VENUE" || input.kind === "INSTRUCTOR" || input.kind === "EQUIPMENT")) throw new StoreValidationError("resource.kind is invalid.");
    if (expectedVersion !== null && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) throw new StoreValidationError("expectedVersion must be null or a positive integer.");
    validateCommandId(commandId);
    const requestFingerprint = inventoryCommandFingerprint({ input, expectedVersion });
    return this.#saveInventoryResource(providerId, input, expectedVersion, commandId, requestFingerprint,
      (client) => this.#requireAdminProvider(client, providerId));
  }

  async saveProductInventorySetting(
    actor: HostActor,
    productId: string,
    input: ProductInventorySettingInput,
    expectedVersion: number | null,
    commandId: string,
  ): Promise<CalendarCommandReceipt> {
    validateActor(actor);
    assertStoreIdentifier(productId, "productId");
    if (input.bookingMode !== "SEAT" && input.bookingMode !== "PRIVATE_GROUP") throw new StoreValidationError("bookingMode is invalid.");
    if (expectedVersion !== null && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
      throw new StoreValidationError("expectedVersion must be null or a positive integer.");
    }
    validateCommandId(commandId);
    if (input.resources.length > 200) throw new StoreValidationError("A product may use at most 200 inventory resources.");
    const seen = new Set<string>();
    for (const assignment of input.resources) {
      assertStoreIdentifier(assignment.resourceId, "resourceId");
      if (seen.has(assignment.resourceId)) throw new StoreValidationError("A resource may be assigned only once per product.");
      seen.add(assignment.resourceId);
      if (!Number.isInteger(assignment.prepareMinutes) || assignment.prepareMinutes < 0 || assignment.prepareMinutes > 1_440
        || !Number.isInteger(assignment.cleanupMinutes) || assignment.cleanupMinutes < 0 || assignment.cleanupMinutes > 1_440) {
        throw new StoreValidationError("Resource preparation and cleanup must be from 0 to 1440 minutes.");
      }
    }
    const normalized = {
      bookingMode: input.bookingMode,
      resources: [...input.resources].sort((a, b) => a.resourceId < b.resourceId ? -1 : a.resourceId > b.resourceId ? 1 : 0),
    };
    const requestFingerprint = inventoryCommandFingerprint({ productId, input: normalized, expectedVersion });
    return this.#saveProductInventorySetting(actor.providerId, productId, normalized, expectedVersion, commandId, requestFingerprint,
      (client) => requireMembership(client, actor, ["OWNER", "COHOST", "EDITOR"]));
  }

  async saveProductInventorySettingAsAdmin(
    actor: InventoryAdminActor,
    providerId: string,
    productId: string,
    input: ProductInventorySettingInput,
    expectedVersion: number | null,
    commandId: string,
  ): Promise<CalendarCommandReceipt> {
    validateInventoryAdmin(actor);
    assertStoreIdentifier(providerId, "providerId");
    assertStoreIdentifier(productId, "productId");
    if (input.bookingMode !== "SEAT" && input.bookingMode !== "PRIVATE_GROUP") throw new StoreValidationError("bookingMode is invalid.");
    if (expectedVersion !== null && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) throw new StoreValidationError("expectedVersion must be null or a positive integer.");
    validateCommandId(commandId);
    if (input.resources.length > 200) throw new StoreValidationError("A product may use at most 200 inventory resources.");
    const seen = new Set<string>();
    for (const assignment of input.resources) {
      assertStoreIdentifier(assignment.resourceId, "resourceId");
      if (seen.has(assignment.resourceId)) throw new StoreValidationError("A resource may be assigned only once per product.");
      seen.add(assignment.resourceId);
      if (!Number.isInteger(assignment.prepareMinutes) || assignment.prepareMinutes < 0 || assignment.prepareMinutes > 1_440
        || !Number.isInteger(assignment.cleanupMinutes) || assignment.cleanupMinutes < 0 || assignment.cleanupMinutes > 1_440) {
        throw new StoreValidationError("Resource preparation and cleanup must be from 0 to 1440 minutes.");
      }
    }
    const normalized = { bookingMode: input.bookingMode, resources: [...input.resources].sort((a, b) => a.resourceId < b.resourceId ? -1 : a.resourceId > b.resourceId ? 1 : 0) };
    const requestFingerprint = inventoryCommandFingerprint({ productId, input: normalized, expectedVersion });
    return this.#saveProductInventorySetting(providerId, productId, normalized, expectedVersion, commandId, requestFingerprint,
      (client) => this.#requireAdminProvider(client, providerId));
  }

  async getProductInventorySetting(actor: HostActor, productId: string): Promise<ProductInventorySetting> {
    validateActor(actor);
    assertStoreIdentifier(productId, "productId");
    const membership = await this.verifyActiveMembership(actor);
    if (!membership) throw new StoreAccessDeniedError();
    return this.#productInventorySetting(this.#pool, actor.providerId, productId);
  }

  async saveScheduleRule(
    actor: HostActor,
    productId: string,
    rawRule: ScheduleRule,
    expectedVersion: number | null,
    commandId: string,
    options: CalendarWriteOptions = {},
  ): Promise<CalendarCommandReceipt> {
    validateActor(actor, true);
    assertStoreIdentifier(productId, "productId");
    const rule = parseScheduleRule(rawRule);
    validateCommandId(commandId);
    if (expectedVersion !== null && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
      throw new StoreValidationError("expectedVersion must be null or a positive integer.");
    }
    const requestFingerprint = JSON.stringify({ productId, rule, expectedVersion });
    return this.#saveScheduleRule(actor.providerId, productId, rule, expectedVersion, commandId, requestFingerprint,
      (client) => requireProductCalendarAccess(client, actor, productId, ["OWNER", "COHOST", "EDITOR"]), undefined, options.beforeWrite);
  }

  /**
   * 「この日で終わりにする」(#866): sets an earlier end date on a repeat. A booking or a hold on a day after it refuses (the first such day is named);
   * bookings on or before it do not, since those occurrences stay. `rule` is the stored rule with only `endsOn` changed.
   */
  async shortenScheduleRule(
    actor: HostActor,
    productId: string,
    rawRule: ScheduleRule,
    expectedVersion: number,
    commandId: string,
    options: CalendarWriteOptions = {},
  ): Promise<CalendarCommandReceipt> {
    validateActor(actor, true);
    assertStoreIdentifier(productId, "productId");
    const rule = parseScheduleRule(rawRule);
    if (rule.endsOn === undefined) throw new StoreValidationError("An end date is required.");
    validateCommandId(commandId);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
      throw new StoreValidationError("expectedVersion must be a positive integer.");
    }
    const requestFingerprint = JSON.stringify({ productId, rule, expectedVersion, shorten: true });
    return this.#saveScheduleRule(actor.providerId, productId, rule, expectedVersion, commandId, requestFingerprint,
      (client) => requireProductCalendarAccess(client, actor, productId, ["OWNER", "COHOST", "EDITOR"]), undefined, options.beforeWrite, true);
  }

  /** Admin-only draft calendar write; it cannot address a published or formerly-published product. */
  async saveDraftScheduleRuleAsAdmin(
    actor: PublicationAdminDraftActor,
    providerId: string,
    productId: string,
    rawRule: ScheduleRule,
    expectedVersion: number | null,
    commandId: string,
  ): Promise<CalendarCommandReceipt> {
    validateInventoryAdmin(actor);
    assertStoreIdentifier(providerId, "providerId");
    assertStoreIdentifier(productId, "productId");
    const rule = parseScheduleRule(rawRule);
    validateCommandId(commandId);
    if (expectedVersion !== null && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
      throw new StoreValidationError("expectedVersion must be null or a positive integer.");
    }
    const requestFingerprint = JSON.stringify({ productId, rule, expectedVersion });
    return this.#saveScheduleRule(providerId, productId, rule, expectedVersion, commandId, requestFingerprint, async (client) => {
      const product = await client.query(
        `SELECT 1 FROM experience_products product
         WHERE product.provider_id=$1 AND product.id=$2 AND product.status='DRAFT'
           AND (EXISTS (SELECT 1 FROM experience_host_seller_profiles seller WHERE seller.provider_id=product.provider_id)
             OR EXISTS (
               SELECT 1 FROM experience_product_sales_plan_states state
               JOIN experience_product_sales_plan_versions plan
                 ON plan.provider_id=state.provider_id AND plan.product_id=state.product_id AND plan.revision=state.current_revision
               JOIN experience_provider_public_profiles profile ON profile.provider_id=state.provider_id
               WHERE state.provider_id=product.provider_id AND state.product_id=product.id AND plan.plan='MANAGED_20'
             ))
           AND NOT EXISTS (
             SELECT 1 FROM experience_product_publications publication
              WHERE publication.provider_id=product.provider_id AND publication.product_id=product.id
           ) FOR SHARE OF product`,
        [providerId, productId],
      );
      if (!product.rows[0]) throw new StoreAccessDeniedError();
    }, async (client) => {
      await client.query(
        `INSERT INTO admin_product_draft_audit_events
           (actor_id,provider_id,product_id,action,metadata)
         VALUES ($1,$2,$3,'SCHEDULE_SAVED',$4::jsonb)`,
        [actor.actorId, providerId, productId, JSON.stringify({ ruleId: rule.id })],
      );
    });
  }

  async listDraftScheduleAsAdmin(
    actor: PublicationAdminDraftActor,
    providerId: string,
    productId: string,
  ): Promise<readonly ScheduleView[]> {
    validateInventoryAdmin(actor);
    assertStoreIdentifier(providerId, "providerId");
    assertStoreIdentifier(productId, "productId");
    const product = await this.#pool.query(
      `SELECT 1 FROM experience_products product
       WHERE product.provider_id=$1 AND product.id=$2 AND product.status='DRAFT'
         AND (EXISTS (SELECT 1 FROM experience_host_seller_profiles seller WHERE seller.provider_id=product.provider_id)
           OR EXISTS (
             SELECT 1 FROM experience_product_sales_plan_states state
             JOIN experience_product_sales_plan_versions plan
               ON plan.provider_id=state.provider_id AND plan.product_id=state.product_id AND plan.revision=state.current_revision
             JOIN experience_provider_public_profiles profile ON profile.provider_id=state.provider_id
             WHERE state.provider_id=product.provider_id AND state.product_id=product.id AND plan.plan='MANAGED_20'
           ))
         AND NOT EXISTS (
           SELECT 1 FROM experience_product_publications publication
            WHERE publication.provider_id=product.provider_id AND publication.product_id=product.id
         )`,
      [providerId, productId],
    );
    if (!product.rows[0]) throw new StoreAccessDeniedError();
    return this.#listSchedule(providerId, productId);
  }

  async #saveScheduleRule(
    providerId: string,
    productId: string,
    rule: ScheduleRule,
    expectedVersion: number | null,
    commandId: string,
    requestFingerprint: string,
    authorize: (client: PoolClient) => Promise<unknown>,
    afterWrite?: (client: PoolClient) => Promise<void>,
    beforeWrite?: () => void,
    /** Only the end date moves earlier (「この日で終わりにする」): the occurrences up to it stay as they are, so only what lies after it is looked at. */
    shorten = false,
  ): Promise<CalendarCommandReceipt> {
    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, providerId);
      await authorize(client);
      const previous = await previousCalendarCommand(client, providerId, commandId, "schedule_rule.save", requestFingerprint);
      if (previous) return previous;
      beforeWrite?.();
      const product = await client.query<DbRow>(
        "SELECT id FROM experience_products WHERE provider_id = $1 AND id = $2 FOR SHARE",
        [providerId, productId],
      );
      if (product.rows[0] === undefined) throw new StoreNotFoundError("product");

      const existing = await client.query<DbRow>(
        `SELECT ${RULE_COLUMNS} FROM schedule_rules WHERE provider_id = $1 AND id = $2 FOR UPDATE`,
        [providerId, rule.id],
      );
      const existingRow = existing.rows[0];
      if (existingRow === undefined && expectedVersion !== null) {
        throw new StoreConflictError("Schedule rule does not exist at the expected version.", { reason: "VERSION" });
      }
      if (existingRow !== undefined && Number(existingRow.version) !== expectedVersion) {
        throw new StoreConflictError("Schedule rule version mismatch.", { reason: "VERSION" });
      }
      if (existingRow !== undefined && existingRow.product_id !== productId) {
        throw new StoreConflictError("A schedule rule cannot be moved between products.");
      }
      if (shorten) {
        // Safe to look only after the new end because nothing else may change: the stored rule is the same but for an earlier end date.
        if (existingRow === undefined) throw new StoreNotFoundError("schedule rule");
        const stored = scheduleRuleFromRow(existingRow).rule;
        if (rule.endsOn === undefined || rule.endsOn < stored.startsOn || (stored.endsOn !== undefined && rule.endsOn >= stored.endsOn)
          || JSON.stringify({ ...stored, endsOn: undefined }) !== JSON.stringify({ ...rule, endsOn: undefined })) {
          throw new StoreValidationError("Only an earlier end date may be set on an existing schedule rule this way.");
        }
        await this.#assertNoReservationsAfter(client, providerId, rule.id, rule.endsOn);
      } else if (existingRow !== undefined) await this.#assertScheduleHasNoFutureReservations(client, providerId, rule.id);

      const todayResult = await client.query<DbRow>(
        "SELECT (clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date::text AS today",
      );
      const today = String(todayResult.rows[0]?.today ?? "");
      if (!today) throw new Error("The current Tokyo date could not be read.");
      const occurrences = [
        ...await productScheduleOccurrences(client, providerId, productId, today, addLocalDays(today, 89), { rule }),
        ...await productScheduleOccurrences(client, providerId, productId, addLocalDays(today, -1), addLocalDays(today, -1), { rule }),
      ];
      assertNoOverlappingOpenOccurrences(occurrences, rule.id);

      const values = [
        providerId,
        rule.id,
        productId,
        rule.timeZone,
        rule.startsOn,
        rule.endsOn ?? null,
        rule.localStartTime,
        rule.durationMinutes,
        rule.capacity,
        rule.bookingCutoffMinutes,
        rule.busyBufferBeforeMinutes,
        rule.busyBufferAfterMinutes,
        JSON.stringify(rule.recurrence),
      ];
      const result = existingRow === undefined
        ? await client.query<DbRow>(
            `INSERT INTO schedule_rules (
               provider_id, id, product_id, time_zone, starts_on, ends_on, local_start_time,
               duration_minutes, capacity, booking_cutoff_minutes, busy_buffer_before_minutes,
               busy_buffer_after_minutes, recurrence
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
             RETURNING ${RULE_COLUMNS}`,
            values,
          )
        : await client.query<DbRow>(
            `UPDATE schedule_rules
                SET product_id=$3, time_zone=$4, starts_on=$5, ends_on=$6, local_start_time=$7,
                    duration_minutes=$8, capacity=$9, booking_cutoff_minutes=$10,
                    busy_buffer_before_minutes=$11, busy_buffer_after_minutes=$12,
                    recurrence=$13::jsonb, version=version+1, updated_at=clock_timestamp()
              WHERE provider_id=$1 AND id=$2
              RETURNING ${RULE_COLUMNS}`,
            values,
          );
      const saved = scheduleRuleFromRow(oneRow(result.rows, "schedule rule"));
      const receipt = await completeCalendarCommand(client, providerId, commandId, "schedule_rule.save", requestFingerprint, "schedule_rule", {
        aggregateId: saved.rule.id,
        version: saved.version,
        repeated: false,
      });
      await afterWrite?.(client);
      return receipt;
    });
  }

  async listSchedule(actor: HostActor, productId: string): Promise<readonly ScheduleView[]> {
    validateActor(actor, true);
    assertStoreIdentifier(productId, "productId");
    await requireProductCalendarAccess(this.#pool, actor, productId, ["OWNER", "COHOST", "EDITOR", "VIEWER"]);
    return this.#listSchedule(actor.providerId, productId);
  }

  async #listSchedule(providerId: string, productId: string): Promise<readonly ScheduleView[]> {
    const rules = await this.#pool.query<DbRow>(
      `SELECT ${RULE_COLUMNS}
         FROM schedule_rules r
        WHERE r.provider_id=$1 AND r.product_id=$2
        ORDER BY r.created_at DESC, r.id`,
      [providerId, productId],
    );
    const views: ScheduleView[] = [];
    for (const row of rules.rows) {
      const storedRule = scheduleRuleFromRow(row);
      const overrides = await this.#pool.query<DbRow>(
        `SELECT ${OVERRIDE_COLUMNS}
           FROM schedule_occurrence_overrides o
          WHERE o.provider_id=$1 AND o.rule_id=$2
          ORDER BY o.occurrence_id`,
        [providerId, storedRule.rule.id],
      );
      const salesStates = await this.#pool.query<DbRow>(
        `SELECT ${SALES_STATE_COLUMNS}
           FROM schedule_occurrence_sales_states s
          WHERE s.provider_id=$1 AND s.rule_id=$2
          ORDER BY s.occurrence_id`,
        [providerId, storedRule.rule.id],
      );
      views.push({ rule: storedRule, overrides: overrides.rows.map(overrideFromRow), salesStates: salesStates.rows.map(salesStateFromRow) });
    }
    return views;
  }

  async saveOccurrenceOverride(
    actor: HostActor,
    productId: string,
    ruleId: string,
    rawOverride: OccurrenceOverride,
    expectedVersion: number | null,
    commandId: string,
    options: CalendarWriteOptions = {},
  ): Promise<CalendarCommandReceipt> {
    validateActor(actor, true);
    assertStoreIdentifier(productId, "productId");
    const override = parseOccurrenceOverrides([rawOverride])[0];
    if (override === undefined) throw new StoreValidationError("override is required.");
    if (override.kind !== "RESCHEDULE") throw new StoreValidationError("Only a reschedule may be stored as an occurrence override.");
    validateCommandId(commandId);
    sourceDateFromOccurrence(ruleId, override.occurrenceId);
    if (expectedVersion !== null && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
      throw new StoreValidationError("expectedVersion must be null or a positive integer.");
    }
    const requestFingerprint = JSON.stringify({ productId, ruleId, override, expectedVersion });
    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, actor.providerId);
      await requireProductCalendarAccess(client, actor, productId, ["OWNER", "COHOST", "EDITOR"]);
      const previous = await previousCalendarCommand(client, actor.providerId, commandId, "occurrence.reschedule", requestFingerprint);
      if (previous) return previous;
      options.beforeWrite?.();
      const ruleResult = await client.query<DbRow>(
        `SELECT ${RULE_COLUMNS} FROM schedule_rules WHERE provider_id=$1 AND product_id=$2 AND id=$3 FOR UPDATE`,
        [actor.providerId, productId, ruleId],
      );
      const storedRule = scheduleRuleFromRow(oneRow(ruleResult.rows, "schedule rule"));
      occurrenceForSource(storedRule.rule, undefined, undefined, override.occurrenceId);
      await this.#assertOccurrenceHasNoReservations(client, actor.providerId, override.occurrenceId);
      const current = await client.query<DbRow>(
        `SELECT version FROM schedule_occurrence_overrides
          WHERE provider_id=$1 AND rule_id=$2 AND occurrence_id=$3 FOR UPDATE`,
        [actor.providerId, ruleId, override.occurrenceId],
      );
      const currentRow = current.rows[0];
      if (currentRow === undefined && expectedVersion !== null) throw new StoreConflictError("Occurrence override was not found.", { reason: "VERSION" });
      if (currentRow !== undefined && Number(currentRow.version) !== expectedVersion) {
        throw new StoreConflictError("Occurrence override version mismatch.", { reason: "VERSION" });
      }
      const localDate = override.localDate;
      const localStartTime = override.localStartTime;
      const durationMinutes = override.durationMinutes ?? null;
      const values = [actor.providerId, ruleId, override.occurrenceId, override.kind, localDate, localStartTime, durationMinutes];
      const result = currentRow === undefined
        ? await client.query<DbRow>(
            `INSERT INTO schedule_occurrence_overrides
               (provider_id, rule_id, occurrence_id, kind, local_date, local_start_time, duration_minutes)
             VALUES ($1,$2,$3,$4,$5,$6,$7)
             RETURNING ${OVERRIDE_COLUMNS}`,
            values,
          )
        : await client.query<DbRow>(
            `UPDATE schedule_occurrence_overrides
                SET kind=$4, local_date=$5, local_start_time=$6, duration_minutes=$7,
                    version=version+1, updated_at=clock_timestamp()
              WHERE provider_id=$1 AND rule_id=$2 AND occurrence_id=$3
              RETURNING ${OVERRIDE_COLUMNS}`,
            values,
          );
      const saved = overrideFromRow(oneRow(result.rows, "occurrence override"));
      return completeCalendarCommand(client, actor.providerId, commandId, "occurrence.reschedule", requestFingerprint, "schedule_occurrence", {
        aggregateId: saved.override.occurrenceId,
        version: saved.version,
        repeated: false,
      });
    });
  }

  async setOccurrenceSalesState(
    actor: HostActor,
    productId: string,
    ruleId: string,
    rawState: OccurrenceSalesState,
    expectedVersion: number | null,
    commandId: string,
  ): Promise<CalendarCommandReceipt> {
    validateActor(actor, true);
    assertStoreIdentifier(productId, "productId");
    sourceDateFromOccurrence(ruleId, rawState.occurrenceId);
    if (rawState.desiredState !== "OPEN" && rawState.desiredState !== "CLOSED") throw new StoreValidationError("desiredState is invalid.");
    if (expectedVersion !== null && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) throw new StoreValidationError("expectedVersion must be null or a positive integer.");
    validateCommandId(commandId);
    const requestFingerprint = JSON.stringify({ productId, ruleId, state: rawState, expectedVersion });
    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, actor.providerId);
      await requireProductCalendarAccess(client, actor, productId, ["OWNER", "COHOST", "EDITOR"]);
      const previous = await previousCalendarCommand(client, actor.providerId, commandId, "occurrence.sales_state", requestFingerprint);
      if (previous) return previous;
      const rule = await client.query<DbRow>(
        `SELECT ${RULE_COLUMNS} FROM schedule_rules WHERE provider_id=$1 AND product_id=$2 AND id=$3 FOR UPDATE`,
        [actor.providerId, productId, ruleId],
      );
      const storedRule = scheduleRuleFromRow(oneRow(rule.rows, "schedule rule"));
      const timing = await client.query<DbRow>(
        `SELECT ${OVERRIDE_COLUMNS} FROM schedule_occurrence_overrides
          WHERE provider_id=$1 AND rule_id=$2 AND occurrence_id=$3`,
        [actor.providerId, ruleId, rawState.occurrenceId],
      );
      const storedOverride = timing.rows[0] === undefined ? undefined : overrideFromRow(timing.rows[0]).override;
      const occurrence = occurrenceForSource(storedRule.rule, storedOverride, rawState, rawState.occurrenceId);
      const current = await client.query<DbRow>(
        `SELECT ${SALES_STATE_COLUMNS} FROM schedule_occurrence_sales_states
          WHERE provider_id=$1 AND rule_id=$2 AND occurrence_id=$3 FOR UPDATE`,
        [actor.providerId, ruleId, rawState.occurrenceId],
      );
      const currentRow = current.rows[0];
      if (currentRow === undefined && expectedVersion !== null) throw new StoreConflictError("Occurrence sales state was not found.", { reason: "VERSION" });
      if (currentRow !== undefined && Number(currentRow.version) !== expectedVersion) throw new StoreConflictError("Occurrence sales state version mismatch.", { reason: "VERSION" });
      if (rawState.desiredState === "OPEN") {
        const conflicting = await productScheduleOccurrences(
          client,
          actor.providerId,
          productId,
          addLocalDays(occurrence.localDate, -1),
          occurrence.localDate,
          { salesState: { ruleId, state: rawState } },
        );
        assertNoOverlappingOpenOccurrences(conflicting, ruleId);
      }
      const savedResult = currentRow === undefined
        ? await client.query<DbRow>(
            `INSERT INTO schedule_occurrence_sales_states (provider_id, rule_id, occurrence_id, desired_state)
             VALUES ($1,$2,$3,$4) RETURNING ${SALES_STATE_COLUMNS}`,
            [actor.providerId, ruleId, rawState.occurrenceId, rawState.desiredState],
          )
        : await client.query<DbRow>(
            `UPDATE schedule_occurrence_sales_states
                SET desired_state=$4, version=version+1, updated_at=clock_timestamp()
              WHERE provider_id=$1 AND rule_id=$2 AND occurrence_id=$3
              RETURNING ${SALES_STATE_COLUMNS}`,
            [actor.providerId, ruleId, rawState.occurrenceId, rawState.desiredState],
          );
      const saved = salesStateFromRow(oneRow(savedResult.rows, "occurrence sales state"));
      return completeCalendarCommand(client, actor.providerId, commandId, "occurrence.sales_state", requestFingerprint, "schedule_occurrence", {
        aggregateId: saved.state.occurrenceId,
        version: saved.version,
        repeated: false,
      });
    });
  }

  async configureGoogleCalendar(
    actor: HostActor,
    input: { readonly opaqueCalendarId: string; readonly blockingEnabled: boolean },
    expectedVersion: number | null,
  ): Promise<GoogleCalendarConfiguration> {
    validateActor(actor);
    assertNonEmptyText(input.opaqueCalendarId, "opaqueCalendarId");
    if (expectedVersion !== null && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
      throw new StoreValidationError("expectedVersion must be null or a positive integer.");
    }
    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, actor.providerId);
      await requireMembership(client, actor, ["OWNER", "COHOST", "EDITOR"]);
      await lockGoogleCalendarUsage(client, [input.opaqueCalendarId]);
      const outputCollision = await client.query(
        "SELECT 1 FROM google_channel_output_bindings WHERE opaque_calendar_id=$1 FOR SHARE",
        [input.opaqueCalendarId],
      );
      if (outputCollision.rows[0]) throw new StoreConflictError("An Airbnb output calendar cannot be used as busy input.");
      const current = await client.query<DbRow>(
        `SELECT ${GOOGLE_COLUMNS} FROM provider_google_calendars WHERE provider_id=$1 FOR UPDATE`,
        [actor.providerId],
      );
      const row = current.rows[0];
      if (row === undefined && expectedVersion !== null) throw new StoreConflictError("Google calendar configuration was not found.");
      if (row !== undefined && Number(row.version) !== expectedVersion) {
        throw new StoreConflictError("Google calendar configuration version mismatch.");
      }
      if (row === undefined) {
        const inserted = await client.query<DbRow>(
          `INSERT INTO provider_google_calendars (provider_id, opaque_calendar_id, blocking_enabled)
           VALUES ($1,$2,$3)
           RETURNING ${GOOGLE_COLUMNS}`,
          [actor.providerId, input.opaqueCalendarId, input.blockingEnabled],
        );
        const configuration = googleCalendarFromRow(oneRow(inserted.rows, "Google calendar configuration"));
        await enqueueCalendarRecalculation(client, { providerId: actor.providerId, aggregateType: "google_calendar", aggregateId: actor.providerId, cause: "google_configuration_changed" });
        return configuration;
      }
      const calendarChanged = row.opaque_calendar_id !== input.opaqueCalendarId;
      if (calendarChanged) {
        await client.query("DELETE FROM google_busy_intervals WHERE provider_id=$1", [actor.providerId]);
      }
      const updated = await client.query<DbRow>(
        `UPDATE provider_google_calendars
            SET opaque_calendar_id=$2, blocking_enabled=$3,
                sync_status=CASE WHEN opaque_calendar_id IS DISTINCT FROM $2 THEN 'STALE' ELSE sync_status END,
                last_attempted_at=CASE WHEN opaque_calendar_id IS DISTINCT FROM $2 THEN NULL ELSE last_attempted_at END,
                last_succeeded_at=CASE WHEN opaque_calendar_id IS DISTINCT FROM $2 THEN NULL ELSE last_succeeded_at END,
                fresh_until=CASE WHEN opaque_calendar_id IS DISTINCT FROM $2 THEN NULL ELSE fresh_until END,
                coverage_start=CASE WHEN opaque_calendar_id IS DISTINCT FROM $2 THEN NULL ELSE coverage_start END,
                coverage_end=CASE WHEN opaque_calendar_id IS DISTINCT FROM $2 THEN NULL ELSE coverage_end END,
                version=version+1, updated_at=clock_timestamp()
          WHERE provider_id=$1
          RETURNING ${GOOGLE_COLUMNS}`,
        [actor.providerId, input.opaqueCalendarId, input.blockingEnabled],
      );
      const configuration = googleCalendarFromRow(oneRow(updated.rows, "Google calendar configuration"));
      await enqueueCalendarRecalculation(client, { providerId: actor.providerId, aggregateType: "google_calendar", aggregateId: actor.providerId, cause: "google_configuration_changed" });
      return configuration;
    });
  }

  async getGoogleCalendar(actor: HostActor): Promise<GoogleCalendarConfiguration | null> {
    validateActor(actor);
    const result = await this.#pool.query<DbRow>(
      `SELECT ${GOOGLE_COLUMNS}
         FROM provider_google_calendars g
        WHERE g.provider_id=$1
          AND EXISTS (
            SELECT 1 FROM provider_memberships m
             WHERE m.provider_id=g.provider_id AND m.member_identity_id=$2 AND m.active=true
          )`,
      [actor.providerId, actor.actorId],
    );
    return result.rows[0] === undefined ? null : googleCalendarFromRow(result.rows[0]);
  }

  async recordGoogleBusySync(scope: ProviderScope, input: RecordGoogleBusySyncInput): Promise<GoogleCalendarConfiguration> {
    validateScope(scope);
    assertNonEmptyText(input.opaqueCalendarId, "opaqueCalendarId");
    const intervals = validateBusySync(input.attemptedAtUtc, input.freshUntilUtc, input.busyIntervals);
    assertCanonicalInstant(input.coverageStartUtc, "coverageStartUtc");
    assertCanonicalInstant(input.coverageEndUtc, "coverageEndUtc");
    if (input.coverageEndUtc <= input.coverageStartUtc) throw new StoreValidationError("Google busy coverage must have a positive duration.");
    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, scope.providerId);
      const current = await client.query<DbRow>(
        `SELECT ${GOOGLE_COLUMNS} FROM provider_google_calendars
          WHERE provider_id=$1 AND opaque_calendar_id=$2
            AND ($3::bigint IS NULL OR EXISTS (SELECT 1 FROM provider_google_connections c
              JOIN provider_memberships m ON m.provider_id=c.provider_id AND m.member_identity_id=c.connected_by_actor_id
                AND m.active=true AND m.role='OWNER'
              WHERE c.provider_id=$1 AND c.connection_generation=$3)) FOR UPDATE`,
        [scope.providerId, input.opaqueCalendarId, input.connectionGeneration ?? null],
      );
      const currentRow = current.rows[0];
      if (currentRow === undefined) throw new StoreNotFoundError("Google calendar configuration");
      const currentConfiguration = googleCalendarFromRow(currentRow);
      if (
        currentConfiguration.lastAttemptedAtUtc !== undefined
        && currentConfiguration.lastAttemptedAtUtc >= input.attemptedAtUtc
      ) {
        return currentConfiguration;
      }
      const updated = await client.query<DbRow>(
        `UPDATE provider_google_calendars
            SET sync_status='FRESH', last_attempted_at=$3, last_succeeded_at=$3, fresh_until=$4,
                coverage_start=$5, coverage_end=$6,
                version=version+1, updated_at=clock_timestamp()
          WHERE provider_id=$1 AND opaque_calendar_id=$2
          RETURNING ${GOOGLE_COLUMNS}`,
        [scope.providerId, input.opaqueCalendarId, input.attemptedAtUtc, input.freshUntilUtc, input.coverageStartUtc, input.coverageEndUtc],
      );
      const configuration = googleCalendarFromRow(oneRow(updated.rows, "Google calendar configuration"));
      await client.query("DELETE FROM google_busy_intervals WHERE provider_id=$1", [scope.providerId]);
      if (intervals.length > 0) {
        await client.query(
          `INSERT INTO google_busy_intervals
             (provider_id, opaque_calendar_id, start_at, end_at, sync_version)
           SELECT $1, $2, item.start_utc::timestamptz, item.end_utc::timestamptz, $3
             FROM jsonb_to_recordset($4::jsonb) AS item(start_utc text, end_utc text)`,
          [
            scope.providerId,
            input.opaqueCalendarId,
            configuration.version,
            JSON.stringify(intervals.map((interval) => ({ start_utc: interval.startUtc, end_utc: interval.endUtc }))),
          ],
        );
      }
      await enqueueCalendarRecalculation(client, { providerId: scope.providerId, aggregateType: "google_calendar", aggregateId: scope.providerId, cause: "google_busy_changed" });
      await enqueueCalendarRecalculation(client, { providerId: scope.providerId, aggregateType: "google_calendar", aggregateId: scope.providerId, cause: "google_freshness_expired", availableAtUtc: input.freshUntilUtc });
      return configuration;
    });
  }

  async recordGoogleSyncFailure(
    scope: ProviderScope,
    input: { readonly opaqueCalendarId: string; readonly attemptedAtUtc: string; readonly connectionGeneration?: number },
  ): Promise<GoogleCalendarConfiguration> {
    validateScope(scope);
    assertNonEmptyText(input.opaqueCalendarId, "opaqueCalendarId");
    assertCanonicalInstant(input.attemptedAtUtc, "attemptedAtUtc");
    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, scope.providerId);
      const current = await client.query<DbRow>(
        `SELECT ${GOOGLE_COLUMNS} FROM provider_google_calendars
          WHERE provider_id=$1 AND opaque_calendar_id=$2
            AND ($3::bigint IS NULL OR EXISTS (SELECT 1 FROM provider_google_connections c
              JOIN provider_memberships m ON m.provider_id=c.provider_id AND m.member_identity_id=c.connected_by_actor_id
                AND m.active=true AND m.role='OWNER'
              WHERE c.provider_id=$1 AND c.connection_generation=$3)) FOR UPDATE`,
        [scope.providerId, input.opaqueCalendarId, input.connectionGeneration ?? null],
      );
      const currentRow = current.rows[0];
      if (currentRow === undefined) throw new StoreNotFoundError("Google calendar configuration");
      const currentConfiguration = googleCalendarFromRow(currentRow);
      if (
        currentConfiguration.lastAttemptedAtUtc !== undefined
        && currentConfiguration.lastAttemptedAtUtc >= input.attemptedAtUtc
      ) {
        return currentConfiguration;
      }
      const result = await client.query<DbRow>(
        `UPDATE provider_google_calendars
            SET sync_status='FAILED', last_attempted_at=$3, fresh_until=NULL,
                version=version+1, updated_at=clock_timestamp()
          WHERE provider_id=$1 AND opaque_calendar_id=$2
          RETURNING ${GOOGLE_COLUMNS}`,
        [scope.providerId, input.opaqueCalendarId, input.attemptedAtUtc],
      );
      const configuration = googleCalendarFromRow(oneRow(result.rows, "Google calendar configuration"));
      await enqueueCalendarRecalculation(client, { providerId: scope.providerId, aggregateType: "google_calendar", aggregateId: scope.providerId, cause: "google_sync_failed" });
      return configuration;
    });
  }

  async createBookingHold(scope: ProviderScope, input: CreateBookingHoldInput): Promise<BookingRecord> {
    validateScope(scope);
    assertStoreIdentifier(input.productId, "productId");
    assertNonEmptyText(input.occurrenceId, "occurrenceId", 256);
    assertNonEmptyText(input.idempotencyKey, "idempotencyKey", 256);
    assertSeats(input.seats);
    const holdSeconds = input.holdSeconds ?? this.#defaultHoldSeconds;
    if (!Number.isInteger(holdSeconds) || holdSeconds < 60 || holdSeconds > 3_600) {
      throw new StoreValidationError("holdSeconds must be between 60 and 3600.");
    }

    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, scope.providerId);
      await lockBookingIdempotencyKey(client, scope.providerId, input.idempotencyKey);
      const previous = await client.query<DbRow>(
        `SELECT ${BOOKING_COLUMNS} FROM bookings WHERE provider_id=$1 AND idempotency_key=$2`,
        [scope.providerId, input.idempotencyKey],
      );
      const previousRow = previous.rows[0];
      if (previousRow !== undefined) {
        const booking = bookingFromRow(previousRow);
        if (booking.productId !== input.productId || booking.occurrenceId !== input.occurrenceId || booking.seats !== input.seats) {
          throw new StoreConflictError("The idempotency key was already used with different booking input.");
        }
        return booking;
      }

      const productResult = await client.query<DbRow>(
        `SELECT ${PRODUCT_COLUMNS} FROM experience_products
          WHERE provider_id=$1 AND id=$2 AND status='PUBLISHED' FOR SHARE`,
        [scope.providerId, input.productId],
      );
      const product = productFromRow(oneRow(productResult.rows, "published product"));
      const occurrence = await materializeAndLockOccurrence(client, scope.providerId, input.productId, input.occurrenceId);
      const placed = await placeBookingHold(client, product, occurrence, {
        seats: input.seats, idempotencyKey: input.idempotencyKey, holdSeconds,
      });
      return placed.booking;
    });
  }

  async confirmBookingPayment(scope: ProviderScope, input: ConfirmBookingInput): Promise<ConfirmBookingResult> {
    validateScope(scope);
    assertNonEmptyText(input.publicBookingId, "publicBookingId", 64);
    assertNonEmptyText(input.connectedAccountId, "connectedAccountId", 256);
    assertNonEmptyText(input.stripePaymentRef, "stripePaymentRef", 256);
    assertNonEmptyText(input.stripeEventId, "stripeEventId", 256);
    assertNonEmptyText(input.stripeEventType, "stripeEventType", 256);
    assertCanonicalInstant(input.eventOccurredAtUtc, "eventOccurredAtUtc");
    assertMoney(input.amount, "amount");
    if (input.amount === 0) throw new StoreValidationError("A Stripe payment amount must be greater than zero.");
    const currency = normalizeCurrency(input.currency);

    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, scope.providerId);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1))", [input.stripeEventId]);
      const initial = await client.query<DbRow>(
        `SELECT id, occurrence_id FROM bookings WHERE provider_id=$1 AND public_booking_id=$2::uuid`,
        [scope.providerId, input.publicBookingId],
      );
      const initialRow = initial.rows[0];
      if (initialRow === undefined) throw new StoreNotFoundError("booking");
      await client.query(
        `SELECT occurrence_id FROM schedule_occurrences
          WHERE provider_id=$1 AND occurrence_id=$2 FOR UPDATE`,
        [scope.providerId, initialRow.occurrence_id],
      );
      const bookingResult = await client.query<DbRow>(
        `SELECT id, ${BOOKING_COLUMNS} FROM bookings
          WHERE provider_id=$1 AND public_booking_id=$2::uuid FOR UPDATE`,
        [scope.providerId, input.publicBookingId],
      );
      const bookingRow = oneRow(bookingResult.rows, "booking");
      const booking = bookingFromRow(bookingRow);
      if (booking.sellerSnapshot.stripeConnectAccountRef !== input.connectedAccountId) {
        throw new StoreConflictError("Stripe event account does not match the booking seller snapshot.");
      }
      if (booking.sellerSnapshot.acceptanceMode === "APPROVAL") {
        const approval = await client.query<DbRow>(
          "SELECT approval_status,checkout_session_ref FROM booking_guests WHERE provider_id=$1 AND booking_id=$2 FOR SHARE",
          [scope.providerId, bookingRow.id],
        );
        if (approval.rows[0]?.approval_status !== "APPROVED" || typeof approval.rows[0]?.checkout_session_ref !== "string") {
          throw new StoreConflictError("An unapproved booking cannot be finalized.");
        }
      }

      const existingEvent = await client.query<DbRow>(
        `SELECT event_id FROM stripe_webhook_events
          WHERE event_id=$1 AND provider_id=$2 AND booking_id=$3`,
        [input.stripeEventId, scope.providerId, bookingRow.id],
      );
      if (existingEvent.rows[0] !== undefined) return { booking, duplicateEvent: true };

      const nowResult = await client.query<DbRow>("SELECT clock_timestamp() AS now");
      const nowUtc = isoValue(oneRow(nowResult.rows, "database time"), "now");
      const samePayment = booking.stripePaymentRef === undefined || booking.stripePaymentRef === input.stripePaymentRef;
      if (!samePayment) throw new StoreConflictError("The booking already references a different Stripe payment.");

      let outcome: "CONFIRMED" | "PAYMENT_REVIEW" | "DUPLICATE";
      if (booking.stripePaymentRef !== undefined) {
        outcome = "DUPLICATE";
      } else {
        const pricing = booking.pricingSnapshot;
        const paymentMatches = pricing.totalAmount === input.amount && pricing.currency === currency;
        const holdIsActive = booking.status === "HOLD" && booking.holdExpiresAtUtc > nowUtc;
        // A checkout that began before an operations suspension (the experience's or the whole host's, #711) must not be
        // confirmed after it: it goes to PAYMENT_REVIEW like an expired hold. Lock order: provider inventory advisory lock
        // (taken first, and by every suspend too, so they never interleave) -> booking FOR UPDATE -> provider row and
        // state row FOR SHARE; a suspend takes advisory -> provider FOR UPDATE -> state FOR UPDATE, so no cycle. The owner's
        // own stop of bookings is deliberately not checked: a payment in progress is still taken.
        const suspension = await client.query<DbRow>(
          `SELECT (SELECT operations_suspended_at IS NOT NULL FROM experience_providers WHERE id=$1 FOR SHARE) AS provider_suspended,
                  COALESCE((SELECT true FROM experience_product_publication_states
                             WHERE provider_id=$1 AND product_id=$2 AND operations_suspended_at IS NOT NULL FOR SHARE), false) AS product_suspended`,
          [scope.providerId, booking.productId],
        );
        const suspended = suspension.rows[0]?.provider_suspended === true || suspension.rows[0]?.product_suspended === true;
        outcome = holdIsActive && paymentMatches && !suspended ? "CONFIRMED" : "PAYMENT_REVIEW";
      }

      const eventInsert = await client.query<DbRow>(
        `INSERT INTO stripe_webhook_events
           (event_id, provider_id, event_type, booking_id, occurred_at, outcome)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT DO NOTHING RETURNING event_id`,
        [input.stripeEventId, scope.providerId, input.stripeEventType, bookingRow.id, input.eventOccurredAtUtc, outcome],
      );
      if (eventInsert.rows[0] === undefined) {
        const scopedDuplicate = await client.query<DbRow>(
          `SELECT event_id FROM stripe_webhook_events
            WHERE event_id=$1 AND provider_id=$2 AND booking_id=$3`,
          [input.stripeEventId, scope.providerId, bookingRow.id],
        );
        if (scopedDuplicate.rows[0] === undefined) throw new StoreConflictError("Stripe event ID is already used outside this booking scope.");
        return { booking, duplicateEvent: true };
      }

      if (outcome === "DUPLICATE") return { booking, duplicateEvent: true };
      const updated = await client.query<DbRow>(
        `UPDATE bookings
            SET status=$3, stripe_payment_ref=$4,
                confirmed_at=CASE WHEN $3='CONFIRMED' THEN clock_timestamp() ELSE NULL END,
                updated_at=clock_timestamp()
          WHERE provider_id=$1 AND id=$2
          RETURNING ${BOOKING_COLUMNS}`,
        [scope.providerId, bookingRow.id, outcome, input.stripePaymentRef],
      );
      const updatedBooking = bookingFromRow(oneRow(updated.rows, "booking"));
      if (outcome === "CONFIRMED") {
        await snapshotGuestMeetingGuide(client, {
          providerId: scope.providerId,
          bookingId: String(bookingRow.id),
          productId: updatedBooking.productId,
        });
      }
      await client.query(
        `INSERT INTO payment_ledger_entries
           (provider_id, entry_id, booking_id, kind, amount, currency, stripe_payment_ref, stripe_event_id, occurred_at)
         VALUES ($1,$2,$3,'PAYMENT_CAPTURED',$4,$5,$6,$2,$7)`,
        [scope.providerId, input.stripeEventId, bookingRow.id, input.amount, currency, input.stripePaymentRef, input.eventOccurredAtUtc],
      );
      await client.query(
        `INSERT INTO outbox_messages
           (provider_id, aggregate_type, aggregate_id, topic, deduplication_key, payload)
         VALUES ($1,'booking',$2,$3,$4,$5::jsonb)`,
        [
          scope.providerId,
          updatedBooking.publicBookingId,
          outcome === "CONFIRMED" ? "booking.confirmed" : "booking.payment_review_required",
          input.stripeEventId,
          JSON.stringify({ publicBookingId: updatedBooking.publicBookingId, providerId: scope.providerId, outcome }),
        ],
      );
      if (outcome !== "CONFIRMED") {
        // The guest paid and holds no seat (#885): one email per booking tells them the money is received, the place is being checked and
        // nothing is to be paid again. The key is the booking's, so a second event for it never sends a second one; the mail job
        // takes only a guest booking's row, and sends nothing once support has settled the booking.
        await client.query(
          `INSERT INTO outbox_messages
             (provider_id, aggregate_type, aggregate_id, topic, deduplication_key, payload)
           VALUES ($1,'booking',$2,$3,$4,$5::jsonb)
           ON CONFLICT (provider_id, deduplication_key) DO NOTHING`,
          [
            scope.providerId,
            updatedBooking.publicBookingId,
            GUEST_NOTICE_TOPICS.paymentReview,
            `guest-mail:payment-review:${updatedBooking.publicBookingId}`,
            JSON.stringify({ publicBookingId: updatedBooking.publicBookingId, capturedAmount: input.amount, capturedCurrency: currency }),
          ],
        );
      }
      if (outcome === "CONFIRMED") {
        // A guest booking made on this site (#285): the host's push (NEW_BOOKING, always sent). A payment
        // that lands in PAYMENT_REVIEW has no seat and is not announced as a booking.
        const guest = await client.query<DbRow>(
          `SELECT g.adult_count + g.child_count AS party, p.public_title
             FROM booking_guests g
             JOIN experience_products p ON p.provider_id = g.provider_id AND p.id = $3
            WHERE g.provider_id = $1 AND g.booking_id = $2`,
          [scope.providerId, bookingRow.id, updatedBooking.productId],
        );
        const guestRow = guest.rows[0];
        if (guestRow !== undefined) {
          await enqueueNewBookingNotification(client, {
            providerId: scope.providerId,
            bookingId: updatedBooking.publicBookingId,
            experienceTitle: String(guestRow.public_title),
            startsAt: updatedBooking.occurrenceSnapshot.startUtc,
            seats: Number(guestRow.party),
          });
          if (salesKindOf(updatedBooking.sellerSnapshot) === "MANAGED_20"
            || isNihoPlatformApprovalSale(updatedBooking.sellerSnapshot)) {
            await enqueueManagedBookingConfirmed(client, {
              providerId: scope.providerId,
              publicBookingId: updatedBooking.publicBookingId,
            });
          }
        }
      }
      await enqueueCalendarRecalculation(client, {
        providerId: scope.providerId,
        aggregateType: "schedule_occurrence",
        aggregateId: updatedBooking.occurrenceId,
        cause: outcome === "CONFIRMED" ? "booking_confirmed" : "booking_payment_review",
      });
      return { booking: updatedBooking, duplicateEvent: false };
    });
  }

  async getBooking(actor: HostActor, publicBookingId: string): Promise<BookingRecord> {
    validateActor(actor);
    assertNonEmptyText(publicBookingId, "publicBookingId", 64);
    const result = await this.#pool.query<DbRow>(
      `SELECT ${BOOKING_COLUMNS}
         FROM bookings b
        WHERE b.provider_id=$1 AND b.public_booking_id=$3::uuid
          AND EXISTS (
            SELECT 1 FROM provider_memberships m
             WHERE m.provider_id=b.provider_id AND m.member_identity_id=$2 AND m.active=true
          )`,
      [actor.providerId, actor.actorId, publicBookingId],
    );
    return bookingFromRow(oneRow(result.rows, "booking"));
  }

  async releaseExpiredHolds(scope: ProviderScope, limit = 500): Promise<number> {
    validateScope(scope);
    if (!Number.isInteger(limit) || limit < 1 || limit > 5_000) throw new StoreValidationError("limit must be from 1 to 5000.");
    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, scope.providerId);
      return expireLapsedHolds(client, scope.providerId, limit);
    });
  }

  async #requireAdminProvider(client: PoolClient, providerId: string): Promise<void> {
    const provider = await client.query("SELECT 1 FROM experience_providers WHERE id=$1 FOR SHARE", [providerId]);
    if (!provider.rows[0]) throw new StoreNotFoundError("provider");
  }

  async #listInventoryResources(providerId: string, client: Pool | PoolClient = this.#pool): Promise<readonly InventoryResourceRecord[]> {
    const result = await client.query<DbRow>(
      `SELECT provider_id,id,kind,display_name,active,version,created_at,updated_at
         FROM inventory_resources WHERE provider_id=$1 ORDER BY id COLLATE "C"`, [providerId],
    );
    return result.rows.map((row) => ({
      providerId: String(row.provider_id), id: String(row.id), kind: String(row.kind) as InventoryResourceRecord["kind"],
      displayName: String(row.display_name), active: row.active === true, version: Number(row.version),
      createdAtUtc: isoValue(row, "created_at"), updatedAtUtc: isoValue(row, "updated_at"),
    }));
  }

  async #saveInventoryResource(
    providerId: string,
    input: InventoryResourceInput,
    expectedVersion: number | null,
    commandId: string,
    requestFingerprint: string,
    authorize: (client: PoolClient) => Promise<unknown>,
  ): Promise<CalendarCommandReceipt> {
    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, providerId);
      await authorize(client);
      const previous = await previousCalendarCommand(client, providerId, commandId, "inventory_resource.save", requestFingerprint);
      if (previous) return previous;
      const current = await client.query<DbRow>(
        "SELECT kind,display_name,active,version FROM inventory_resources WHERE provider_id=$1 AND id=$2 FOR UPDATE",
        [providerId, input.id],
      );
      const row = current.rows[0];
      if (row === undefined && expectedVersion !== null) throw new StoreConflictError("Inventory resource was not found.");
      if (row !== undefined && (expectedVersion === null || Number(row.version) !== expectedVersion)) throw new StoreConflictError("Inventory resource version mismatch.");
      if (row !== undefined && row.kind !== input.kind) throw new StoreConflictError("Inventory resource kind is immutable.");
      const saved = row === undefined
        ? await client.query<DbRow>(
            `INSERT INTO inventory_resources (provider_id,id,kind,display_name,active)
             VALUES ($1,$2,$3,$4,$5)
             RETURNING provider_id,id,kind,display_name,active,version,created_at,updated_at`,
            [providerId, input.id, input.kind, input.displayName, input.active],
          )
        : await client.query<DbRow>(
            `UPDATE inventory_resources SET display_name=$3,active=$4,version=version+1,updated_at=clock_timestamp()
              WHERE provider_id=$1 AND id=$2
              RETURNING provider_id,id,kind,display_name,active,version,created_at,updated_at`,
            [providerId, input.id, input.displayName, input.active],
          );
      const savedRow = oneRow(saved.rows, "inventory resource");
      return completeCalendarCommand(client, providerId, commandId, "inventory_resource.save", requestFingerprint,
        "inventory_resource", { aggregateId: input.id, version: Number(savedRow.version), repeated: false });
    });
  }

  async #saveProductInventorySetting(
    providerId: string,
    productId: string,
    normalized: ProductInventorySettingInput,
    expectedVersion: number | null,
    commandId: string,
    requestFingerprint: string,
    authorize: (client: PoolClient) => Promise<unknown>,
  ): Promise<CalendarCommandReceipt> {
    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, providerId);
      await authorize(client);
      const previous = await previousCalendarCommand(client, providerId, commandId, "product_inventory.save", requestFingerprint);
      if (previous) return previous;
      const product = await client.query("SELECT 1 FROM experience_products WHERE provider_id=$1 AND id=$2 FOR UPDATE", [providerId, productId]);
      if (!product.rows[0]) throw new StoreNotFoundError("product");
      const active = await client.query(
        `SELECT 1 FROM bookings WHERE provider_id=$1 AND product_id=$2
          AND (occurrence_snapshot->>'endUtc')::timestamptz>clock_timestamp()
          AND (status='CONFIRMED' OR (status='HOLD' AND hold_expires_at>clock_timestamp()))
         UNION ALL
         SELECT 1 FROM external_reservations WHERE provider_id=$1 AND (
          (product_id=$2 AND source_end_at>clock_timestamp() AND status IN ('PENDING','CONFIRMED'))
          OR (needs_review=true AND review_reason IN ('TARGET_MISMATCH','CONFLICTING_SOURCE_VERSION'))) LIMIT 1`,
        [providerId, productId],
      );
      if (active.rows[0]) throw new StoreConflictError("Product inventory cannot change while an active hold or confirmed booking exists.");
      const current = await client.query<DbRow>(
        "SELECT version FROM product_inventory_settings WHERE provider_id=$1 AND product_id=$2 FOR UPDATE", [providerId, productId],
      );
      const currentRow = current.rows[0];
      if (currentRow === undefined && expectedVersion !== null) throw new StoreConflictError("Product inventory setting was not found.");
      if (currentRow !== undefined && (expectedVersion === null || Number(currentRow.version) !== expectedVersion)) throw new StoreConflictError("Product inventory setting version mismatch.");
      if (normalized.resources.length > 0) {
        const owned = await client.query<{ id: string }>(
          "SELECT id FROM inventory_resources WHERE provider_id=$1 AND id=ANY($2::text[]) FOR SHARE",
          [providerId, normalized.resources.map((item) => item.resourceId)],
        );
        if (owned.rowCount !== normalized.resources.length) throw new StoreConflictError("Every assigned resource must belong to the same provider.");
      }
      const version = currentRow === undefined ? 1 : Number(currentRow.version) + 1;
      if (currentRow === undefined) {
        await client.query("INSERT INTO product_inventory_settings (provider_id,product_id,booking_mode) VALUES ($1,$2,$3)",
          [providerId, productId, normalized.bookingMode]);
      } else {
        await client.query(
          "UPDATE product_inventory_settings SET booking_mode=$3,version=version+1,updated_at=clock_timestamp() WHERE provider_id=$1 AND product_id=$2",
          [providerId, productId, normalized.bookingMode],
        );
        await client.query("DELETE FROM product_inventory_resources WHERE provider_id=$1 AND product_id=$2", [providerId, productId]);
      }
      for (const assignment of normalized.resources) {
        await client.query(
          `INSERT INTO product_inventory_resources (provider_id,product_id,resource_id,prepare_minutes,cleanup_minutes)
           VALUES ($1,$2,$3,$4,$5)`,
          [providerId, productId, assignment.resourceId, assignment.prepareMinutes, assignment.cleanupMinutes],
        );
      }
      return completeCalendarCommand(client, providerId, commandId, "product_inventory.save", requestFingerprint,
        "product_inventory", { aggregateId: productId, version, repeated: false });
    });
  }

  async #productInventorySetting(client: Pool | PoolClient, providerId: string, productId: string): Promise<ProductInventorySetting> {
    const setting = await client.query<DbRow>(
      "SELECT booking_mode,version FROM product_inventory_settings WHERE provider_id=$1 AND product_id=$2",
      [providerId, productId],
    );
    const row = oneRow(setting.rows, "product inventory setting");
    const resources = await client.query<DbRow>(
      `SELECT resource_id,prepare_minutes,cleanup_minutes FROM product_inventory_resources
        WHERE provider_id=$1 AND product_id=$2 ORDER BY resource_id COLLATE "C"`,
      [providerId, productId],
    );
    return {
      providerId,
      productId,
      bookingMode: String(row.booking_mode) as BookingMode,
      version: Number(row.version),
      resources: resources.rows.map((item) => ({
        resourceId: String(item.resource_id),
        prepareMinutes: Number(item.prepare_minutes),
        cleanupMinutes: Number(item.cleanup_minutes),
      })),
    };
  }

  async #assertScheduleHasNoFutureReservations(client: PoolClient, providerId: string, ruleId: string): Promise<void> {
    const result = await client.query<DbRow>(
      `SELECT 1 FROM schedule_occurrences o
         JOIN bookings b ON b.provider_id=o.provider_id AND b.occurrence_id=o.occurrence_id
        WHERE o.provider_id=$1 AND o.rule_id=$2 AND o.end_at > clock_timestamp()
          AND (b.status='CONFIRMED' OR (b.status='HOLD' AND b.hold_expires_at > clock_timestamp()))
       UNION ALL
       SELECT 1 FROM external_reservations e
        WHERE e.provider_id=$1 AND (
          (split_part(e.occurrence_id,'@',1)=$3 AND e.source_end_at > clock_timestamp() AND e.status IN ('PENDING','CONFIRMED'))
          OR (e.needs_review=true AND e.review_reason IN ('TARGET_MISMATCH','CONFLICTING_SOURCE_VERSION')))
        LIMIT 1`,
      [providerId, ruleId, encodeURIComponent(ruleId)],
    );
    if (result.rows[0] !== undefined) {
      throw new StoreConflictError("A schedule with active holds or future confirmed bookings cannot be changed.", { reason: "HAS_RESERVATIONS", scope: "RULE" });
    }
  }

  /**
   * A booking, hold or reservation from another site on a day after `endsOn` (by the occurrence's own date): the first such day, named.
   * A payment under review (PAYMENT_REVIEW) counts too, although it holds no seat: the money is in and support still has to settle it against
   * its occurrence, so a day that has one is not taken away. (The older whole-rule guard above does not count it; this one leans to refusing.)
   */
  async #assertNoReservationsAfter(client: PoolClient, providerId: string, ruleId: string, endsOn: string): Promise<void> {
    const result = await client.query<DbRow>(
      `SELECT min(day)::text AS first_day, bool_or(ambiguous) AS ambiguous FROM (
         SELECT o.source_local_date AS day, false AS ambiguous FROM schedule_occurrences o
           JOIN bookings b ON b.provider_id=o.provider_id AND b.occurrence_id=o.occurrence_id
          WHERE o.provider_id=$1 AND o.rule_id=$2 AND o.source_local_date > $4::date AND o.end_at > clock_timestamp()
            AND (b.status IN ('CONFIRMED','PAYMENT_REVIEW') OR (b.status='HOLD' AND b.hold_expires_at > clock_timestamp()))
         UNION ALL
         SELECT split_part(e.occurrence_id,'@',2)::date AS day, false AS ambiguous FROM external_reservations e
          WHERE e.provider_id=$1 AND split_part(e.occurrence_id,'@',1)=$3 AND split_part(e.occurrence_id,'@',2) > $4::text
            AND e.source_end_at > clock_timestamp() AND e.status IN ('PENDING','CONFIRMED')
         UNION ALL
         SELECT NULL::date AS day, true AS ambiguous FROM external_reservations e
          WHERE e.provider_id=$1 AND e.needs_review=true AND e.review_reason IN ('TARGET_MISMATCH','CONFLICTING_SOURCE_VERSION')
       ) found`,
      [providerId, ruleId, encodeURIComponent(ruleId), endsOn],
    );
    const row = result.rows[0];
    const firstDay = row?.first_day === null || row?.first_day === undefined ? null : String(row.first_day);
    if (firstDay !== null || row?.ambiguous === true) {
      throw new StoreConflictError("The days after the new end date have active holds, bookings or reservations to look at.", { reason: "HAS_RESERVATIONS", scope: "AFTER_END", firstLocalDate: firstDay });
    }
  }

  async #assertOccurrenceHasNoReservations(client: PoolClient, providerId: string, occurrenceId: string): Promise<void> {
    const result = await client.query<DbRow>(
      `SELECT 1 FROM bookings
        WHERE provider_id=$1 AND occurrence_id=$2
          AND (status='CONFIRMED' OR (status='HOLD' AND hold_expires_at > clock_timestamp()))
       UNION ALL
       SELECT 1 FROM external_reservations
        WHERE provider_id=$1 AND ((occurrence_id=$2 AND status IN ('PENDING','CONFIRMED'))
          OR (needs_review=true AND review_reason IN ('TARGET_MISMATCH','CONFLICTING_SOURCE_VERSION')))
        LIMIT 1`,
      [providerId, occurrenceId],
    );
    if (result.rows[0] !== undefined) {
      throw new StoreConflictError("An occurrence with an active hold or confirmed booking cannot be changed.", { reason: "HAS_RESERVATIONS", scope: "OCCURRENCE" });
    }
  }

}

/*
 * Hold internals shared by ExperienceStore.createBookingHold and GuestBookingRepository.startGuestBooking
 * (guest-bookings.ts). Package-internal: index.ts does not export them. Callers hold the provider
 * inventory lock, then the idempotency lock, then lock the product before materializing the occurrence.
 */

/**
 * Marks up to `limit` of the provider's holds past hold_expires_at EXPIRED, oldest first, and enqueues the
 * recalculation of their occurrences; returns how many. Call under the provider inventory lock.
 * Stored inventory already ignores such a hold, so this changes no availability: it keeps the status true.
 */
export async function expireLapsedHolds(client: PoolClient, providerId: string, limit: number): Promise<number> {
  const result = await client.query<DbRow>(
    `WITH expired AS (
       SELECT id FROM bookings
        WHERE provider_id=$1 AND status='HOLD' AND hold_expires_at <= clock_timestamp()
        ORDER BY hold_expires_at FOR UPDATE SKIP LOCKED LIMIT $2
     )
     UPDATE bookings b SET status='EXPIRED', updated_at=clock_timestamp()
      FROM expired e WHERE b.provider_id=$1 AND b.id=e.id
     RETURNING b.occurrence_id`,
    [providerId, limit],
  );
  for (const occurrenceId of new Set(result.rows.map((row) => String(row.occurrence_id)))) {
    await enqueueCalendarRecalculation(client, {
      providerId, aggregateType: "schedule_occurrence", aggregateId: occurrenceId, cause: "booking_hold_released",
    });
  }
  return result.rowCount ?? 0;
}

/** Serializes every hold that uses one idempotency key of a provider. */
export async function lockBookingIdempotencyKey(client: PoolClient, providerId: string, idempotencyKey: string): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))", [providerId, idempotencyKey]);
}

/** Derives the occurrence from its stored rule, override and sales state, upserts it, and locks its row. */
export async function materializeAndLockOccurrence(
  client: PoolClient,
  providerId: string,
  productId: string,
  occurrenceId: string,
): Promise<Occurrence> {
  const marker = occurrenceId.lastIndexOf("@");
  if (marker < 1) throw new StoreValidationError("occurrenceId is invalid.");
  let ruleId: string;
  try {
    ruleId = decodeURIComponent(occurrenceId.slice(0, marker));
  } catch (error) {
    throw new StoreValidationError("occurrenceId is invalid.", { cause: error });
  }
  const ruleResult = await client.query<DbRow>(
    `SELECT ${RULE_COLUMNS} FROM schedule_rules
      WHERE provider_id=$1 AND product_id=$2 AND id=$3 FOR SHARE`,
    [providerId, productId, ruleId],
  );
  const storedRule = scheduleRuleFromRow(oneRow(ruleResult.rows, "schedule rule"));
  const overrideResult = await client.query<DbRow>(
    `SELECT ${OVERRIDE_COLUMNS} FROM schedule_occurrence_overrides
      WHERE provider_id=$1 AND rule_id=$2 AND occurrence_id=$3`,
    [providerId, ruleId, occurrenceId],
  );
  const storedOverride = overrideResult.rows[0] === undefined ? undefined : overrideFromRow(overrideResult.rows[0]).override;
  const salesStateResult = await client.query<DbRow>(
    `SELECT ${SALES_STATE_COLUMNS} FROM schedule_occurrence_sales_states
      WHERE provider_id=$1 AND rule_id=$2 AND occurrence_id=$3`,
    [providerId, ruleId, occurrenceId],
  );
  const storedSalesState = salesStateResult.rows[0] === undefined ? undefined : salesStateFromRow(salesStateResult.rows[0]).state;
  const occurrence = occurrenceForSource(storedRule.rule, storedOverride, storedSalesState, occurrenceId);
  await client.query(
    `INSERT INTO schedule_occurrences (
       provider_id, occurrence_id, product_id, rule_id, source_local_date, local_date,
       local_start_time, time_zone, start_at, end_at, duration_minutes, capacity,
       booking_cutoff_minutes, busy_buffer_before_minutes, busy_buffer_after_minutes,
       status, rescheduled, schedule_rule_version
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     ON CONFLICT (provider_id, occurrence_id) DO UPDATE SET
       product_id=EXCLUDED.product_id, rule_id=EXCLUDED.rule_id,
       source_local_date=EXCLUDED.source_local_date, local_date=EXCLUDED.local_date,
       local_start_time=EXCLUDED.local_start_time, time_zone=EXCLUDED.time_zone,
       start_at=EXCLUDED.start_at, end_at=EXCLUDED.end_at,
       duration_minutes=EXCLUDED.duration_minutes, capacity=EXCLUDED.capacity,
       booking_cutoff_minutes=EXCLUDED.booking_cutoff_minutes,
       busy_buffer_before_minutes=EXCLUDED.busy_buffer_before_minutes,
       busy_buffer_after_minutes=EXCLUDED.busy_buffer_after_minutes,
       status=EXCLUDED.status, rescheduled=EXCLUDED.rescheduled,
       schedule_rule_version=EXCLUDED.schedule_rule_version, updated_at=clock_timestamp()`,
    [
      providerId,
      occurrence.id,
      productId,
      occurrence.ruleId,
      occurrence.sourceLocalDate,
      occurrence.localDate,
      occurrence.localStartTime,
      occurrence.timeZone,
      occurrence.startUtc,
      occurrence.endUtc,
      occurrence.durationMinutes,
      occurrence.capacity,
      occurrence.bookingCutoffMinutes,
      occurrence.busyBufferBeforeMinutes,
      occurrence.busyBufferAfterMinutes,
      occurrence.status,
      occurrence.rescheduled,
      storedRule.version,
    ],
  );
  await client.query(
    "SELECT occurrence_id FROM schedule_occurrences WHERE provider_id=$1 AND occurrence_id=$2 FOR UPDATE",
    [providerId, occurrence.id],
  );
  return occurrence;
}

/**
 * Evaluates the locked occurrence against stored inventory and inserts the HOLD with its snapshots,
 * inventory snapshot and recalculation events. Throws BookingUnavailableError when it is not bookable.
 */
export async function placeBookingHold(
  client: PoolClient,
  product: ProductRecord,
  occurrence: Occurrence,
  input: { readonly seats: number; readonly idempotencyKey: string; readonly holdSeconds: number; readonly guest?: GuestPricingInput },
): Promise<{ readonly booking: BookingRecord; readonly bookingRowId: number }> {
  const providerId = product.providerId;
  // A product with no seller (a draft of a provider with no seller profile, #704) is never booked.
  if (product.seller === null) throw new StoreConflictError("The product has no seller and cannot be booked.");
  const nowResult = await client.query<DbRow>("SELECT clock_timestamp() AS now");
  const nowUtc = isoValue(oneRow(nowResult.rows, "database time"), "now");
  const inventory = await evaluateStoredInventory(client, providerId, product.id, occurrence, nowUtc, input.seats);
  if (!inventory.availability.bookable) {
    throw new BookingUnavailableError(inventory.availability.reason, inventory.availability.availableSeats);
  }

  const snapshots = buildSnapshots(occurrence, input.seats, nowUtc, { ...product, ...product.seller }, input.guest);
  const publicBookingId = randomUUID();
  const inserted = await client.query<DbRow>(
    `INSERT INTO bookings (
       public_booking_id, provider_id, product_id, occurrence_id, status, seats,
       idempotency_key, hold_expires_at, occurrence_snapshot, pricing_snapshot, seller_snapshot
     ) VALUES (
       $1,$2,$3,$4,'HOLD',$5,$6,clock_timestamp()+($7*interval '1 second'),$8::jsonb,$9::jsonb,$10::jsonb
     ) RETURNING id, ${BOOKING_COLUMNS}`,
    [
      publicBookingId,
      providerId,
      product.id,
      occurrence.id,
      input.seats,
      input.idempotencyKey,
      input.holdSeconds,
      JSON.stringify(snapshots.occurrenceSnapshot),
      JSON.stringify(snapshots.pricingSnapshot),
      JSON.stringify(snapshots.sellerSnapshot),
    ],
  );
  const insertedRow = oneRow(inserted.rows, "booking hold");
  const booking = bookingFromRow(insertedRow);
  const bookingRowId = Number(insertedRow.id);
  await persistBookingInventorySnapshot(client, {
    providerId,
    bookingId: bookingRowId,
    occurrence,
    bookingMode: inventory.bookingMode,
    occupancies: inventory.occupancies,
  });
  await enqueueCalendarRecalculation(client, {
    providerId, aggregateType: "schedule_occurrence", aggregateId: occurrence.id, cause: "booking_hold_created",
  });
  await enqueueCalendarRecalculation(client, {
    providerId, aggregateType: "schedule_occurrence", aggregateId: occurrence.id,
    cause: "booking_hold_expired", availableAtUtc: booking.holdExpiresAtUtc,
  });
  return { booking, bookingRowId };
}
