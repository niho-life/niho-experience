import type { Pool, PoolClient } from "pg";
import { StoreAccessDeniedError, StoreConflictError, StoreValidationError } from "./errors.ts";
import { assertSelfRegistrationPublicName, isProviderPublicName, ProviderPublicNameError } from "./provider-public-name.ts";
import { withTransaction } from "./transaction.ts";
import { assertStoreIdentifier } from "./validation.ts";

export const PROVIDER_PUBLIC_NAME_CONSENT_VERSION = "provider-public-profile-v1";

export interface HostPublicNameActor {
  readonly providerId: string;
  readonly hostAccountId: string;
}

type ProviderKind = "PERSON" | "BUSINESS";

export interface HostPublicNameState {
  readonly publicDisplayName: string | null;
  readonly publicDisplayNameEn: string | null;
  readonly providerKind: ProviderKind | null;
  /** Zero until the first save. */
  readonly version: number;
}

export interface SaveHostPublicNameInput {
  readonly publicDisplayName: string;
  readonly publicDisplayNameEn: string | null;
  readonly providerKind?: ProviderKind;
  readonly expectedVersion: number;
  readonly consentVersion: string;
}

type DbRow = Record<string, unknown>;

function validateActor(actor: HostPublicNameActor): void {
  assertStoreIdentifier(actor.providerId, "providerId");
  if (typeof actor.hostAccountId !== "string" || !/^hst_[0-9a-f]{32}$/.test(actor.hostAccountId)) {
    throw new StoreValidationError("hostAccountId must be an Experience host account ID.");
  }
}

function validateInput(input: SaveHostPublicNameInput): void {
  if (input.providerKind !== undefined && input.providerKind !== "PERSON" && input.providerKind !== "BUSINESS") throw new StoreValidationError("providerKind is invalid.");
  if (input.expectedVersion === 0 && input.providerKind === undefined) throw new StoreValidationError("providerKind is required for a new profile.");
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) throw new StoreValidationError("expectedVersion is invalid.");
  if (input.consentVersion !== PROVIDER_PUBLIC_NAME_CONSENT_VERSION) throw new StoreValidationError("consentVersion is invalid.");
}

async function assertCurrentOwner(client: PoolClient, actor: HostPublicNameActor): Promise<void> {
  const found = await client.query(
    `SELECT 1 FROM provider_memberships
      WHERE provider_id=$1 AND member_identity_id=$2 AND role='OWNER' AND active=true
      FOR SHARE`,
    [actor.providerId, actor.hostAccountId],
  );
  if (!found.rows[0]) throw new StoreAccessDeniedError();
}

function state(row: DbRow | undefined): HostPublicNameState {
  return {
    publicDisplayName: typeof row?.public_display_name === "string" ? row.public_display_name : null,
    publicDisplayNameEn: typeof row?.public_display_name_en === "string" ? row.public_display_name_en : null,
    providerKind: row?.provider_kind === "PERSON" || row?.provider_kind === "BUSINESS" ? row.provider_kind : null,
    version: row ? Number(row.version) : 0,
  };
}

/**
 * The name the host is registered under (the host's seller profile), trimmed, as the page shows it while there is no public profile yet; null when it
 * has none. It is written only by NIHO's own operations scripts (SiteSaleRegistration, host-seller-provisioning: operator-only, no runtime write grant) and, for a host
 * with its own Stripe account, copied from the public profile (direct-sellers.ts: PUBLIC_PROFILE_MISSING without one): a host cannot put a name there that skipped the
 * reserved-word check. The host's id, which the page falls back on when there is no name, is not a name and is never compared.
 */
async function registeredName(client: PoolClient, providerId: string): Promise<string | null> {
  const found = await client.query<DbRow>(
    "SELECT nullif(btrim(provider_display_name),'') AS name FROM experience_host_seller_profiles WHERE provider_id=$1",
    [providerId],
  );
  const name = found.rows[0]?.name;
  return typeof name === "string" ? name : null;
}

/** OWNER-edited public host names. The legal seller name and publication snapshots are separate. */
export class ProviderPublicNameRepository {
  readonly #pool: Pool;
  constructor(pool: Pool) { this.#pool = pool; }

  async get(actor: HostPublicNameActor): Promise<HostPublicNameState> {
    validateActor(actor);
    return withTransaction(this.#pool, async (client) => {
      await assertCurrentOwner(client, actor);
      const result = await client.query<DbRow>(
        `SELECT public_display_name,public_display_name_en,provider_kind,version
           FROM experience_provider_public_profiles WHERE provider_id=$1 FOR SHARE`,
        [actor.providerId],
      );
      return state(result.rows[0]);
    });
  }

  async save(actor: HostPublicNameActor, input: SaveHostPublicNameInput): Promise<HostPublicNameState> {
    validateActor(actor);
    validateInput(input);
    return withTransaction(this.#pool, async (client) => {
      await assertCurrentOwner(client, actor);
      const locked = await client.query<DbRow>(
        `SELECT public_display_name,public_display_name_en,provider_kind,version
           FROM experience_provider_public_profiles WHERE provider_id=$1 FOR UPDATE`,
        [actor.providerId],
      );
      const current = state(locked.rows[0]);
      if (current.version !== input.expectedVersion) throw new StoreConflictError("Provider public profile version mismatch.");
      // Existing Admin-approved names can be kept while the OWNER edits another field. Until the first save there is no profile row to
      // compare with, and the page shows the registered name: that one, as the server holds it (never what the browser says it is), is kept the same way (#911).
      const registered = current.version === 0 ? await registeredName(client, actor.providerId) : null;
      const kept = (value: string, saved: string | null) => value === saved || (registered !== null && value === registered);
      if (!kept(input.publicDisplayName, current.publicDisplayName)) assertSelfRegistrationPublicName(input.publicDisplayName, "publicDisplayName");
      else if (current.version === 0 && !isProviderPublicName(input.publicDisplayName)) {
        throw new ProviderPublicNameError("PUBLIC_NAME_INVALID", "publicDisplayName", "publicDisplayName is not a valid public name.");
      }
      if (input.publicDisplayNameEn !== null && !kept(input.publicDisplayNameEn, current.publicDisplayNameEn)) {
        assertSelfRegistrationPublicName(input.publicDisplayNameEn, "publicDisplayNameEn");
      } else if (input.publicDisplayNameEn !== null && current.version === 0 && !isProviderPublicName(input.publicDisplayNameEn)) {
        throw new ProviderPublicNameError("PUBLIC_NAME_INVALID", "publicDisplayNameEn", "publicDisplayNameEn is not a valid public name.");
      }
      const values = [
        actor.providerId, input.publicDisplayName, input.publicDisplayNameEn, input.providerKind ?? current.providerKind,
        input.consentVersion, actor.hostAccountId,
      ];
      const result = current.version === 0
        ? await client.query<DbRow>(
          `INSERT INTO experience_provider_public_profiles
             (provider_id,public_display_name,public_display_name_en,provider_kind,consent_version,consented_at,
              consent_source,consented_by_host_account_id)
           VALUES ($1,$2,$3,$4,$5,clock_timestamp(),'OWNER',$6)
           ON CONFLICT (provider_id) DO NOTHING
           RETURNING public_display_name,public_display_name_en,provider_kind,version`,
          values,
        )
        : await client.query<DbRow>(
          `UPDATE experience_provider_public_profiles
              SET public_display_name=$2,public_display_name_en=$3,provider_kind=$4,
                  consent_version=$5,consented_at=clock_timestamp(),consented_by_admin_actor_id=NULL,
                  consent_source='OWNER',consented_by_host_account_id=$6,
                  version=version+1,updated_at=clock_timestamp()
            WHERE provider_id=$1
            RETURNING public_display_name,public_display_name_en,provider_kind,version`,
          values,
        );
      if (!result.rows[0]) throw new StoreConflictError("Provider public profile version mismatch.");
      return state(result.rows[0]);
    });
  }
}
