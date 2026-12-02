import "server-only";
import { GoogleAuth } from "google-auth-library";
import { config } from "@/lib/config";
import { verifyGoogleServiceIdentity } from "@/lib/google-service-identity";
import { searchConsoleJobAudience, searchConsoleProperty } from "@/lib/search-console-runtime";
import { notConnectedDetail, runSearchConsoleImport, searchAnalyticsRowsOf, type SearchAnalyticsAnswer, type SearchAnalyticsQuery } from "./search-console-import";
import { searchConsoleRepository } from "./store-server";

/*
 * POST /internal/search-console/v1/run（#950）。Cloud Scheduler が毎日1回、Experience の job 用サービスアカウントの OIDC token で呼ぶ。
 * Search Console へは、この Cloud Run サービス自身のアカウント（本番は experience-runtime）として、鍵なしで読む（メタデータサーバーの
 * access token、スコープ webmasters.readonly）。オーナーが Search Console にそのアカウントを「制限付き」で足すまでは、403 を
 * 「まだつながっていません」として成功で終える。
 */

const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const TIMEOUT_MS = 30_000;

function internalJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow" } });
}

let auth: GoogleAuth | null = null;
async function accessToken(): Promise<string | null> {
  try {
    auth ??= new GoogleAuth({ scopes: [SCOPE] });
    const client = await auth.getClient();
    const { token } = await client.getAccessToken();
    return token ?? null;
  } catch {
    return null;
  }
}

/** Search Analytics API（searchanalytics.query）。答えを、行・つながっていない・答えが得られない、の3つに分ける。 */
export function searchAnalyticsQuery(property: string, token: string, fetcher: typeof fetch = fetch): SearchAnalyticsQuery {
  const url = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`;
  return async (body): Promise<SearchAnalyticsAnswer> => {
    let response: Response;
    try {
      response = await fetcher(url, {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store",
      });
    } catch {
      return { kind: "failed", detail: "UNAVAILABLE" };
    }
    const text = await response.text().catch(() => "");
    if (response.status === 403 || response.status === 404) return { kind: "not_connected", detail: notConnectedDetail(text) };
    if (!response.ok) return { kind: "failed", detail: "UNAVAILABLE" };
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { return { kind: "failed", detail: "INVALID_RESPONSE" }; }
    const rows = searchAnalyticsRowsOf(parsed);
    return rows ? { kind: "rows", rows } : { kind: "failed", detail: "INVALID_RESPONSE" };
  };
}

export async function searchConsoleJobResponse(request: Pick<Request, "headers">): Promise<Response> {
  if (!config.searchConsoleJobEnabled) return internalJson({ error: "not_found" }, 404);
  const origin = new URL(config.siteUrl).origin;
  const audience = searchConsoleJobAudience(origin);
  if (config.searchConsoleJobAudience !== audience) return internalJson({ error: "not_found" }, 404);
  const identity = await verifyGoogleServiceIdentity(request, { audience, serviceAccountEmail: config.searchConsoleJobServiceAccountEmail });
  if (!identity.ok) return identity.kind === "outage"
    ? internalJson({ error: "identity_verification_unavailable" }, 503)
    : internalJson({ error: "invalid_identity" }, 401);
  const repository = searchConsoleRepository();
  if (!repository) return internalJson({ error: "unavailable" }, 503);
  const property = searchConsoleProperty(origin);
  try {
    const token = await accessToken();
    const query: SearchAnalyticsQuery = token ? searchAnalyticsQuery(property, token) : async () => ({ kind: "failed", detail: "UNAVAILABLE" });
    const outcome = await runSearchConsoleImport({
      repository, query, property, now: new Date(),
      // One line a day at most, with the reason only (never a token, a page or a search word).
      log: (event, detail) => (event === "search_console_not_connected" ? console.info : console.warn)(JSON.stringify({ event, detail, property })),
    });
    if (outcome.status === "failed") return internalJson(outcome, 503);
    return internalJson(outcome);
  } catch (error) {
    console.error(JSON.stringify({ event: "search_console_import_error", error: error instanceof Error ? error.name : typeof error }));
    return internalJson({ error: "search_console_import_unavailable" }, 503);
  }
}
