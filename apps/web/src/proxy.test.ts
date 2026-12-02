import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * 運営の CLI (#576, docs/operator-cli.md): a Bearer Google ID token on /admin/api becomes the admin's session through
 * src/proxy.ts and the same route handlers the Admin screens use. Google (verifyIdToken) and the stores are stubbed; no
 * network; synthetic accounts only.
 */

const SUBJECT = "100000000000000000001";
const AUDIENCE = "32555940559.apps.googleusercontent.com";
const SITE = "https://experience.example.test";
const API = `${SITE}/admin/api/product-classifications`;

const state = vi.hoisted(() => ({
  config: {
    apiMode: "http",
    adminSupportConsoleEnabled: true,
    adminGoogleLoginEnabled: true,
    adminAllowedEmails: ["admin.sample@niho.life"] as readonly string[],
    operatorCliEnabled: true,
    operatorCliAudiences: ["32555940559.apps.googleusercontent.com"] as readonly string[],
    adminSessionSecret: "synthetic-admin-route-secret-0123456789abcdef",
    adminOrigin: "https://experience.example.test",
    siteUrl: "https://experience.example.test",
  },
  payload: undefined as Record<string, unknown> | undefined,
  verifyError: null as Error | null,
  requests: { record: vi.fn() },
  repository: { adminList: vi.fn(), adminRead: vi.fn(), adminSave: vi.fn() },
  incoming: new Headers(),
  /** The cookies `next/headers` gives a page (#964): what the proxy's answers left in the browser. */
  jar: new Map<string, string>(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: state.config, isPreview: false }));
vi.mock("google-auth-library", () => ({
  OAuth2Client: class {
    async verifyIdToken() {
      if (state.verifyError) throw state.verifyError;
      return { getPayload: () => state.payload };
    }
  },
}));
vi.mock("next/headers", () => ({ headers: async () => state.incoming, cookies: async () => ({ get: (name: string) => (state.jar.has(name) ? { name, value: state.jar.get(name)! } : undefined) }) }));
vi.mock("@/lib/experience/store-server", () => ({
  adminSessions: () => null,
  operatorCliRequests: () => state.requests,
  productClassificationRepository: () => state.repository,
}));

import { PUT, GET } from "@/app/(admin)/admin/api/product-classifications/route";
import { adminMutationAllowed } from "@/lib/admin/server";
import { OPERATOR_ASSERTION_HEADER, OPERATOR_BODY_LIMIT, OPERATOR_PHOTO_BODY_LIMIT, operatorApiAllowed, operatorBodyLimit, operatorIdentity } from "@/lib/admin/operator-cli";
import { adminActorIdForGoogleSubject } from "@niho-experience/experience-store";
import { config as proxyConfig, proxy } from "./proxy";
import { HOST_CONSOLE_SECTIONS } from "@/lib/host/chosen-provider";
import { chosenHost } from "@/lib/host/chosen-provider-server";

const TOKEN = `${"a".repeat(20)}.${"b".repeat(20)}.${"c".repeat(20)}`;
const goodPayload = () => ({ iss: "https://accounts.google.com", aud: AUDIENCE, sub: SUBJECT, email: "Admin.Sample@niho.life", email_verified: true, hd: "niho.life", exp: Math.floor(Date.now() / 1000) + 3600 });
const ACTOR = adminActorIdForGoogleSubject(SUBJECT);
const body = { items: [{ providerId: "p1", productId: "x1", classification: { category: "walk", area: "kita", companions: ["solo"], occasions: [] } }] };

function cli(path: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) {
  return new NextRequest(`${SITE}${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${TOKEN}`, "x-niho-operator-ai": "claude-code", ...(init.method && init.method !== "GET" ? { "x-niho-operation-id": "op-20261114-0001", "content-type": "application/json" } : {}), ...init.headers },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

/** What the route handler would see after the proxy: the response's request-header overrides applied to the request. */
function forwarded(request: NextRequest, response: Response): Request {
  const headers = new Headers(request.headers);
  const overridden = (response.headers.get("x-middleware-override-headers") ?? "").split(",").filter(Boolean);
  for (const name of [...headers.keys()]) if (!overridden.includes(name)) headers.delete(name);
  for (const name of overridden) headers.set(name, response.headers.get(`x-middleware-request-${name}`) ?? "");
  state.incoming = headers;
  return new Request(request.url, { method: request.method, headers, body: request.method === "GET" ? undefined : JSON.stringify(body) });
}

beforeEach(() => {
  vi.clearAllMocks();
  state.config.operatorCliEnabled = true;
  state.config.adminAllowedEmails = ["admin.sample@niho.life"];
  state.payload = goodPayload();
  state.verifyError = null;
  state.requests.record.mockResolvedValue({ status: "recorded", requestRef: "r" });
  state.incoming = new Headers();
});

describe("deployment candidate hosts", () => {
  const host = "travel-candidate.niho.life";
  const request = (path: string, method = "GET", hostname = host) =>
    new NextRequest(`https://${hostname}${path}`, { method, headers: { host: hostname } });

  it("selects candidate traffic and leaves the stable public routes alone", () => {
    for (const hostname of [host, "experience-stg-candidate.niho.life", "experience-candidate.niho.life"]) {
      for (const url of ["/", "/robots.txt", "/api/public/checkout"]) {
        expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url, headers: { host: hostname } })).toBe(true);
      }
    }
    for (const hostname of ["travel.niho.life", "travel-stg.niho.life", "travel-candidate.niho.life.example.com"]) {
      expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: "/", headers: { host: hostname } })).toBe(false);
    }
  });

  it("serves readbacks without inviting crawlers or caching candidate responses", async () => {
    const top = await proxy(request("/"));
    expect(top.status).toBe(200);
    expect(top.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(top.headers.get("cache-control")).toBe("private, no-store");
    const robots = await proxy(request("/robots.txt"));
    expect(await robots.text()).toBe("User-agent: *\nDisallow: /\n");
    expect(await (await proxy(request("/robots.txt", "HEAD"))).text()).toBe("");
    expect((await proxy(request("/indexnow-key.txt"))).status).toBe(404);
  });

  it("blocks the English, Japanese and embedded booking forms and any mutation", async () => {
    for (const prefix of ["", "/ja", "/embed"]) {
      expect((await proxy(request(`${prefix}/experiences/dinner/book`))).status).toBe(404);
    }
    const result = await proxy(request("/api/public/checkout", "POST"));
    expect(result.status).toBe(405);
    expect(result.headers.get("allow")).toBe("GET, HEAD");
    expect(state.requests.record).not.toHaveBeenCalled();
  });
});

describe("the host console's ?providerId= (#964)", () => {
  const request = (path: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
    new NextRequest(`${SITE}${path}`, { method: init.method ?? "GET", headers: { host: "experience.example.test", ...init.headers } });
  const cookiesOf = (response: Response) => new Map(response.headers.getSetCookie().map((header) => {
    const [pair = ""] = header.split("; ");
    return [pair.slice(0, pair.indexOf("=")), { value: pair.slice(pair.indexOf("=") + 1), header }] as const;
  }));

  it("runs for the console's pages only, the same list as HOST_CONSOLE_SECTIONS, and never for a host API or a route handler", () => {
    const matcher = proxyConfig.matcher.filter((entry): entry is string => typeof entry === "string" && entry.startsWith("/host/"));
    const sections = /\(([^)]+)\)/.exec(matcher.find((entry) => entry.includes(":section("))!)![1]!.split("|");
    expect(sections).toEqual([...HOST_CONSOLE_SECTIONS]);
    for (const section of [...HOST_CONSOLE_SECTIONS, "calendar"]) {
      expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: `/host/${section}?providerId=provider-a` }), section).toBe(true);
    }
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url: "/host/experiences/p-1/embed?providerId=" })).toBe(true);
    for (const url of ["/host/api/badges?providerId=provider-a", "/host/calendar/data?providerId=provider-a", "/host/calendar/google/connect?providerId=provider-a", "/host/auth/login?providerId=provider-a", "/host?providerId=provider-a", "/host/launch", "/experiences/x?providerId=provider-a"]) {
      expect(unstable_doesMiddlewareMatch({ config: proxyConfig, url }), url).toBe(false);
    }
  });

  it("keeps the host chosen in a cookie and opens the same page without it, keeping the other query", async () => {
    const response = await proxy(request("/host/calendar?providerId=provider-a&view=month"));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${SITE}/host/calendar?view=month`);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const chosen = cookiesOf(response).get("niho_host_provider")!;
    expect(chosen.value).toBe("provider-a");
    expect(chosen.header).toMatch(/Path=\/host;/);
    expect(chosen.header).toMatch(/HttpOnly/i);
    expect(chosen.header).toMatch(/Secure/i);
    expect(chosen.header).toMatch(/SameSite=lax/i);
    // What the link asked for is marked, briefly: the page says so if that host cannot be opened.
    expect(cookiesOf(response).get("niho_host_provider_asked")).toMatchObject({ value: "provider-a" });
    expect(cookiesOf(response).get("niho_host_provider_asked")!.header).toMatch(/Max-Age=15/);
    const other = await proxy(request("/host/experiences/p-1?edit=sales&providerId=provider-b"));
    expect(other.headers.get("location")).toBe(`${SITE}/host/experiences/p-1?edit=sales`);
    expect(cookiesOf(other).get("niho_host_provider")?.value).toBe("provider-b");
  });

  it("leaves the one chosen before as it is: only a host the server checked is kept there, so links to hosts this person cannot open never lose it", async () => {
    // The browser's cookies after the page that opened provider-b wrote it back (checked).
    state.jar = new Map([["niho_host_provider", "provider-b"], ["niho_host_provider_prev", "provider-b"]]);
    const follow = async (path: string) => {
      const header = [...state.jar].map(([name, value]) => `${name}=${value}`).join("; ");
      const response = await proxy(request(path, { headers: { cookie: header } }));
      expect(cookiesOf(response).has("niho_host_provider_prev"), path).toBe(false);
      for (const [name, { value }] of cookiesOf(response)) state.jar.set(name, value);
    };
    // Two links in a row to hosts this person cannot open (X, then Y before the page wrote anything back).
    await follow("/host/bookings?providerId=host-x");
    await follow("/host/menu?providerId=host-y");
    expect(state.jar.get("niho_host_provider")).toBe("host-y");
    expect(state.jar.get("niho_host_provider_prev")).toBe("provider-b");
    const host = await chosenHost((id) => (id === "provider-b" ? "MEMBER" : null));
    expect(host).toMatchObject({ id: "provider-b", askedMissing: true, ignored: true });
    state.jar = new Map();
  });

  it("takes out an empty or doubled value without a word, and marks a value that is not a host without choosing it", async () => {
    for (const path of ["/host/bookings?providerId=&filter=past", "/host/bookings?providerId=a&providerId=b&filter=past"]) {
      const response = await proxy(request(path));
      expect(response.status, path).toBe(303);
      expect(response.headers.get("location"), path).toBe(`${SITE}/host/bookings?filter=past`);
      expect(response.headers.get("set-cookie"), path).toBeNull();
    }
    const malformed = await proxy(request("/host/bookings?providerId=..%2Fadmin&filter=past", { headers: { cookie: "niho_host_provider=provider-a" } }));
    expect(malformed.headers.get("location")).toBe(`${SITE}/host/bookings?filter=past`);
    expect(cookiesOf(malformed).has("niho_host_provider")).toBe(false);
    expect(cookiesOf(malformed).get("niho_host_provider_asked")?.value).toBe("!");
  });

  it("asks the router to open the page anew rather than follow a redirect in a client navigation's fetch", async () => {
    for (const mode of ["cors", "same-origin", "no-cors"]) {
      const response = await proxy(request("/host/bookings?providerId=provider-a", { headers: { "sec-fetch-mode": mode } }));
      expect(response.status, mode).toBe(204);
      expect(response.headers.get("set-cookie"), mode).toBeNull();
      expect(response.headers.get("location"), mode).toBeNull();
    }
    // Opening the page (and a browser that sends no Fetch Metadata) is redirected.
    expect((await proxy(request("/host/bookings?providerId=provider-a", { headers: { "sec-fetch-mode": "navigate" } }))).status).toBe(303);
  });

  it("passes a console page without ?providerId=, and any other method, on unchanged", async () => {
    for (const init of [{}, { method: "POST" }]) {
      const response = await proxy(request(init.method ? "/host/bookings?providerId=provider-a" : "/host/bookings?filter=past", init));
      expect(response.headers.get("x-middleware-next")).toBe("1");
      expect(response.headers.get("set-cookie")).toBeNull();
    }
  });
});

describe("operatorIdentity", () => {
  const expected = { audiences: [AUDIENCE], now: Date.now() };
  it("accepts a verified niho.life account of an accepted client and lower-cases the address", () => {
    expect(operatorIdentity(goodPayload() as never, expected)).toEqual({ sub: SUBJECT, email: "admin.sample@niho.life" });
  });
  it("refuses another client, issuer, domain, an unverified address, an expired token and a missing subject", () => {
    const bad: Array<Record<string, unknown>> = [
      { aud: "other.apps.googleusercontent.com" }, { iss: "https://evil.example" }, { hd: undefined }, { hd: "example.com" },
      { email: "admin.sample@example.com" }, { email_verified: false }, { exp: Math.floor(Date.now() / 1000) - 1 }, { sub: "" },
    ];
    for (const patch of bad) expect(operatorIdentity({ ...goodPayload(), ...patch } as never, expected), JSON.stringify(patch)).toBeNull();
    expect(operatorIdentity(undefined, expected)).toBeNull();
  });
  it("opens only the areas the CLI is meant for, never a refund, a payout or an account", () => {
    expect(operatorApiAllowed("/admin/api/product-classifications")).toBe(true);
    expect(operatorApiAllowed("/admin/api/people")).toBe(true);
    expect(operatorApiAllowed("/admin/api/product-workspaces/p/products/x/publish")).toBe(true);
    expect(operatorApiAllowed("/admin/api/experience-publications/providers/p/products/x/suspend")).toBe(true);
    expect(operatorBodyLimit("/admin/api/product-workspaces/p/products/x/media")).toBe(OPERATOR_PHOTO_BODY_LIMIT);
    for (const path of ["/admin/api/product-workspaces/p/products/x", "/admin/api/product-workspaces/p/provider-media", "/admin/api/people"]) expect(operatorBodyLimit(path), path).toBe(OPERATOR_BODY_LIMIT);
    expect(operatorApiAllowed("/write/api/guides")).toBe(true);
    expect(operatorApiAllowed("/write/api/guides/abc/publication")).toBe(true);
    expect(operatorApiAllowed("/write/api/categories")).toBe(true);
    expect(operatorBodyLimit("/write/api/guides/abc/media")).toBe(OPERATOR_PHOTO_BODY_LIMIT);
    for (const path of ["/write/api/guides/abc/media/def", "/write/api/other", "/write/api/", "/write/guides", "/host/api/products"]) expect(operatorApiAllowed(path) && operatorBodyLimit(path) === OPERATOR_PHOTO_BODY_LIMIT, path).toBe(false);
    for (const path of ["/admin/api/refunds", "/admin/api/payouts", "/admin/api/bookings/x/cancel", "/admin/api/people-x", "/admin/auth/logout", "/admin/api/"]) expect(operatorApiAllowed(path), path).toBe(false);
  });
});

describe("proxy (運営の CLI)", () => {
  it("passes a request without a Bearer token on, dropping an assertion a client sent", async () => {
    const request = new NextRequest(API, { headers: { [OPERATOR_ASSERTION_HEADER]: "forged", cookie: "a=b" } });
    const response = await proxy(request);
    expect(response.status).toBe(200);
    const overridden = (response.headers.get("x-middleware-override-headers") ?? "").split(",");
    expect(overridden).not.toContain(OPERATOR_ASSERTION_HEADER);
    expect(overridden).toContain("cookie");
  });

  it("does nothing with a Bearer token while the flag is off", async () => {
    state.config.operatorCliEnabled = false;
    const request = cli("/admin/api/product-classifications");
    const response = await proxy(request);
    expect(response.status).toBe(200);
    expect(state.requests.record).not.toHaveBeenCalled();
    expect(response.headers.get(`x-middleware-request-${OPERATOR_ASSERTION_HEADER}`)).toBeNull();
  });

  it("refuses areas outside the CLI's list, a bad token, an address off the allowlist, a Google outage and a malformed call", async () => {
    expect((await proxy(cli("/admin/api/refunds"))).status).toBe(403);
    expect(await (await proxy(cli("/admin/api/refunds"))).json()).toEqual({ error: "not_available_from_cli" });
    state.verifyError = new Error("bad signature");
    expect((await proxy(cli("/admin/api/people"))).status).toBe(401);
    state.verifyError = Object.assign(new Error("fetch failed"), { code: "ECONNRESET" });
    expect([401, 503]).toContain((await proxy(cli("/admin/api/people"))).status);
    state.verifyError = null;
    state.payload = { ...goodPayload(), aud: "other.apps.googleusercontent.com" };
    expect((await proxy(cli("/admin/api/people"))).status).toBe(401);
    state.payload = goodPayload();
    state.config.adminAllowedEmails = ["someone.else@niho.life"];
    expect((await proxy(cli("/admin/api/people"))).status).toBe(403);
    state.config.adminAllowedEmails = ["admin.sample@niho.life"];
    expect((await proxy(cli("/admin/api/people", { headers: { "x-niho-operator-ai": "gpt" } }))).status).toBe(400);
    expect((await proxy(new NextRequest(`${SITE}/admin/api/people`, { method: "PUT", headers: { authorization: `Bearer ${TOKEN}`, "x-niho-operator-ai": "codex" }, body: "{}" }))).status).toBe(400);
    expect((await proxy(cli("/admin/api/people", { method: "DELETE", headers: { "x-niho-operation-id": "short" } }))).status).toBe(400);
    expect((await proxy(new NextRequest(`${SITE}/admin/api/people`, { method: "OPTIONS", headers: { authorization: `Bearer ${TOKEN}` } }))).status).toBe(405);
    expect(state.requests.record).not.toHaveBeenCalled();
  });

  it("reads as the admin through the same route handler, without recording a read", async () => {
    state.repository.adminList.mockResolvedValue([]);
    const request = cli("/admin/api/product-classifications");
    const response = await proxy(request);
    expect(response.status).toBe(200);
    const result = await GET(forwarded(request, response));
    expect(result.status).toBe(200);
    expect(state.repository.adminList).toHaveBeenCalledWith({ actorId: ACTOR });
    expect(state.requests.record).not.toHaveBeenCalled();
  });

  it("records a write (admin, AI, operation, path, body hash) before it runs, and the route saves as that admin", async () => {
    state.repository.adminSave.mockResolvedValue(1);
    const request = cli("/admin/api/product-classifications", { method: "PUT", body });
    const response = await proxy(request);
    expect(response.status).toBe(200);
    expect(state.requests.record).toHaveBeenCalledWith(expect.objectContaining({
      adminActorId: ACTOR, operationId: "op-20261114-0001", aiKind: "claude-code", method: "PUT", path: "/admin/api/product-classifications",
      bodySha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    }));
    const incoming = forwarded(request, response);
    expect(incoming.headers.get("authorization")).toBeNull();
    expect(adminMutationAllowed(incoming)).toBe(true);
    const result = await PUT(incoming);
    expect(result.status).toBe(200);
    expect(state.repository.adminSave).toHaveBeenCalledWith({ actorId: ACTOR }, body.items);
  });

  it("refuses the same operation ID a second time and never reaches the route", async () => {
    state.requests.record.mockResolvedValue({ status: "duplicate", requestRef: "r" });
    const response = await proxy(cli("/admin/api/product-classifications", { method: "PUT", body }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "operation_already_recorded" });
  });

  it("refuses the agreed fee of an occurrence (money) from the CLI, and records the other assignment actions", async () => {
    const send = (action: string) => proxy(cli("/admin/api/occurrence-assignments", { method: "POST", body: { action, providerId: "p1", occurrenceId: "o1", commandId: "c" } }));
    const refused = await send("SET_FEE");
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "not_available_from_cli" });
    expect(state.requests.record).not.toHaveBeenCalled();
    expect((await send("CLAIM")).status).toBe(200);
    expect(state.requests.record).toHaveBeenCalledTimes(1);
  });

  it("takes the article routes under /write/api for a signed-in admin, records them, and refuses the rest of /write", async () => {
    const make = (path: string, method = "POST") => proxy(cli(path, { method, body: method === "GET" ? undefined : { x: 1 } }));
    const created = await make("/write/api/guides");
    expect(created.status).toBe(200);
    expect(state.requests.record).toHaveBeenCalledWith(expect.objectContaining({ path: "/write/api/guides", method: "POST", adminActorId: ACTOR }));
    expect((await make("/write/api/guides/abc/publication", "DELETE")).status).toBe(200);
    expect((await make("/write/api/uploads")).status).toBe(403);
    expect((await make("/write/other")).status).toBe(200);
  });

  it("refuses a write it cannot record, and a body over the limit", async () => {
    state.requests.record.mockRejectedValue(new Error("db down"));
    expect((await proxy(cli("/admin/api/product-classifications", { method: "PUT", body }))).status).toBe(503);
    state.requests.record.mockClear();
    const big = cli("/admin/api/product-classifications", { method: "PUT", headers: { "content-length": String(2 * 1024 * 1024) }, body });
    expect((await proxy(big)).status).toBe(413);
    expect(state.requests.record).not.toHaveBeenCalled();
  });

  it("allows a change only with an assertion for that exact method and path, and refuses a forged or replayed one", async () => {
    const request = cli("/admin/api/product-classifications", { method: "PUT", body });
    const response = await proxy(request);
    const sealed = response.headers.get(`x-middleware-request-${OPERATOR_ASSERTION_HEADER}`)!;
    const same = (path: string, method: string, header: string | null) => new Request(`${SITE}${path}`, { method, headers: header ? { [OPERATOR_ASSERTION_HEADER]: header } : {} });
    expect(adminMutationAllowed(same("/admin/api/product-classifications", "PUT", sealed))).toBe(true);
    expect(adminMutationAllowed(same("/admin/api/people", "PUT", sealed))).toBe(false);
    expect(adminMutationAllowed(same("/admin/api/product-classifications", "DELETE", sealed))).toBe(false);
    expect(adminMutationAllowed(same("/admin/api/product-classifications", "PUT", `${sealed.slice(0, 30)}${sealed[30] === "A" ? "B" : "A"}${sealed.slice(31)}`))).toBe(false);
    expect(adminMutationAllowed(same("/admin/api/product-classifications", "PUT", "forged"))).toBe(false);
    // A read's assertion carries no operation ID, so it never opens a change.
    const read = await proxy(cli("/admin/api/product-classifications"));
    const readSealed = read.headers.get(`x-middleware-request-${OPERATOR_ASSERTION_HEADER}`)!;
    expect(adminMutationAllowed(same("/admin/api/product-classifications", "PUT", readSealed))).toBe(false);
    // Without any assertion it is the cookie flow's same-origin check, which a command line cannot pass.
    expect(adminMutationAllowed(same("/admin/api/product-classifications", "PUT", null))).toBe(false);
  });
});
