import { generateKeyPairSync, sign } from "node:crypto";
import contract from "@niho-experience/api-client/niho-login-contract";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NihoSessionResult } from "@niho-experience/experience-store";

/**
 * 「NIHO アカウントでログイン」 (Epic #591, #594): the login start and the callback against a synthetic NIHO and a stubbed
 * store. NIHO only proves who the host is: the connection ends at once and no NIHO token reaches a cookie, a URL or the store.
 */
const state = vi.hoisted(() => ({
  config: {
    apiMode: "http",
    hostConsoleEnabled: true,
    hostAccountsEnabled: true,
    hostNihoLoginEnabled: true,
    nihoIdentityLoginEnabled: false,
    nihoLoginPromptEnabled: false,
    nihoWriterEnabled: false,
    hostPwaEnabled: false,
    hostPushEnabled: false,
    hostSessionSecret: "synthetic-route-test-secret-0123456789abcdef",
    nihoWebOrigin: "https://niho.example.test",
    nihoExperienceHostCommonContractAudience: "https://api.niho.example.test",
    nihoLoginServiceAudience: "https://api.niho.example.test/niho-login/niho-experience",
    nihoArticleAuthorityOrigin: "https://api.niho.example.test",
    nihoArticleAuthorityAudience: "https://api.niho.example.test",
    siteUrl: "https://experience.example.test",
  },
  cookies: {} as Record<string, string>,
  identities: null as { startSessionForNihoIdentity: ReturnType<typeof import("vitest").vi.fn>; startWriterSessionForNihoIdentity: ReturnType<typeof import("vitest").vi.fn> } | null,
  accounts: null as { readSession: ReturnType<typeof import("vitest").vi.fn>; revokeSession: ReturnType<typeof import("vitest").vi.fn> } | null,
  productOperators: null as { prepare: ReturnType<typeof import("vitest").vi.fn> } | null,
}));
vi.mock("server-only", () => ({}));
vi.mock("react", () => ({ cache: (read: unknown) => read }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (name in state.cookies ? { name, value: state.cookies[name] } : undefined) }) }));
vi.mock("google-auth-library", () => ({ OAuth2Client: class {}, GoogleAuth: class {
  async getIdTokenClient() { return { getRequestHeaders: async () => ({ authorization: "Bearer synthetic-service-id-token" }) }; }
} }));
vi.mock("@/lib/config", () => ({ config: state.config, isPreview: false }));
vi.mock("@/lib/experience/store-server", () => ({
  hostAccounts: () => state.accounts,
  hostAccountIdentities: () => state.identities,
  productOperatorRepository: () => state.productOperators,
  experiencePool: () => null,
}));

import { GET as login } from "@/app/(host)/host/auth/login/route";
import { GET as callback } from "@/app/(host)/host/auth/callback/route";
import { GET as mockLogin } from "@/app/(host)/host/auth/mock-login/route";
import { cookieSealer } from "./cookie-seal";
import { decodeLoginState, ACCOUNT_SESSION_COOKIE, AUTO_LOGIN_COOKIE, LOGIN_COOKIE, RETURNING_HOST_COOKIE, SESSION_COOKIE } from "./session";
import { decodeOperatorInvitationIdentityCookie, OPERATOR_INVITATION_COOKIE, OPERATOR_INVITATION_IDENTITY_COOKIE } from "./operator-invitation-cookie";
import { startTravelerLogin } from "./niho-login";

const SITE = state.config.siteUrl;
const NIHO = state.config.nihoWebOrigin;
const DAY = 86_400_000;
const HOST = `hst_${"c".repeat(32)}`;
const NIHO_USER = "niho-user-synthetic-1";
const ACCESS = "niho-access-token-synthetic";
const REFRESH = "niho-refresh-token-synthetic";
const CONNECTION = "conn_synthetic_1";
const SESSION_TOKEN = "sessionTokenOpened".padEnd(43, "x");
const OLD_SESSION_TOKEN = "oldSessionToken".padEnd(43, "x");
const INVITATION = "8f14e45f-ceea-467a-9575-1f2a3b4c5d6e";

type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;
let handler: Handler;
const calls: { url: URL; init: RequestInit }[] = [];

beforeEach(() => {
  calls.length = 0;
  Object.assign(state.config, { hostConsoleEnabled: true, hostAccountsEnabled: true, hostNihoLoginEnabled: true, nihoIdentityLoginEnabled: false, nihoLoginPromptEnabled: false, nihoWriterEnabled: false, apiMode: "http" });
  state.cookies = {};
  const opened = async (): Promise<NihoSessionResult> => ({ kind: "ok", sessionToken: SESSION_TOKEN, sessionRef: "0f8fad5b-d9cb-469f-a165-70867728950e", hostAccountId: HOST, absoluteExpiresAtUtc: new Date(Date.now() + 30 * DAY).toISOString() });
  state.identities = { startSessionForNihoIdentity: vi.fn(opened), startWriterSessionForNihoIdentity: vi.fn(opened) };
  state.accounts = { readSession: vi.fn(async () => null), revokeSession: vi.fn(async () => true) };
  state.productOperators = { prepare: vi.fn(async (invitationId: string) => ({ invitationId, expiresAtUtc: new Date(Date.now() + 3600_000).toISOString() })) };
  handler = niho();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    return handler(url, init);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const exchangeBody = (extra: Record<string, unknown> = {}) => ({ accessToken: ACCESS, expiresAt: new Date(Date.now() + 3_600_000).toISOString(), refreshToken: REFRESH, connectionId: CONNECTION, connectionExpiresAt: new Date(Date.now() + 90 * DAY).toISOString(), user: { displayName: "合成 ホスト", iconImage: null }, authTime: new Date().toISOString(), ...extra });

/** A NIHO that exchanges the code, answers `identity` for the access token and ends the connection. */
function niho(overrides: { exchange?: () => Response; identity?: () => Response; authority?: () => Response; remove?: () => Response } = {}): Handler {
  return (url, init) => {
    if (url.pathname === "/api/auth/app-connect/exchange") {
      return overrides.exchange?.() ?? json(200, exchangeBody());
    }
    if (url.pathname === "/api/experience-host/identity") {
      expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${ACCESS}`);
      expect((init.headers as Record<string, string>)["x-niho-experience-service-id-token"]).toBe("synthetic-service-id-token");
      return overrides.identity?.() ?? json(200, { nihoUserId: NIHO_USER, accountStatus: "ACTIVE" });
    }
    if (url.pathname === "/api/internal/editor-article-authority/check") {
      expect((init.headers as Record<string, string>).authorization).toBe("Bearer synthetic-service-id-token");
      expect(JSON.parse(String(init.body))).toEqual({ writerNihoUserId: NIHO_USER, providerIds: [] });
      return overrides.authority?.() ?? json(200, { version: 1, writer: true, links: [] });
    }
    if (init.method === "DELETE" && url.pathname === `/api/auth/app-connections/${CONNECTION}`) return overrides.remove?.() ?? new Response(null, { status: 204 });
    return json(404, { error: "not_found" });
  };
}

function setCookies(response: Response): Map<string, { value: string; attributes: string }> {
  const cookies = new Map<string, { value: string; attributes: string }>();
  for (const header of response.headers.getSetCookie()) {
    const [pair = "", ...attributes] = header.split("; ");
    const index = pair.indexOf("=");
    cookies.set(pair.slice(0, index), { value: pair.slice(index + 1), attributes: attributes.join("; ") });
  }
  return cookies;
}

async function startLogin(query = "") {
  const response = await login(new NextRequest(`${SITE}/host/auth/login${query}`));
  const location = new URL(response.headers.get("location")!);
  const cookie = setCookies(response).get(LOGIN_COOKIE);
  return { response, location, cookie: cookie ? `${LOGIN_COOKIE}=${cookie.value}` : "", attributes: cookie?.attributes ?? "" };
}

/** The whole round trip: start, then NIHO returns with a code. */
async function signIn(query = "", cookieExtra = "") {
  const { location, cookie } = await startLogin(query);
  const response = await callback(new NextRequest(`${SITE}/host/auth/callback?code=code-1&state=${location.searchParams.get("state")}`, { headers: { cookie: [cookie, cookieExtra].filter(Boolean).join("; ") } }));
  return { response, location };
}

const deleteCalls = () => calls.filter((call) => call.init.method === "DELETE");

describe("starting the NIHO account login", () => {
  it("sends the host to NIHO's confirmation page for hosts, with a S256 challenge, and keeps the verifier in a sealed 10-minute cookie", async () => {
    const { response, location, cookie, attributes } = await startLogin();
    expect(response.status).toBe(303);
    expect(location.origin).toBe(NIHO);
    expect(location.pathname).toBe("/connect/niho-experience");
    expect(location.searchParams.get("v")).toBe("1");
    expect(location.searchParams.get("origin")).toBe(SITE);
    expect(location.searchParams.get("audience")).toBe("host");
    expect(location.searchParams.get("challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(location.searchParams.get("max_age")).toBeNull();
    expect(attributes).toMatch(/HttpOnly/);
    expect(attributes).toMatch(/Path=\/host\/auth/);
    expect(attributes).toMatch(/Max-Age=600/);
    const stored = decodeLoginState(cookieSealer(state.config.hostSessionSecret, "login"), cookie.slice(LOGIN_COOKIE.length + 1), Date.now());
    expect(stored?.state).toBe(location.searchParams.get("state"));
    // The email form is not where the login goes now.
    expect(response.headers.get("location")).not.toContain("/host/auth/sign-in");
  });

  it("keeps an invitation or an allowlisted page for the return, and nothing else", async () => {
    const invited = await startLogin(`?invitationId=${INVITATION}`);
    expect(decodeLoginState(cookieSealer(state.config.hostSessionSecret, "login"), invited.cookie.slice(LOGIN_COOKIE.length + 1), Date.now())).toMatchObject({ invitationId: INVITATION });
    const writing = await startLogin(`?returnTo=${encodeURIComponent("/write/new")}`);
    expect(decodeLoginState(cookieSealer(state.config.hostSessionSecret, "login"), writing.cookie.slice(LOGIN_COOKIE.length + 1), Date.now())).toMatchObject({ returnPath: "/write/new" });
    for (const returnTo of ["https://evil.example.test/write", "//evil.example.test", "/host/anything", "/write/a/b", "/admin"]) {
      const stored = decodeLoginState(cookieSealer(state.config.hostSessionSecret, "login"), (await startLogin(`?returnTo=${encodeURIComponent(returnTo)}`)).cookie.slice(LOGIN_COOKIE.length + 1), Date.now());
      expect(stored?.returnPath, returnTo).toBeUndefined();
    }
  });

  it("does not go to NIHO again for a host who is already signed in", async () => {
    state.cookies[ACCOUNT_SESSION_COOKIE] = SESSION_TOKEN;
    state.accounts!.readSession.mockResolvedValue({ hostAccountId: HOST, email: "synthetic-host@example.test", sessionRef: "0f8fad5b-d9cb-469f-a165-70867728950e", authenticatedAtUtc: new Date().toISOString(), idleExpiresAtUtc: new Date(Date.now() + DAY).toISOString(), absoluteExpiresAtUtc: new Date(Date.now() + 2 * DAY).toISOString() });
    const response = await login(new NextRequest(`${SITE}/host/auth/login?returnTo=${encodeURIComponent("/write")}`));
    expect(response.headers.get("location")).toBe("/write");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("keeps traveler direct login without adding a recent-login requirement", () => {
    state.config.nihoIdentityLoginEnabled = true;
    const response = startTravelerLogin("google");
    const location = new URL(response.headers.get("location")!);
    expect(location.searchParams.get("audience")).toBe("guest");
    expect(location.searchParams.get("method")).toBe("google");
    expect(location.searchParams.get("max_age")).toBeNull();
  });

  it("is the email form again while the flag is off, and NIHO's own login when host accounts are off", async () => {
    state.config.hostNihoLoginEnabled = false;
    expect((await login(new NextRequest(`${SITE}/host/auth/login`))).headers.get("location")).toBe("/host/auth/sign-in");
    expect((await callback(new NextRequest(`${SITE}/host/auth/callback?code=c&state=s`))).status).toBe(404);
    state.config.hostAccountsEnabled = false;
    expect(new URL((await login(new NextRequest(`${SITE}/host/auth/login`))).headers.get("location")!).origin).toBe(NIHO);
  });
});

describe("the returning host and the account switch (#632)", () => {
  it("marks the browser of a host who signed in, and forgets it when a sign-in does not open a session", async () => {
    const { response } = await signIn();
    expect(response.headers.get("location")).toBe("/host/home");
    const mark = setCookies(response).get(RETURNING_HOST_COOKIE)!;
    expect(mark.value).toBe("1");
    expect(mark.attributes).toMatch(/HttpOnly/);
    expect(mark.attributes).toMatch(/Secure/);
    expect(mark.attributes).toMatch(/SameSite=lax/i);
    expect(mark.attributes).toMatch(/Path=\/(;|$)/);
    expect(mark.attributes).toMatch(/Max-Age=34560000/);

    state.identities!.startSessionForNihoIdentity.mockResolvedValue({ kind: "not-linked" });
    const unregistered = await signIn();
    expect(unregistered.response.headers.get("location")).toBe("/host/auth/error?reason=unregistered");
    expect(setCookies(unregistered.response).get(RETURNING_HOST_COOKIE)?.attributes).toMatch(/Max-Age=0/);
  });

  it("starts NIHO by itself once in a short while, then leaves the browser at the entrance", async () => {
    const first = await startLogin("?auto=1");
    expect(first.location.origin).toBe(NIHO);
    expect(first.location.searchParams.get("audience")).toBe("host");
    const auto = setCookies(first.response).get(AUTO_LOGIN_COOKIE)!;
    expect(auto.value).toBe("1");
    expect(auto.attributes).toMatch(/Path=\/host\/auth/);
    expect(auto.attributes).toMatch(/Max-Age=120/);

    calls.length = 0;
    const again = await login(new NextRequest(`${SITE}/host/auth/login?auto=1`, { headers: { cookie: `${AUTO_LOGIN_COOKIE}=1` } }));
    expect(again.headers.get("location")).toBe("/host/auth/sign-in");
    expect(again.headers.getSetCookie()).toEqual([]);
    expect(calls).toEqual([]);

    // The mock never signs in by itself.
    state.config.apiMode = "mock";
    expect((await login(new NextRequest(`${SITE}/host/auth/login?auto=1`))).headers.get("location")).toBe("/host/auth/sign-in");
  });

  it("asks NIHO for its account choice on 「別の方法でやり直す」 only while the flag is on, in both URL forms", async () => {
    expect((await startLogin("?switch=1")).location.searchParams.get("prompt")).toBeNull();
    state.config.nihoLoginPromptEnabled = true;
    expect((await startLogin()).location.searchParams.get("prompt")).toBeNull();
    const legacy = await startLogin("?switch=1");
    expect(legacy.location.searchParams.get("prompt")).toBe("select_account");
    expect(legacy.location.searchParams.get("v")).toBe("1");
    state.config.nihoIdentityLoginEnabled = true;
    const identity = await startLogin("?switch=1");
    expect(identity.location.searchParams.get("prompt")).toBe("select_account");
    expect(identity.location.searchParams.get("client_id")).toBe(contract.clientId);
    // A re-login (a sensitive change) still asks for a recent sign-in beside it.
    expect((await startLogin("?switch=1&reauth=1")).location.searchParams.get("max_age")).toBe("300");
  });

  it("does not request profile claims for the writer entrance", async () => {
    state.config.nihoIdentityLoginEnabled = true;
    expect((await startLogin()).location.searchParams.get("scope")).toBe(contract.profileScope);
    expect((await startLogin(`?returnTo=${encodeURIComponent("/write/new")}`)).location.searchParams.get("scope")).toBe(contract.scope);
  });
});

describe("the callback", () => {
  it("exchanges the identity code server-side and opens the same host session after verifying NIHO's signed nonce", async () => {
    state.config.nihoIdentityLoginEnabled = true;
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const { location, cookie } = await startLogin("?reauth=1");
    const loginState = decodeLoginState(cookieSealer(state.config.hostSessionSecret, "login"), cookie.slice(LOGIN_COOKIE.length + 1), Date.now());
    const nonce = location.searchParams.get("nonce");
    const code = "c".repeat(43);
    const now = Math.floor(Date.now() / 1000);
    const redirectUri = `${SITE}/host/auth/callback`;
    expect(location.searchParams.get("client_id")).toBe(contract.clientId);
    expect(location.searchParams.get("redirect_uri")).toBe(redirectUri);
    expect(location.searchParams.get("scope")).toBe(contract.profileScope);
    expect(location.searchParams.get("max_age")).toBe("300");
    expect(loginState?.nihoIdentity).toEqual({ nonce, maxAgeSeconds: 300 });
    expect(nonce).not.toBe(location.searchParams.get("state"));
    const unsigned = [
      { alg: "RS256", typ: "JWT", kid: "test-key" },
      { iss: NIHO + contract.issuerPath, aud: contract.clientId, sub: NIHO_USER, auth_time: now - 240, iat: now, exp: now + 120, nonce, name: "Aki Mori", picture: "https://images.example.test/aki.png" },
    ].map((part) => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".");
    const idToken = `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url")}`;
    handler = (url, init) => {
      if (url.pathname === contract.tokenPath) {
        expect(init.headers).toMatchObject({ [contract.serviceIdentityHeader]: "synthetic-service-id-token" });
        expect(init.redirect).toBe("error");
        expect(init.body).toEqual(new URLSearchParams({
          grant_type: "authorization_code", client_id: contract.clientId, redirect_uri: redirectUri,
          code, code_verifier: loginState?.verifier ?? "",
        }));
        return json(200, { id_token: idToken });
      }
      if (url.pathname === contract.jwksPath) return json(200, {
        keys: [{ ...publicKey.export({ format: "jwk" }), kid: "test-key", alg: "RS256", use: "sig" }],
      });
      return json(404, { error: "not_found" });
    };
    const request = (query: string) => new NextRequest(`${redirectUri}?${query}`, { headers: { cookie } });
    const stateValue = location.searchParams.get("state");
    const duplicate = await callback(request(`code=${code}&state=${stateValue}&state=another`));
    expect(duplicate.headers.get("location")).toContain("reason=state");
    expect(calls).toEqual([]);

    const response = await callback(request(`code=${code}&state=${stateValue}`));
    expect(response.headers.get("location")).toBe("/host/home");
    expect(setCookies(response).get(ACCOUNT_SESSION_COOKIE)?.value).toBe(SESSION_TOKEN);
    expect(response.headers.getSetCookie().join("\n")).not.toContain(idToken);
    expect(state.identities?.startSessionForNihoIdentity).toHaveBeenCalledWith({
      nihoUserId: NIHO_USER, authenticatedAtUtc: new Date((now - 240) * 1000).toISOString(), nowUtc: expect.any(String),
      profile: { displayName: "Aki Mori", iconUrl: "https://images.example.test/aki.png" },
    });
    expect(calls.map(({ url }) => url.pathname)).toEqual([contract.tokenPath, contract.jwksPath]);
  });

  it("keeps identity-only login closed when its server exchange is rejected or a legacy state returns", async () => {
    const legacy = await startLogin();
    state.config.nihoIdentityLoginEnabled = true;
    const response = await callback(new NextRequest(
      `${SITE}/host/auth/callback?code=old-code&state=${legacy.location.searchParams.get("state")}`,
      { headers: { cookie: legacy.cookie } },
    ));
    expect(response.headers.get("location")).toContain("reason=unverified");
    expect(calls).toEqual([]);
    const identity = await startLogin();
    handler = () => json(400, { error: "invalid_grant" });
    const rejected = await callback(new NextRequest(
      `${SITE}/host/auth/callback?code=${"c".repeat(43)}&state=${identity.location.searchParams.get("state")}`,
      { headers: { cookie: identity.cookie } },
    ));
    expect(rejected.headers.get("location")).toContain("reason=rejected");
    expect(calls.map(({ url }) => url.pathname)).toEqual([contract.tokenPath]);
    expect(state.identities?.startSessionForNihoIdentity).not.toHaveBeenCalled();
  });

  it("opens the Experience session of the bound host account and ends the NIHO connection, keeping no NIHO token", async () => {
    handler = niho({ exchange: () => json(200, exchangeBody({ user: { displayName: "合成 ホスト", iconImage: "https://images.example.test/legacy-host.png" } })) });
    const { response } = await signIn();
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/host/home");
    const cookies = setCookies(response);
    expect(cookies.get(ACCOUNT_SESSION_COOKIE)?.value).toBe(SESSION_TOKEN);
    expect(cookies.get(ACCOUNT_SESSION_COOKIE)?.attributes).toMatch(/HttpOnly/);
    expect(cookies.get(ACCOUNT_SESSION_COOKIE)?.attributes).toMatch(/Path=\//);
    // The login cookie is cleared; the NIHO session cookie (the former login) is never set.
    expect(cookies.get(LOGIN_COOKIE)?.attributes).toMatch(/Max-Age=0/);
    expect(cookies.has(SESSION_COOKIE)).toBe(false);

    // The store was asked with the NIHO user ID and the time of the sign-in, and nothing else of NIHO's.
    expect(state.identities!.startSessionForNihoIdentity).toHaveBeenCalledTimes(1);
    const asked = state.identities!.startSessionForNihoIdentity.mock.calls[0]![0] as { nihoUserId: string; authenticatedAtUtc: string; nowUtc: string; profile: { displayName: string | null; iconUrl: string | null } };
    expect(Object.keys(asked).sort()).toEqual(["authenticatedAtUtc", "nihoUserId", "nowUtc", "profile"]);
    expect(asked.profile).toEqual({ displayName: "合成 ホスト", iconUrl: "https://images.example.test/legacy-host.png" });
    expect(asked.nihoUserId).toBe(NIHO_USER);
    // NIHO's authTime (just now here), never after the time of the return.
    expect(Date.parse(asked.authenticatedAtUtc)).toBeLessThanOrEqual(Date.parse(asked.nowUtc));
    expect(Date.parse(asked.nowUtc) - Date.parse(asked.authenticatedAtUtc)).toBeLessThan(5_000);

    // The connection ends right after the identity was read, with the connection's own token and no reason.
    expect(calls.map((call) => `${call.init.method ?? "GET"} ${call.url.pathname}`)).toEqual([
      "POST /api/auth/app-connect/exchange",
      "GET /api/experience-host/identity",
      `DELETE /api/auth/app-connections/${CONNECTION}`,
    ]);
    expect(deleteCalls()[0]!.url.search).toBe("");
    expect((deleteCalls()[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${ACCESS}`);

    // No NIHO token or user ID is anywhere in what the browser gets.
    const everything = [response.headers.get("location"), ...response.headers.getSetCookie()].join("\n");
    for (const secret of [ACCESS, REFRESH, CONNECTION, NIHO_USER]) expect(everything).not.toContain(secret);
  });

  it("takes the time the person signed in at NIHO (authTime) as the session's authenticated_at, never later than now", async () => {
    const at = async () => (state.identities!.startSessionForNihoIdentity.mock.calls.at(-1)![0] as { authenticatedAtUtc: string; nowUtc: string });
    const tenMinutesAgo = new Date(Date.now() - 10 * 60_000).toISOString();
    handler = niho({ exchange: () => json(200, exchangeBody({ authTime: tenMinutesAgo })) });
    await signIn();
    expect((await at()).authenticatedAtUtc).toBe(tenMinutesAgo);
    // A clock ahead of ours is read as now, a value that is not a time as none.
    handler = niho({ exchange: () => json(200, exchangeBody({ authTime: new Date(Date.now() + 3_600_000).toISOString() })) });
    await signIn();
    const future = await at();
    expect(Date.parse(future.authenticatedAtUtc)).toBeLessThanOrEqual(Date.parse(future.nowUtc));
  });

  it("fails closed without NIHO's sign-in time: no session, nothing bound, the connection still ends", async () => {
    for (const authTime of [undefined, null, "", "not a time", {}]) {
      state.identities!.startSessionForNihoIdentity.mockClear();
      calls.length = 0;
      handler = niho({ exchange: () => json(200, exchangeBody({ authTime })) });
      const { response } = await signIn();
      expect(response.headers.get("location"), String(authTime)).toBe("/host/auth/error?reason=unverified");
      expect(setCookies(response).has(ACCOUNT_SESSION_COOKIE)).toBe(false);
      expect(state.identities!.startSessionForNihoIdentity).not.toHaveBeenCalled();
      // The identity is not even asked for, and the connection NIHO made is ended.
      expect(calls.map((call) => `${call.init.method ?? "GET"} ${call.url.pathname}`)).toEqual(["POST /api/auth/app-connect/exchange", `DELETE /api/auth/app-connections/${CONNECTION}`]);
    }
  });

  it("returns to the page the sign-in was for: an invitation, /write, or the provider's home", async () => {
    expect((await signIn(`?invitationId=${INVITATION}`)).response.headers.get("location")).toBe(`/host/invitations/${INVITATION}`);
    expect((await signIn(`?returnTo=${encodeURIComponent("/write/new?experience=sample-walk")}`)).response.headers.get("location")).toBe("/write/new?experience=sample-walk");
    expect((await signIn("?providerId=p_1")).response.headers.get("location")).toBe("/host/home?providerId=p_1");
    expect((await signIn(`?returnTo=${encodeURIComponent("https://evil.example.test")}`)).response.headers.get("location")).toBe("/host/home");
  });

  it("ends the session this browser held before, with its push", async () => {
    state.accounts!.readSession.mockResolvedValue({ hostAccountId: HOST, email: "e@example.test", sessionRef: "1f8fad5b-d9cb-469f-a165-70867728950e", authenticatedAtUtc: new Date().toISOString(), idleExpiresAtUtc: new Date(Date.now() + DAY).toISOString(), absoluteExpiresAtUtc: new Date(Date.now() + 2 * DAY).toISOString() });
    await signIn("", `${ACCOUNT_SESSION_COOKIE}=${OLD_SESSION_TOKEN}`);
    expect(state.accounts!.revokeSession).toHaveBeenCalledWith(expect.objectContaining({ sessionToken: OLD_SESSION_TOKEN }));
  });

  it("tells a NIHO account nobody registered, changes nothing, and still ends the connection", async () => {
    state.identities!.startSessionForNihoIdentity.mockResolvedValue({ kind: "not-linked" });
    const { response } = await signIn();
    expect(response.headers.get("location")).toBe("/host/auth/error?reason=unregistered");
    expect(setCookies(response).has(ACCOUNT_SESSION_COOKIE)).toBe(false);
    expect(setCookies(response).get(LOGIN_COOKIE)?.attributes).toMatch(/Max-Age=0/);
    expect(deleteCalls()).toHaveLength(1);
    expect(state.accounts!.revokeSession).not.toHaveBeenCalled();
  });

  it("keeps the name and photo of NIHO's exchange on the session whatever the entrance, and reads the photo of an uploaded image (#859)", async () => {
    const uploaded = { objectKey: "profile/icon/u1/a.png", signedUrl: "https://images.example.test/full.png", expiresAt: "2099-01-01T00:00:00.000Z", thumb: { objectKey: "thumb/v1/w256/a.webp", signedUrl: "https://images.example.test/thumb.webp", expiresAt: "2099-01-01T00:00:00.000Z", width: 256, format: "webp" } };
    handler = niho({ exchange: () => json(200, exchangeBody({ user: { displayName: "合成 ホスト", iconImage: uploaded } })) });
    // The host entrance and the writer's return take the same exchange: neither loses what NIHO gave.
    for (const query of ["", `?returnTo=${encodeURIComponent("/write")}`]) {
      state.identities!.startSessionForNihoIdentity.mockClear();
      await signIn(query);
      expect(state.identities!.startSessionForNihoIdentity).toHaveBeenCalledWith(expect.objectContaining({ profile: { displayName: "合成 ホスト", iconUrl: "https://images.example.test/thumb.webp" } }));
    }
  });

  it("signs in without a photo when the signed URL is longer than the stored column, and never carries it into an error or a log (#859)", async () => {
    const long = `https://images.example.test/icon.webp?X-Goog-Signature=${"a".repeat(1500)}`;
    handler = niho({ exchange: () => json(200, exchangeBody({ user: { displayName: "合成 ホスト", iconImage: { signedUrl: long, expiresAt: "2099-01-01T00:00:00.000Z" } } })) });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { response } = await signIn();
    expect(response.headers.get("location")).toBe("/host/home");
    expect(setCookies(response).get(ACCOUNT_SESSION_COOKIE)?.value).toBe(SESSION_TOKEN);
    expect(state.identities!.startSessionForNihoIdentity).toHaveBeenCalledWith(expect.objectContaining({ profile: { displayName: "合成 ホスト", iconUrl: null } }));
    expect([response.headers.get("location"), ...response.headers.getSetCookie(), ...log.mock.calls.flat().map(String)].join("\n")).not.toContain("X-Goog-Signature");
    log.mockRestore();
  });

  it("does not put a value that is not plain HTTPS on the session as a photo", async () => {
    for (const iconImage of [{ signedUrl: "http://images.example.test/a.png" }, { signedUrl: "https://user:pass@images.example.test/a.png" }, { objectKey: "no-url" }, "javascript:alert(1)", 42, []]) {
      handler = niho({ exchange: () => json(200, exchangeBody({ user: { displayName: "合成 ホスト", iconImage } })) });
      state.identities!.startSessionForNihoIdentity.mockClear();
      await signIn();
      expect(state.identities!.startSessionForNihoIdentity).toHaveBeenCalledWith(expect.objectContaining({ profile: { displayName: "合成 ホスト", iconUrl: null } }));
    }
  });

  it("carries the name and photo of a product invitation's sign-in to the session its acceptance opens", async () => {
    handler = niho({ exchange: () => json(200, exchangeBody({ user: { displayName: "合成 ホスト", iconImage: "https://images.example.test/op.png" } })) });
    state.identities!.startSessionForNihoIdentity.mockResolvedValue({ kind: "not-linked" });
    const operatorCookie = cookieSealer(state.config.hostSessionSecret, "product-operator-invitation")
      .seal({ v: 1, i: INVITATION, t: "b".repeat(43), x: Date.now() + 10 * 60_000 });
    const { response } = await signIn(`?invitationId=${INVITATION}`, `${OPERATOR_INVITATION_COOKIE}=${operatorCookie}`);
    const pending = setCookies(response).get(OPERATOR_INVITATION_IDENTITY_COOKIE)!;
    expect(decodeOperatorInvitationIdentityCookie(pending.value)).toMatchObject({ displayName: "合成 ホスト", iconUrl: "https://images.example.test/op.png" });
  });

  it("keeps a fresh NIHO identity pending until the product invitation is explicitly accepted", async () => {
    state.identities!.startSessionForNihoIdentity.mockResolvedValue({ kind: "not-linked" });
    const operatorToken = "b".repeat(43);
    const operatorCookie = cookieSealer(state.config.hostSessionSecret, "product-operator-invitation")
      .seal({ v: 1, i: INVITATION, t: operatorToken, x: Date.now() + 10 * 60_000 });
    const { response } = await signIn(`?invitationId=${INVITATION}`, `${OPERATOR_INVITATION_COOKIE}=${operatorCookie}`);
    expect(response.headers.get("location")).toBe(`/host/invitations/${INVITATION}`);
    expect(state.productOperators!.prepare).toHaveBeenCalledWith(INVITATION, operatorToken);
    expect(setCookies(response).has(ACCOUNT_SESSION_COOKIE)).toBe(false);
    const pending = setCookies(response).get(OPERATOR_INVITATION_IDENTITY_COOKIE)!;
    expect(pending.attributes).toMatch(/HttpOnly/);
    expect(pending.attributes).toMatch(/Secure/);
    expect(pending.attributes).toMatch(/SameSite=lax/i);
    expect(pending.attributes).toMatch(/Path=\/host/);
    expect(decodeOperatorInvitationIdentityCookie(pending.value)).toMatchObject({ invitationId: INVITATION, nihoUserId: NIHO_USER });
    expect([response.headers.get("location"), ...response.headers.getSetCookie()].join("\n")).not.toContain(NIHO_USER);
    expect(setCookies(response).get(LOGIN_COOKIE)?.attributes).toMatch(/Max-Age=0/);
  });

  it("does not create a pending operator identity without the matching prepared invitation cookie", async () => {
    state.identities!.startSessionForNihoIdentity.mockResolvedValue({ kind: "not-linked" });
    const { response } = await signIn(`?invitationId=${INVITATION}`);
    expect(response.headers.get("location")).toBe(`/host/auth/error?reason=invite-invalid&invitationId=${INVITATION}`);
    expect(state.productOperators!.prepare).not.toHaveBeenCalled();
    expect(setCookies(response).get(OPERATOR_INVITATION_IDENTITY_COOKIE)?.attributes).toMatch(/Max-Age=0/);
  });

  it("provisions an email-less hst only for a current writer returning to /write, and distinguishes revoke from outage", async () => {
    state.config.nihoWriterEnabled = true;
    state.identities!.startSessionForNihoIdentity.mockResolvedValue({ kind: "not-linked" });
    let result = await signIn(`?returnTo=${encodeURIComponent("/write")}`);
    expect(result.response.headers.get("location")).toBe("/write");
    expect(state.identities!.startWriterSessionForNihoIdentity).toHaveBeenCalledWith(expect.objectContaining({ nihoUserId: NIHO_USER }));
    // What NIHO's exchange handed over is kept on the writer's session too, so /host later shows the same name (#859).
    expect(state.identities!.startWriterSessionForNihoIdentity).toHaveBeenCalledWith(expect.objectContaining({ profile: { displayName: "合成 ホスト", iconUrl: null } }));
    expect(calls.some((call) => call.url.pathname === "/api/internal/editor-article-authority/check")).toBe(true);
    // A writer's browser is marked like a host's (#632): once bound, its later sign-ins open like any host account's.
    expect(setCookies(result.response).get(RETURNING_HOST_COOKIE)?.value).toBe("1");

    state.identities!.startWriterSessionForNihoIdentity.mockClear(); calls.length = 0;
    handler = niho({ authority: () => json(200, { version: 1, writer: false, links: [] }) });
    result = await signIn(`?returnTo=${encodeURIComponent("/write")}`);
    expect(result.response.headers.get("location")).toBe("/host/auth/error?reason=writer-revoked");
    expect(state.identities!.startWriterSessionForNihoIdentity).not.toHaveBeenCalled();

    calls.length = 0;
    handler = niho({ authority: () => json(503, { private: NIHO_USER }) });
    result = await signIn(`?returnTo=${encodeURIComponent("/write")}`);
    expect(result.response.headers.get("location")).toBe("/host/auth/error?reason=writer-unavailable");
    expect(result.response.headers.get("location")).not.toContain(NIHO_USER);
  });

  it("tells a suspended host account apart", async () => {
    state.identities!.startSessionForNihoIdentity.mockResolvedValue({ kind: "account-suspended" });
    const { response } = await signIn();
    expect(response.headers.get("location")).toBe("/host/auth/error?reason=suspended");
    expect(deleteCalls()).toHaveLength(1);
  });

  it("treats an expired or refused code as rejected, with no identity read and no connection to end", async () => {
    handler = niho({ exchange: () => json(400, { error: { reason: "code_expired" } }) });
    const { response } = await signIn();
    expect(response.headers.get("location")).toBe("/host/auth/error?reason=rejected");
    expect(calls.map((call) => call.url.pathname)).toEqual(["/api/auth/app-connect/exchange"]);
    expect(state.identities!.startSessionForNihoIdentity).not.toHaveBeenCalled();
  });

  it("tells NIHO being away from a refusal, ending the connection whenever there is one", async () => {
    handler = niho({ exchange: () => json(503, {}) });
    expect((await signIn()).response.headers.get("location")).toBe("/host/auth/error?reason=unavailable");
    expect(deleteCalls()).toHaveLength(0);

    handler = niho({ identity: () => json(401, { error: "unauthorized" }) });
    expect((await signIn()).response.headers.get("location")).toBe("/host/auth/error?reason=rejected");
    expect(deleteCalls()).toHaveLength(1);

    calls.length = 0;
    handler = niho({ identity: () => json(503, {}) });
    expect((await signIn()).response.headers.get("location")).toBe("/host/auth/error?reason=unavailable");
    expect(deleteCalls()).toHaveLength(1);

    calls.length = 0;
    // An identity answer of an unknown shape (a status other than ACTIVE) is not trusted.
    handler = niho({ identity: () => json(200, { nihoUserId: NIHO_USER, accountStatus: "SUSPENDED" }) });
    expect((await signIn()).response.headers.get("location")).toBe("/host/auth/error?reason=unavailable");
    expect(deleteCalls()).toHaveLength(1);
    expect(state.identities!.startSessionForNihoIdentity).not.toHaveBeenCalled();
  });

  it("is not stopped by NIHO failing to end the connection, and says nothing of the store's failure but its name", async () => {
    handler = niho({ remove: () => json(500, {}) });
    expect((await signIn()).response.headers.get("location")).toBe("/host/home");

    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.identities!.startSessionForNihoIdentity.mockRejectedValue(new Error(`database said ${NIHO_USER} ${ACCESS}`));
    handler = niho();
    const { response } = await signIn();
    expect(response.headers.get("location")).toBe("/host/auth/error?reason=unavailable");
    expect(setCookies(response).has(ACCOUNT_SESSION_COOKIE)).toBe(false);
    expect(errors.mock.calls.flat().join(" ")).not.toMatch(new RegExp(`${NIHO_USER}|${ACCESS}`));
    expect(deleteCalls().length).toBeGreaterThan(0);
  });

  it("refuses a return with a wrong state, a denial, a missing code or no login cookie, without calling NIHO", async () => {
    const { location, cookie } = await startLogin();
    const at = (query: string, cookieValue = cookie) => callback(new NextRequest(`${SITE}/host/auth/callback?${query}`, { headers: { cookie: cookieValue } }));
    expect((await at("code=c&state=wrong")).headers.get("location")).toBe("/host/auth/error?reason=state");
    expect((await at(`error=access_denied&state=${location.searchParams.get("state")}`)).headers.get("location")).toBe("/host/auth/error?reason=denied");
    expect((await at(`state=${location.searchParams.get("state")}`)).headers.get("location")).toBe("/host/auth/error?reason=rejected");
    expect((await at(`code=${"x".repeat(3000)}&state=${location.searchParams.get("state")}`)).headers.get("location")).toBe("/host/auth/error?reason=rejected");
    expect((await at(`code=c&state=${location.searchParams.get("state")}`, "")).headers.get("location")).toBe("/host/auth/error?reason=expired");
    expect(calls).toEqual([]);
  });
});

describe("the preview (mock mode)", () => {
  it("shows the not-registered page for a synthetic NIHO account nobody registered, and signs the usual host in otherwise", async () => {
    state.config.apiMode = "mock";
    state.config.hostAccountsEnabled = false;
    const unregistered = await mockLogin(new NextRequest(`${SITE}/host/auth/mock-login?mock=unregistered`));
    expect(unregistered.headers.get("location")).toBe("/host/auth/error?reason=unregistered");
    expect(unregistered.headers.getSetCookie()).toEqual([]);
    const usual = await mockLogin(new NextRequest(`${SITE}/host/auth/mock-login`));
    expect(usual.headers.get("location")).toBe("/host/home");
    state.config.hostNihoLoginEnabled = false;
    const off = await mockLogin(new NextRequest(`${SITE}/host/auth/mock-login?mock=unregistered`));
    expect(off.headers.get("location")).toBe("/host/home");
  });
});
