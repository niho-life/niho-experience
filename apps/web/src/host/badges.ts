export interface HostBadges {
  readonly bookings: { readonly attention: boolean | null; readonly count: number | null };
  readonly messages: { readonly attention: boolean | null; readonly count: number | null };
  readonly menu: { readonly attention: boolean | null; readonly count: number | null };
  readonly appBadgeCount: number | null;
}

const mark = (value: unknown): { attention: boolean | null; count: number | null } | null => {
  if (!value || typeof value !== "object") return null;
  const item = value as { attention?: unknown; count?: unknown };
  if (!(typeof item.attention === "boolean" || item.attention === null)) return null;
  if (!(typeof item.count === "number" && Number.isSafeInteger(item.count) && item.count >= 0 || item.count === null)) return null;
  return { attention: item.attention, count: item.count };
};

/** Fail closed: malformed or failed reads never leave a stale dot on the dock. */
export function hostBadgesFrom(value: unknown): HostBadges | null {
  if (!value || typeof value !== "object") return null;
  const body = value as { bookings?: unknown; messages?: unknown; menu?: unknown; appBadgeCount?: unknown };
  const bookings = mark(body.bookings);
  const messages = mark(body.messages);
  const menu = mark(body.menu);
  const appBadgeCount = body.appBadgeCount;
  if (!bookings || !messages || !menu || !(typeof appBadgeCount === "number" && Number.isSafeInteger(appBadgeCount) && appBadgeCount >= 0 || appBadgeCount === null)) return null;
  return { bookings, messages, menu, appBadgeCount };
}
