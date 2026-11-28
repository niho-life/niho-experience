import type { Pool, PoolClient } from "pg";
import { StoreAccessDeniedError, StoreConflictError, StoreNotFoundError, StoreValidationError } from "./errors.ts";
import { assertSelfRegistrationPublicName } from "./provider-public-name.ts";
import { withTransaction } from "./transaction.ts";
import { assertStoreIdentifier } from "./validation.ts";

export const PROVIDER_PUBLIC_NAME_CONSENT_VERSION = "provider-public-profile-v1";

export interface HostPublicNameActor {
  readonly providerId: string;
  readonly hostAccountId: string;
}

export interface HostPublicNameState {
  readonly publicDisplayName: string;
  readonly publicDisplayNameEn: string | null;
  readonly version: number;
}

export interface SaveHostPublicNameInput {
  readonly publicDisplayName: string;
  readonly publicDisplayNameEn: string | null;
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
  assertSelfRegistrationPublicName(input.publicDisplayName, "publicDisplayName");
  if (input.publicDisplayNameEn !== null) assertSelfRegistrationPublicName(input.publicDisplayNameEn, "publicDisplayNameEn");
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) throw new StoreValidationError("expectedVersion is invalid.");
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

function state(row: DbRow): HostPublicNameState {
  return {
    publicDisplayName: String(row.public_display_name),
    publicDisplayNameEn: typeof row.public_display_name_en === "string" ? row.public_display_name_en : null,
    version: Number(row.version),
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
        `SELECT public_display_name,public_display_name_en,version
           FROM experience_provider_public_profiles WHERE provider_id=$1 FOR SHARE`,
        [actor.providerId],
      );
      if (!result.rows[0]) throw new StoreNotFoundError("provider public profile");
      return state(result.rows[0]);
    });
  }

  async save(actor: HostPublicNameActor, input: SaveHostPublicNameInput): Promise<HostPublicNameState> {
    validateActor(actor);
    validateInput(input);
    return withTransaction(this.#pool, async (client) => {
      await assertCurrentOwner(client, actor);
      const result = await client.query<DbRow>(
        `UPDATE experience_provider_public_profiles
            SET public_display_name=$2,public_display_name_en=$3,
                consent_version=$4,consented_at=clock_timestamp(),consented_by_admin_actor_id=NULL,
                consent_source='OWNER',consented_by_host_account_id=$5,
                version=version+1,updated_at=clock_timestamp()
          WHERE provider_id=$1 AND version=$6
          RETURNING public_display_name,public_display_name_en,version`,
        [actor.providerId, input.publicDisplayName, input.publicDisplayNameEn, input.consentVersion, actor.hostAccountId, input.expectedVersion],
      );
      if (!result.rows[0]) {
        const profile = await client.query("SELECT 1 FROM experience_provider_public_profiles WHERE provider_id=$1", [actor.providerId]);
        if (!profile.rows[0]) throw new StoreNotFoundError("provider public profile");
        throw new StoreConflictError("Provider public profile version mismatch.");
      }
      return state(result.rows[0]);
    });
  }
}
