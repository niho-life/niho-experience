import { NextResponse, type NextRequest } from "next/server";
import { config as appConfig } from "@/lib/config";
import { OPERATOR_ASSERTION_HEADER, gateOperatorRequest, operatorApiPath } from "@/lib/admin/operator-cli";
import { HOST_PROVIDER_ASKED_COOKIE, HOST_PROVIDER_ASKED_MAX_AGE, HOST_PROVIDER_COOKIE, HOST_PROVIDER_PREVIOUS_COOKIE, hostProviderCookieOptions, hostProviderLinkRedirect } from "@/lib/host/chosen-provider";
import { nihoIdOrNull } from "@/lib/host/providers";

const CANDIDATE_HOST = "(?:travel-candidate|experience(?:-stg)?-candidate)\\.niho\\.life";
const CANDIDATE_BOOKING_FORM = /^\/(?:ja\/|embed\/)?experiences\/[^/]+\/book(?:\/|$)/;
const candidateHost = new RegExp(`^${CANDIDATE_HOST}$`, "i");
const candidateHeaders = { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "private, no-store" };

function candidateResponse(request: NextRequest): NextResponse {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new NextResponse(null, { status: 405, headers: { ...candidateHeaders, Allow: "GET, HEAD" } });
  }
  const { pathname } = request.nextUrl;
  if (pathname === "/robots.txt") {
    return new NextResponse(request.method === "HEAD" ? null : "User-agent: *\nDisallow: /\n", {
      headers: { ...candidateHeaders, "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  if (pathname === "/indexnow-key.txt" || CANDIDATE_BOOKING_FORM.test(pathname)) {
    return new NextResponse(null, { status: 404, headers: candidateHeaders });
  }
  // Keep user-supplied CLI assertions out of handlers, including on candidate readbacks.
  const headers = new Headers(request.headers);
  headers.delete(OPERATOR_ASSERTION_HEADER);
  return NextResponse.next({ request: { headers }, headers: candidateHeaders });
}

const NO_STORE = { "Cache-Control": "private, no-store" };

/*
 * ホストの画面の `?providerId=`（#964）：古いリンク（メール・通知・招待・ログイン後の戻り・ブックマーク）とホストの切り替えが付けてくる。
 * 選んでいるホストを cookie に入れ、`providerId` だけを外した同じページへ移す。DB は見ない：開けるホストかは、そのページが確かめる。
 * 画面の中の移動（RSC の取得。ブラウザの `Sec-Fetch-Mode` が navigate でない）には、移さずに「ページとして開き直す」答え（204）を返す：
 * Next.js のルーターは、その URL をページとして開き直し、上の移し替えを通る。こうして、ホストが変わるときは、ヘッダーを含む画面全体が、そのホストで描き直される。
 */
function hostProviderLinkResponse(request: NextRequest): NextResponse | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const redirect = hostProviderLinkRedirect(request.nextUrl);
  if (!redirect) return null;
  // A client navigation's fetch (Next.js takes its own RSC marks off before the proxy, so the browser's Fetch Metadata says it is
  // not a page): no redirect to follow inside the fetch, but an answer that makes the router open the address as a page.
  const fetchMode = request.headers.get("sec-fetch-mode");
  if (fetchMode !== null && fetchMode !== "navigate") return new NextResponse(null, { status: 204, headers: NO_STORE });
  // The proxy takes an absolute address only; it is this request's own (`nextUrl`), with `providerId` taken out.
  const response = NextResponse.redirect(redirect.location, { status: 303, headers: NO_STORE });
  if (redirect.providerId) {
    // The choice so far stays as the one before: a link to a host this person cannot open does not lose it (the page opens it instead).
    const current = nihoIdOrNull(request.cookies.get(HOST_PROVIDER_COOKIE)?.value);
    if (current && current !== redirect.providerId) response.cookies.set(HOST_PROVIDER_PREVIOUS_COOKIE, current, hostProviderCookieOptions());
    response.cookies.set(HOST_PROVIDER_COOKIE, redirect.providerId, hostProviderCookieOptions());
  }
  if (redirect.asked) response.cookies.set(HOST_PROVIDER_ASKED_COOKIE, redirect.asked, hostProviderCookieOptions(HOST_PROVIDER_ASKED_MAX_AGE));
  return response;
}

/*
 * 運営の CLI (#576, docs/operator-cli.md): the one place that turns a Bearer Google ID token on /admin/api into the
 * admin's session for the route handlers. A value a client sends in OPERATOR_ASSERTION_HEADER is always dropped; only
 * the gate below sets it, sealed and good for a minute. Without the flag, or without a Bearer token, a request passes
 * unchanged (it is the cookie session's, as before).
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  if (candidateHost.test(request.headers.get("host")?.split(":", 1)[0] ?? "")) return candidateResponse(request);
  const hostLink = hostProviderLinkResponse(request);
  if (hostLink) return hostLink;

  const headers = new Headers(request.headers);
  headers.delete(OPERATOR_ASSERTION_HEADER);
  const bearer = /^bearer /i.test(request.headers.get("authorization") ?? "");
  if (!appConfig.operatorCliEnabled || !bearer || !operatorApiPath(request.nextUrl.pathname)) return NextResponse.next({ request: { headers } });
  const gate = await gateOperatorRequest(request);
  if (gate.kind === "refuse") return NextResponse.json({ error: gate.error }, { status: gate.status, headers: { "cache-control": "private, no-store" } });
  // The CLI's token and any cookie stay out of the route handlers: the assertion is the whole identity.
  headers.delete("authorization");
  headers.delete("cookie");
  if (gate.kind === "forward") headers.set(OPERATOR_ASSERTION_HEADER, gate.assertion);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: [
    "/admin/:path*",
    "/write/api/:path*",
    // The console's pages (#964: an old `?providerId=`, even an empty one, is taken out on the way): HOST_CONSOLE_SECTIONS and
    // カレンダー itself. The host APIs and the route handlers (/host/calendar/data, the sign-in, ...) pass by. A test keeps the list the same.
    "/host/:section(account|analytics|booking-guides|bookings|experiences|home|members|menu|messages|preparations|profile|reviews|sales|seller|settings|support|translate)/:path*",
    "/host/calendar",
    // Next.js analyzes matcher values statically.
    { source: "/:path*", has: [{ type: "host", value: "(?:travel-candidate|experience(?:-stg)?-candidate)\\.niho\\.life" }] },
  ],
};
