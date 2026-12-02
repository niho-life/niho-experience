import { hostPageContext } from "@/host/data";
import { config } from "@/lib/config";
import { resolveCalendarContext } from "@/lib/experience/calendar-actor";
import { loadHostBadges } from "@/host/badges-server";

const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

export async function GET(request: Request): Promise<Response> {
  if (!config.hostConsoleEnabled) return Response.json({ error: "not_found" }, { status: 404, headers });
  const url = new URL(request.url);
  if (url.searchParams.getAll("providerId").length > 1) return Response.json({ error: "not_found" }, { status: 404, headers });
  const providerId = url.searchParams.get("providerId") ?? undefined;
  const context = await hostPageContext({ providerId }, { chosen: false });
  if (!context) return Response.json({ error: "unauthorized" }, { status: 401, headers });
  if (context.providerNotFound) return Response.json({ error: "not_found" }, { status: 404, headers });
  const choice = await resolveCalendarContext({ providerId }, { chosen: false });
  if (!context.provider || choice?.choice?.kind !== "MEMBER" || choice.choice.id !== context.provider.id) {
    return Response.json({ error: "not_found" }, { status: 404, headers });
  }
  return Response.json(await loadHostBadges(context.provider), { headers });
}
