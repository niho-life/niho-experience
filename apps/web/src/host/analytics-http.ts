import "server-only";
import type { NextResponse } from "next/server";
import { shareLinkPlacement } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { resolveCalendarContext } from "@/lib/experience/calendar-actor";
import { mutationFromSameOrigin } from "@/lib/host/relay";
import { noStoreJson, siteOrigin } from "@/lib/host/server";
import { readBoundedJson } from "@/lib/read-bounded-json";
import { ANALYTICS_PRODUCT_ID } from "./analytics";
import { createHostShareLink, deleteHostShareLink } from "./analytics-server";
import { hostPageContext } from "./data";

/*
 * 分析タブの共有リンク（#946）：`POST /host/api/analytics/share-links?providerId=…`（作る）と
 * `DELETE /host/api/analytics/share-links/<印>?providerId=…`（消す）。このサイトの画面からだけ（Origin と Sec-Fetch-Site）、
 * そのホストの OWNER だけ（store も確かめる）。答えは no-store。読み取りは画面（サーバー）がする。
 */

const BODY_LIMIT = 2_048;
const PRODUCT_ID = ANALYTICS_PRODUCT_ID;
const LINK_ID = /^[a-z0-9]{6,16}$/;

/** このサイトからの、そのホストの OWNER の操作か。だめなら答え。 */
async function ownerProvider(request: Request) {
  if (!config.hostConsoleEnabled) return { response: noStoreJson({ error: "not_found" }, 404) };
  if (!mutationFromSameOrigin(request.method, request.headers, siteOrigin())) return { response: noStoreJson({ error: "cross_site_request" }, 403) };
  const url = new URL(request.url);
  const ids = url.searchParams.getAll("providerId");
  if (ids.length !== 1) return { response: noStoreJson({ error: "invalid_input" }, 400) };
  const providerId = ids[0]!;
  const context = await hostPageContext({ providerId }, { chosen: false });
  if (!context) return { response: noStoreJson({ error: "signed_out" }, 401) };
  const choice = await resolveCalendarContext({ providerId }, { chosen: false });
  if (context.providerNotFound || !context.provider || choice?.choice?.kind !== "MEMBER" || choice.choice.id !== context.provider.id) {
    return { response: noStoreJson({ error: "not_found" }, 404) };
  }
  if (context.provider.memberRole !== "OWNER") return { response: noStoreJson({ error: "forbidden" }, 403) };
  return { provider: context.provider };
}

export async function createShareLinkRequest(request: Request): Promise<NextResponse> {
  const owner = await ownerProvider(request);
  if (!owner.provider) return owner.response;
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return noStoreJson({ error: "invalid_input" }, 415);
  const body = await readBoundedJson(request, BODY_LIMIT, { fatalUtf8: true }).catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return noStoreJson({ error: "invalid_input" }, 400);
  const input = body as Record<string, unknown>;
  const keys = Object.keys(input).sort().join(",");
  const placement = shareLinkPlacement(input.placement);
  if (keys !== "locale,placement,productId" || typeof input.productId !== "string" || !PRODUCT_ID.test(input.productId)
    || (input.locale !== "en" && input.locale !== "ja") || !placement) {
    return noStoreJson({ error: "invalid_input" }, 422);
  }
  const result = await createHostShareLink(owner.provider, { productId: input.productId, placement, locale: input.locale });
  switch (result.status) {
    case "created": return noStoreJson({ link: result.link }, 201);
    case "not_public": return noStoreJson({ error: "not_public" }, 422);
    case "limit": return noStoreJson({ error: "limit" }, 409);
    case "forbidden": return noStoreJson({ error: "forbidden" }, 403);
    default: return noStoreJson({ error: "unavailable" }, 503);
  }
}

export async function deleteShareLinkRequest(request: Request, linkId: string): Promise<NextResponse> {
  const owner = await ownerProvider(request);
  if (!owner.provider) return owner.response;
  // リンクが無い 404（`link_not_found`）は、ホストを開けない 404（`not_found`）と分ける：画面は前者だけ「もうありません」と読む。
  if (!LINK_ID.test(linkId)) return noStoreJson({ error: "link_not_found" }, 404);
  const result = await deleteHostShareLink(owner.provider, linkId);
  if (result === "deleted") return noStoreJson({ deleted: true });
  if (result === "not_found") return noStoreJson({ error: "link_not_found" }, 404);
  if (result === "forbidden") return noStoreJson({ error: "forbidden" }, 403);
  return noStoreJson({ error: "unavailable" }, 503);
}
