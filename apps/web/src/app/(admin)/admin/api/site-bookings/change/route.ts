import { adminMutationAllowed, isAdminHttp, loadAdminHttpSession } from "@/lib/admin/server";
import { bookingEmpty } from "@/lib/experience/booking-access-http";
import { operatorBookingChange, operatorBookingChangesEnabled } from "@/lib/experience/operator-booking-change";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  if (!operatorBookingChangesEnabled() || !isAdminHttp()) return bookingEmpty(404);
  if (!adminMutationAllowed(request)) return bookingEmpty(403);
  const session = await loadAdminHttpSession();
  if (session.status !== "ok") return bookingEmpty(session.status === "error" ? 503 : 401);
  return operatorBookingChange(request, { kind: "support", actor: { nihoUserId: session.actor.id } });
}
