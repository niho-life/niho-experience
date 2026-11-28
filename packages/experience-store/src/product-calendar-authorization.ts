import type { Pool, PoolClient } from "pg";
import { StoreAccessDeniedError } from "./errors.ts";
import { isHostAccountId } from "./host-accounts.ts";
import type { DbRow } from "./rows.ts";
import type { CalendarAccess, HostActor, MembershipRole } from "./types.ts";
import { assertStoreIdentifier } from "./validation.ts";

type Queryable = Pool | PoolClient;

function validate(actor: HostActor, productId: string): void {
  assertStoreIdentifier(actor.providerId, "actor.providerId");
  assertStoreIdentifier(actor.actorId, "actor.actorId");
  assertStoreIdentifier(productId, "productId");
}

/**
 * Product calendar access is deliberately separate from provider-wide membership.
 * In a mutation this runs after the provider inventory mutex and before command replay.
 */
export async function requireProductCalendarAccess(
  client: Queryable,
  actor: HostActor,
  productId: string,
  allowedMembershipRoles: readonly MembershipRole[],
): Promise<CalendarAccess> {
  validate(actor, productId);
  const role = await calendarMembershipRole(client, actor, allowedMembershipRoles);
  if (role) return { basis: "MEMBER", role };
  const grant = await client.query<DbRow>(
    `SELECT version,assignment_label FROM product_operator_grants
      WHERE provider_id=$1 AND product_id=$3 AND operator_identity_id=$2 AND active=true
        AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR SHARE`,
    [actor.providerId, actor.actorId, productId],
  );
  if (!grant.rows[0]) throw new StoreAccessDeniedError();
  return { basis: "OPERATOR", version: Number(grant.rows[0].version), assignmentLabel: String(grant.rows[0].assignment_label) };
}

export function effectiveCalendarRole(actor: HostActor, localRole: MembershipRole): MembershipRole | null {
  if (actor.calendarScope === "OPERATOR") return null;
  const rank = { VIEWER: 1, EDITOR: 2, COHOST: 2, OWNER: 3 };
  const ceiling = actor.calendarRoleCeiling;
  return ceiling && rank[ceiling] < rank[localRole] ? ceiling : localRole;
}

/** A current server-side product ceiling always suppresses stale provider membership. */
export async function calendarMembershipRole(client: Queryable, actor: HostActor, allowedRoles: readonly MembershipRole[] = ["OWNER", "COHOST", "EDITOR", "VIEWER"]): Promise<MembershipRole | null> {
  if (actor.calendarScope === "OPERATOR") return null;
  const nativeAccount = isHostAccountId(actor.actorId);
  const result = await client.query<DbRow>(
    `SELECT m.role FROM provider_memberships m
       ${nativeAccount ? "JOIN host_accounts a ON a.id=m.member_identity_id AND a.status='ACTIVE'" : ""}
      WHERE m.provider_id=$1 AND m.member_identity_id=$2
        AND m.active=true AND m.role=ANY($3::text[])
      FOR SHARE OF m${nativeAccount ? ",a" : ""}`,
    [actor.providerId, actor.actorId, allowedRoles],
  );
  const role = result.rows[0] ? effectiveCalendarRole(actor, String(result.rows[0].role) as MembershipRole) : null;
  return role && allowedRoles.includes(role) ? role : null;
}

export async function listCalendarProductsForActor(client: Queryable, actor: HostActor, includeArchived = false): Promise<readonly { id: string; publicTitle: string; sellerDisplayName: string; access: CalendarAccess }[]> {
  assertStoreIdentifier(actor.providerId, "actor.providerId");
  assertStoreIdentifier(actor.actorId, "actor.actorId");
  const result = await client.query<DbRow>(
    `SELECT p.id,p.public_title,p.seller_display_name,m.role,g.version AS grant_version,g.assignment_label
       FROM experience_products p
       LEFT JOIN provider_memberships m ON m.provider_id=p.provider_id AND m.member_identity_id=$2 AND m.active=true AND $3::boolean
         AND (m.member_identity_id !~ '^hst_[0-9a-f]{32}$' OR EXISTS (SELECT 1 FROM host_accounts a WHERE a.id=m.member_identity_id AND a.status='ACTIVE'))
       LEFT JOIN product_operator_grants g ON g.provider_id=p.provider_id AND g.product_id=p.id
         AND g.operator_identity_id=$2 AND g.active=true AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
      WHERE p.provider_id=$1 AND (p.status<>'ARCHIVED' OR $4::boolean) AND (m.provider_id IS NOT NULL OR g.provider_id IS NOT NULL)
      ORDER BY p.public_title COLLATE "C",p.id COLLATE "C" LIMIT 200`,
    [actor.providerId, actor.actorId, actor.calendarScope !== "OPERATOR", includeArchived],
  );
  return result.rows.map((row) => ({
    id: String(row.id), publicTitle: String(row.public_title), sellerDisplayName: String(row.seller_display_name ?? ""),
    access: row.role ? { basis: "MEMBER", role: effectiveCalendarRole(actor, String(row.role) as MembershipRole)! }
      : { basis: "OPERATOR", version: Number(row.grant_version), assignmentLabel: String(row.assignment_label) },
  }));
}
