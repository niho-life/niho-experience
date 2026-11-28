import { bookingEmpty } from "@/lib/experience/booking-access-http";
import { operatorBookingChange, operatorBookingChangesEnabled } from "@/lib/experience/operator-booking-change";
import { publicationHostBoundary, publicationHostMutationAllowed } from "@/lib/experience/publication-host-boundary";
import { requestedProviderId } from "@/lib/experience/provider-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  if (!operatorBookingChangesEnabled()) return bookingEmpty(404);
  if (!publicationHostMutationAllowed(request)) return bookingEmpty(403);
  const provider = requestedProviderId(request, { code: "INVALID_INPUT", status: 400 });
  if (!provider.ok) return provider.response;
  const boundary = await publicationHostBoundary("OWNER", { providerId: provider.providerId, sales: "none" });
  if (!boundary.ok) return boundary.response;
  return operatorBookingChange(request, { kind: "host", actor: boundary.value.actor });
}
