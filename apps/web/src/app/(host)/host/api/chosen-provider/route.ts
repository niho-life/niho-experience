import { NextResponse, type NextRequest } from "next/server";
import { config } from "@/lib/config";
import { resolveCalendarContext } from "@/lib/experience/calendar-actor";
import { readBoundedJson } from "@/lib/host/bounded-json";
import { HOST_PROVIDER_ASKED_COOKIE, HOST_PROVIDER_COOKIE, HOST_PROVIDER_PREVIOUS_COOKIE, hostProviderCookieOptions } from "@/lib/host/chosen-provider";
import { nihoIdOrNull } from "@/lib/host/providers";
import { mutationFromSameOrigin } from "@/lib/host/relay";
import { hostNotFound, noStoreJson, siteOrigin } from "@/lib/host/server";

/**
 * The host a console page opened, written back as the chosen one (#964). A link (`?providerId=`) only asks for a host; the page opens it
 * if this person may (or the one chosen before, or the first), and then says which here. Only a host the server checks now is kept: as
 * the chosen one and as the one before it (what a later link to a host this person cannot open falls back to), and the link's mark goes.
 */
export async function POST(request: NextRequest): Promise<Response> {
  if (!config.hostConsoleEnabled) return hostNotFound();
  if (!mutationFromSameOrigin("POST", request.headers, siteOrigin())) return noStoreJson({ error: "cross_site_request" }, 403);
  if (new URL(request.url).search) return noStoreJson({ error: "invalid_request" }, 400);
  const body = await readBoundedJson(request, 512);
  const value = body.ok && typeof body.value === "object" && body.value !== null && !Array.isArray(body.value) ? body.value as Record<string, unknown> : null;
  const providerId = value && Object.keys(value).length === 1 ? nihoIdOrNull(value.providerId) : null;
  if (!providerId) return noStoreJson({ error: "invalid_request" }, 400);
  // One of this person's hosts, or a host whose products they run: the same choices the console offers.
  const context = await resolveCalendarContext({ providerId }, { chosen: false });
  if (!context) return noStoreJson({ error: "signed_out" }, 401);
  if (context.providerNotFound || context.choice?.id !== providerId) return noStoreJson({ error: "not_found" }, 404);
  const response = new NextResponse(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
  response.cookies.set(HOST_PROVIDER_COOKIE, providerId, hostProviderCookieOptions());
  response.cookies.set(HOST_PROVIDER_PREVIOUS_COOKIE, providerId, hostProviderCookieOptions());
  response.cookies.set(HOST_PROVIDER_ASKED_COOKIE, "", hostProviderCookieOptions(0));
  return response;
}
