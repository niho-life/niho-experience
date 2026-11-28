import "server-only";
import { StoreAccessDeniedError, StoreConflictError, StoreNotFoundError, StoreValidationError, type HostActor, type SupportActor } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { bookingChangesEnabled, bookingEmpty, bookingJson, publicBookingIdOrNull, readBookingAccessBody } from "./booking-access-http";
import { bookingChanges } from "./store-server";

type Operator = { readonly kind: "host"; readonly actor: HostActor } | { readonly kind: "support"; readonly actor: SupportActor };

export function operatorBookingChangesEnabled(): boolean {
  return config.nihoSupportSalesEnabled && bookingChangesEnabled();
}

/** The route supplies the authenticated actor. The body names only the booking and what its operator saw. */
export async function operatorBookingChange(request: Request, operator: Operator): Promise<Response> {
  const body = await readBookingAccessBody(request);
  if (!body.ok) return body.response;
  const { action, publicBookingId, commandId, toDate, shownFromStartUtc, shownToStartUtc, shownNewDeadlineUtc } = body.value;
  const bookingId = publicBookingIdOrNull(publicBookingId);
  if (!bookingId || (action !== "OPTIONS" && action !== "CHANGE")) return bookingEmpty(400);
  const changes = bookingChanges();
  if (!changes) return bookingEmpty(503);

  try {
    if (action === "OPTIONS") {
      if (Object.keys(body.value).length !== 2) return bookingEmpty(400);
      const found = operator.kind === "host"
        ? await changes.listChangeOptionsAsHost(operator.actor, bookingId)
        : await changes.listChangeOptionsAsSupport(operator.actor, bookingId);
      return found ? bookingJson(200, found) : bookingEmpty(404);
    }
    if (Object.keys(body.value).length !== 7 || typeof commandId !== "string" || typeof toDate !== "string"
      || typeof shownFromStartUtc !== "string" || typeof shownToStartUtc !== "string" || typeof shownNewDeadlineUtc !== "string") {
      return bookingEmpty(400);
    }
    const input = { commandId, toDate, shownFromStartUtc, shownToStartUtc, shownNewDeadlineUtc };
    const changed = operator.kind === "host"
      ? await changes.changeAsHost(operator.actor, bookingId, input)
      : await changes.changeAsSupport(operator.actor, bookingId, input);
    return changed ? bookingJson(200, { outcome: changed.outcome }) : bookingEmpty(404);
  } catch (error) {
    if (error instanceof StoreValidationError) return bookingEmpty(400);
    if (error instanceof StoreConflictError) return bookingEmpty(409);
    if (error instanceof StoreNotFoundError || error instanceof StoreAccessDeniedError) return bookingEmpty(404);
    console.error("Experience operator booking change failed", { error: error instanceof Error ? error.name : typeof error });
    return bookingEmpty(503);
  }
}
