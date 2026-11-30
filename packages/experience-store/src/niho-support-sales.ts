import type { Pool } from "pg";
import { requireHostAccountOwner } from "./agent-sales.ts";
import { StoreConflictError, StoreNotFoundError, StoreValidationError } from "./errors.ts";
import { lockProviderInventory } from "./inventory.ts";
import { assertLegacyDirectCutoverReady, readSalesPlanState, type SalesPlanState } from "./managed-sales.ts";
import type { DbRow } from "./rows.ts";
import { withTransaction } from "./transaction.ts";
import type { BookingAcceptanceMode, HostActor } from "./types.ts";
import { assertStoreIdentifier } from "./validation.ts";

/*
 * 新しい「NIHOサポート 15%」を選ぶ (#507, docs/experience-sales-plans.md): the seller is NIHO Travel's operating company and the guest pays on
 * the platform account. The host needs no Stripe seller account and no seller profile. One transaction takes the provider's inventory lock,
 * checks the OWNER, writes the immutable sales-plan revision (plan NIHO_SUPPORT_15) and its state, and sets the product's three seller columns
 * to NIHO's seller (the platform account is the payment recipient). The same command again returns the same result.
 *
 * Everything that names the seller (legal name, its commercial-transactions page, its seller reference, the platform account, the consent
 * version) is configuration the caller passes in; this file holds no legal wording and no default for any of it.
 */

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ACCOUNT = /^acct_[A-Za-z0-9]{8,}$/;
const HTTPS = /^https:\/\/[^\s]{1,2040}$/;
const VERSION = /^[\x21-\x7e]{1,160}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const SELLER_REF = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,255}$/;

/** NIHO as the seller, from configuration. */
export interface NihoSupportSeller {
  readonly legalName: string;
  /** NIHO's own 特定商取引法 page (HTTPS). */
  readonly disclosureUrl: string;
  /** The seller reference of NIHO; never a host's `agt_…` reference. */
  readonly sellerRef: string;
  readonly platformAccountId: string;
}

export interface NihoSupportChoiceInput {
  readonly commandId: string;
  /** The sales-plan state's version the host read; null when the product has no sales plan yet. */
  readonly expectedStateVersion: number | null;
  readonly agreementVersion: string;
  readonly accepted: true;
  /** Omitted by old callers. New products default to INSTANT; an existing revision keeps its mode. */
  readonly acceptanceMode?: BookingAcceptanceMode;
  readonly allowLegacyDirectCutover?: true;
  readonly seller: NihoSupportSeller;
}

export interface NihoSupportChoice {
  readonly state: SalesPlanState;
  readonly productVersion: number;
  /** True when this command had already been applied. */
  readonly replayed: boolean;
}

export function validateNihoSupportSeller(seller: NihoSupportSeller): NihoSupportSeller {
  const name = seller?.legalName;
  if (typeof name !== "string" || name.trim() !== name || name.length < 1 || name.length > 300 || CONTROL.test(name)) {
    throw new StoreValidationError("The NIHO support seller name is invalid.");
  }
  if (typeof seller.disclosureUrl !== "string" || !HTTPS.test(seller.disclosureUrl)) throw new StoreValidationError("The NIHO support seller page is invalid.");
  if (typeof seller.sellerRef !== "string" || !SELLER_REF.test(seller.sellerRef) || seller.sellerRef.startsWith("agt_")) {
    throw new StoreValidationError("The NIHO support seller reference is invalid.");
  }
  if (typeof seller.platformAccountId !== "string" || !ACCOUNT.test(seller.platformAccountId)) throw new StoreValidationError("The platform account is invalid.");
  return seller;
}

function validateInput(input: NihoSupportChoiceInput): void {
  if (!UUID_V4.test(input?.commandId ?? "")) throw new StoreValidationError("commandId must be a UUID v4.");
  if (input.expectedStateVersion !== null && (!Number.isSafeInteger(input.expectedStateVersion) || input.expectedStateVersion < 1)) {
    throw new StoreValidationError("expectedStateVersion is invalid.");
  }
  if (typeof input.agreementVersion !== "string" || !VERSION.test(input.agreementVersion)) throw new StoreValidationError("agreementVersion is invalid.");
  if (input.accepted !== true) throw new StoreValidationError("The NIHO support consent must be accepted.");
  if (input.acceptanceMode !== undefined && input.acceptanceMode !== "INSTANT" && input.acceptanceMode !== "APPROVAL") {
    throw new StoreValidationError("acceptanceMode is invalid.");
  }
  validateNihoSupportSeller(input.seller);
}

export class ProviderNihoSupportSales {
  readonly #pool: Pool;
  constructor(pool: Pool) { this.#pool = pool; }

  async choose(actor: HostActor, productId: string, input: NihoSupportChoiceInput): Promise<NihoSupportChoice> {
    assertStoreIdentifier(productId, "productId");
    validateInput(input);
    const { seller } = input;
    return withTransaction(this.#pool, async (client) => {
      await lockProviderInventory(client, actor.providerId);
      await requireHostAccountOwner(client, actor);
      const product = await client.query<DbRow>(
        "SELECT version,seller_niho_account_ref FROM experience_products WHERE provider_id=$1 AND id=$2 FOR UPDATE",
        [actor.providerId, productId],
      );
      if (!product.rows[0]) throw new StoreNotFoundError("product");

      // The same command again: its revision is already there. The result is the current state, if that is still this revision.
      const prior = await client.query<DbRow>(
        `SELECT revision,agreement_version,agreement_confirmed_by,plan,charge_mode,acceptance_mode FROM experience_product_sales_plan_versions
          WHERE provider_id=$1 AND product_id=$2 AND owner_switch_command_id=$3::uuid`,
        [actor.providerId, productId, input.commandId],
      );
      if (prior.rows[0]) {
        if (prior.rows[0].plan !== "NIHO_SUPPORT_15" || prior.rows[0].charge_mode !== "PLATFORM"
          || prior.rows[0].agreement_version !== input.agreementVersion || prior.rows[0].agreement_confirmed_by !== actor.actorId
          || (input.acceptanceMode !== undefined && prior.rows[0].acceptance_mode !== input.acceptanceMode)) {
          throw new StoreConflictError("The command was already used.");
        }
        const state = await readSalesPlanState(client, actor.providerId, productId);
        if (!state || state.current.revision !== Number(prior.rows[0].revision)) throw new StoreConflictError("The command was superseded; read the product again.");
        return { state, productVersion: Number(product.rows[0].version), replayed: true };
      }

      const state = await readSalesPlanState(client, actor.providerId, productId, true);
      if ((state?.version ?? null) !== input.expectedStateVersion) throw new StoreConflictError("Sales plan version mismatch.");
      if (state !== null) {
        // Only the same plan again (a new consent version or seller terms). Another plan is not switched to here: that needs the old
        // plan's Checkouts closed first (the sales-plan switch), which this choice does not do.
        if (state.current.plan !== "NIHO_SUPPORT_15" || state.current.chargeMode !== "PLATFORM") {
          throw new StoreConflictError("This product is sold on another plan and cannot move to the NIHO support plan.");
        }
        if (state.phase !== "ACTIVE") throw new StoreConflictError("A sales plan switch is in progress.");
        if (input.acceptanceMode !== undefined && input.acceptanceMode !== state.current.acceptanceMode) {
          throw new StoreConflictError("Changing the acceptance mode requires a reconciled sales-plan transition.");
        }
        const selling = await client.query(
          `SELECT 1 FROM experience_product_publication_states
            WHERE provider_id=$1 AND product_id=$2 AND booking_publication_id IS NOT NULL AND self_stopped_at IS NULL
              AND operations_suspended_at IS NULL AND owner_resume_required=false`, [actor.providerId, productId],
        );
        if ((selling.rowCount ?? 0) > 0) throw new StoreConflictError("Stop taking bookings before choosing the NIHO support plan again.");
      } else if (product.rows[0].seller_niho_account_ref !== null) {
        if (input.allowLegacyDirectCutover !== true) throw new StoreConflictError("This product already has a seller.");
        await assertLegacyDirectCutoverReady(client, actor.providerId, productId);
      }

      const publicProfile = await client.query<DbRow>(
        "SELECT version FROM experience_provider_public_profiles WHERE provider_id=$1 FOR SHARE", [actor.providerId],
      );
      if (!publicProfile.rows[0]) throw new StoreConflictError("The public provider profile is missing.");

      const nowUtc = (await client.query<{ now: Date }>("SELECT clock_timestamp() AS now")).rows[0]!.now.toISOString();
      const revision = state === null ? 1 : state.current.revision + 1;
      const acceptanceMode = input.acceptanceMode ?? state?.current.acceptanceMode ?? "INSTANT";
      await client.query(
        `INSERT INTO experience_product_sales_plan_versions
           (provider_id,product_id,revision,plan,charge_mode,provider_public_profile_version,seller_display_name,seller_disclosure_url,
            seller_niho_account_ref,stripe_account_ref,fee_basis_points,agreement_version,agreement_confirmed_by,agreement_confirmed_at,
            agreement_confirmation_method,owner_switch_command_id,acceptance_mode)
         VALUES ($1,$2,$3,'NIHO_SUPPORT_15','PLATFORM',$4,$5,$6,$7,$8,1500,$9,$10,$11,'OWNER_WEB',$12::uuid,$13)`,
        [actor.providerId, productId, revision, publicProfile.rows[0].version, seller.legalName, seller.disclosureUrl, seller.sellerRef,
          seller.platformAccountId, input.agreementVersion, actor.actorId, nowUtc, input.commandId, acceptanceMode],
      );
      if (state === null) {
        await client.query(
          "INSERT INTO experience_product_sales_plan_states (provider_id,product_id,current_revision) VALUES ($1,$2,$3)",
          [actor.providerId, productId, revision],
        );
      } else {
        const moved = await client.query(
          `UPDATE experience_product_sales_plan_states SET current_revision=$3,version=version+1,updated_at=clock_timestamp()
            WHERE provider_id=$1 AND product_id=$2 AND version=$4`,
          [actor.providerId, productId, revision, state.version],
        );
        if (moved.rowCount !== 1) throw new StoreConflictError("Sales plan version mismatch.");
      }
      const updated = await client.query<DbRow>(
        `UPDATE experience_products SET seller_niho_account_ref=$3,stripe_connect_account_ref=$4,seller_display_name=$5,
            version=version+1,updated_at=clock_timestamp() WHERE provider_id=$1 AND id=$2 RETURNING version`,
        [actor.providerId, productId, seller.sellerRef, seller.platformAccountId, seller.legalName],
      );
      return { state: (await readSalesPlanState(client, actor.providerId, productId))!, productVersion: Number(updated.rows[0]!.version), replayed: false };
    });
  }
}
