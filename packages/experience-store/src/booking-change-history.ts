import { StoreError } from "./errors.ts";
import { isoValue, type DbRow } from "./rows.ts";

/** Dates only, with the actor's role. The command's ID and the actor's identity stay in the store. */
export interface BookingChangeHistoryEntry {
  readonly changedBy: "GUEST" | "HOST" | "SUPPORT";
  readonly fromStartUtc: string;
  readonly toStartUtc: string;
  readonly occurredAtUtc: string;
}

/** For an already scoped bookings row (alias b). The snapshots and the history come from the same read. */
export const BOOKING_CHANGE_HISTORY_COLUMN = `(
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'changedBy', ch.changed_by,
    'fromStartUtc', ch.from_snapshot->>'startUtc',
    'toStartUtc', ch.to_snapshot->>'startUtc',
    'occurredAtUtc', ch.created_at
  ) ORDER BY ch.change_number), '[]'::jsonb)
    FROM booking_changes ch
   WHERE ch.provider_id = b.provider_id AND ch.booking_id = b.id
) AS booking_change_history`;

export function bookingChangeHistoryFromRow(row: DbRow): BookingChangeHistoryEntry[] {
  if (!Array.isArray(row.booking_change_history)) throw new StoreError("Database returned invalid booking change history.");
  return row.booking_change_history.map((entry: DbRow) => {
    const { changedBy } = entry;
    if (changedBy !== "GUEST" && changedBy !== "HOST" && changedBy !== "SUPPORT") {
      throw new StoreError("Database returned an invalid booking change actor.");
    }
    return {
      changedBy,
      fromStartUtc: isoValue(entry, "fromStartUtc"),
      toStartUtc: isoValue(entry, "toStartUtc"),
      occurredAtUtc: isoValue(entry, "occurredAtUtc"),
    };
  });
}
