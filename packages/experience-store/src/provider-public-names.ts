import type { Pool, PoolClient } from "pg";
import { StoreAccessDeniedError, StoreConflictError, StoreValidationError } from "./errors.ts";
import { assertSelfRegistrationPublicName } from "./provider-public-name.ts";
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
      // Existing Admin-approved names can be kept while the OWNER edits another field.
      if (input.publicDisplayName !== current.publicDisplayName) assertSelfRegistrationPublicName(input.publicDisplayName, "publicDisplayName");
      if (input.publicDisplayNameEn !== null && input.publicDisplayNameEn !== current.publicDisplayNameEn) {
        assertSelfRegistrationPublicName(input.publicDisplayNameEn, "publicDisplayNameEn");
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
