import type { Pool, PoolClient } from "pg";
import { StoreAccessDeniedError, StoreValidationError } from "./errors.ts";
import { calendarMembershipRole } from "./product-calendar-authorization.ts";
import type { DbRow } from "./rows.ts";
import { withTransaction } from "./transaction.ts";
import type { HostActor } from "./types.ts";
import { assertStoreIdentifier } from "./validation.ts";

export interface StandaloneTranslationSetting {
  readonly enabled: boolean;
}

/** A current OWNER, not capped below OWNER by NIHO and not a product operator. */
async function requireOwner(client: PoolClient, actor: HostActor): Promise<void> {
  assertStoreIdentifier(actor.providerId, "actor.providerId");
  assertStoreIdentifier(actor.actorId, "actor.actorId");
  if (await calendarMembershipRole(client, actor, ["OWNER"]) !== "OWNER") throw new StoreAccessDeniedError();
}

/** Provider-wide opt-in for reservation-free interpreting (#758). */
export class ProviderStandaloneTranslationSettings {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  /** Existing providers have no row and start with the setting off. Only the current OWNER may read it. */
  async get(actor: HostActor): Promise<StandaloneTranslationSetting> {
    return withTransaction(this.#pool, async (client) => {
      await requireOwner(client, actor);
      const result = await client.query<DbRow>(
        "SELECT enabled FROM provider_standalone_translation_settings WHERE provider_id=$1",
        [actor.providerId],
      );
      return { enabled: result.rows[0]?.enabled === true };
    });
  }

  /** Saves the setting for this provider after checking its current OWNER membership in the same transaction. */
  async update(actor: HostActor, enabled: boolean): Promise<StandaloneTranslationSetting> {
    if (typeof enabled !== "boolean") throw new StoreValidationError("enabled must be true or false.");
    return withTransaction(this.#pool, async (client) => {
      await requireOwner(client, actor);
      await client.query(
        `INSERT INTO provider_standalone_translation_settings (provider_id, enabled, updated_by_actor_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (provider_id) DO UPDATE
            SET enabled = EXCLUDED.enabled,
                updated_by_actor_id = EXCLUDED.updated_by_actor_id,
                updated_at = clock_timestamp()`,
        [actor.providerId, enabled, actor.actorId],
      );
      return { enabled };
    });
  }
}
