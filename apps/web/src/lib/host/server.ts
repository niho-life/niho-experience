import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { NextResponse } from "next/server";
import { createExperienceHostApiClient as createLegacyExperienceHostApiClient, type ExperienceHostApiClient } from "@niho-experience/api-client/legacy-host";
import { createExperienceHostApiClient as createSelectedExperienceHostApiClient, type ExperienceHostApiClient as SelectedExperienceHostApiClient } from "@niho-experience/api-client/host";
import { createMockExperienceHostFetch, MOCK_EXPERIENCE_HOST_SERVICE_TOKEN } from "@niho-experience/api-client/host/mock";
import { config } from "@/lib/config";
import { cookieSealer } from "./cookie-seal";
import { createMockHostFetch, MOCK_ACCESS_TOKEN_PREFIX, mockToken } from "./mock-niho";
import { refreshConnection, type NihoAuthDeps } from "./niho-auth";
import { usableProviders, type HostProvider } from "./providers";
import { listExperienceHostProviders, readExperienceHostSession } from "./accounts";
import {
  ACCOUNT_SESSION_COOKIE,
  decodeSession,
  decodeRegistration,
  encodeLoginState,
  encodeRegistration,
  encodeSession,
  hostCookieOptions,
  accessTokenUsable,
  LOGIN_COOKIE,
  LOGIN_COOKIE_PATH,
  LOGIN_MAX_AGE_SECONDS,
  LEGACY_SESSION_COOKIE_PATH,
  REGISTER_HINT_COOKIE,
  REGISTER_HINT_MAX_AGE_SECONDS,
  REGISTRATION_COOKIE,
  REGISTRATION_COOKIE_PATH,
  REGISTRATION_MAX_AGE_SECONDS,
  SESSION_COOKIE,
  SESSION_COOKIE_PATH,
  sessionMaxAgeSeconds,
  startSession,
  type HostLoginState,
  type HostRegistrationState,
  type HostSession,
  type NihoHostSession,
} from "./session";
import { experiencePublicationRepository } from "@/lib/experience/store-server";
import { experienceHostServiceIdToken as issueExperienceHostServiceIdToken, experienceNihoLoginServiceIdToken as issueNihoLoginServiceIdToken } from "@/lib/niho/service-identity";

export const isHostMock = () => config.apiMode === "mock";
export const siteOrigin = () => new URL(config.siteUrl).origin;
export const sessionSealer = () => cookieSealer(config.hostSessionSecret, "session");
export const loginSealer = () => cookieSealer(config.hostSessionSecret, "login");
export const registrationSealer = () => cookieSealer(config.hostSessionSecret, "host-registration");

/** Every host route and page is a 404 until HOST_CONSOLE_ENABLED=true. */
export function requireHostConsole() {
  if (!config.hostConsoleEnabled) notFound();
}

/**
 * The signed-in host/writer for this request, or null. Read once per request. With Experience host accounts
 * (EXPERIENCE_HOST_ACCOUNTS_ENABLED) only their session cookie counts, read from the experience DB (a store failure
 * throws); otherwise only the NIHO login's sealed cookie.
 */
export const readHostSession = cache(async (): Promise<HostSession | null> => {
  if (!config.hostConsoleEnabled) return null;
  const jar = await cookies();
  if (config.hostAccountsEnabled) return readExperienceHostSession(jar.get(ACCOUNT_SESSION_COOKIE)?.value);
  return decodeSession(sessionSealer(), jar.get(SESSION_COOKIE)?.value, Date.now());
});

/**
 * The console's sign-in buttons: 「NIHO アカウントでログイン」 when NIHO proves the host (Epic #591), 「メールでログイン」 with
 * Experience host accounts and the emailed link, 「NIHO でログイン」 with the former NIHO-token login.
 */
export function hostLoginLabel(): string {
  if (config.hostNihoLoginEnabled) return "NIHO アカウントでログイン";
  return config.hostAccountsEnabled ? "メールでログイン" : "NIHO でログイン";
}

export function nihoAuthDeps(): NihoAuthDeps {
  return { fetch, nihoOrigin: config.nihoWebOrigin, serviceIdToken: serviceIdTokenOrNull, nihoLoginServiceIdToken: nihoLoginServiceIdTokenOrNull };
}

/**
 * Experience's service ID token for the NIHO calls of a log in (the exchange, the connection's end), or null: not configured
 * (no NIHO service audience: the former token login), or not issued. An issuing failure never stops the log in (NIHO then counts
 * the call by IP, as before) but is logged, by its class only: never the token.
 */
async function serviceIdTokenOrNull(): Promise<string | null> {
  if (!isHostMock() && !config.nihoExperienceHostCommonContractAudience) return null;
  try {
    return await experienceHostServiceIdToken();
  } catch (error) {
    console.error(`[niho-auth] service ID token not issued: ${error instanceof Error ? error.name : "unknown error"}`);
    return null;
  }
}

async function nihoLoginServiceIdTokenOrNull(): Promise<string | null> {
  if (!isHostMock() && !config.nihoLoginServiceAudience) return null;
  try {
    return await issueNihoLoginServiceIdToken();
  } catch (error) {
    console.error(`[niho-auth] NIHO Login service ID token not issued: ${error instanceof Error ? error.name : "unknown error"}`);
    return null;
  }
}

/** NIHO request transport: the real origin in http mode, the synthetic one in mock mode. */
export function nihoApiFetch(session: NihoHostSession): typeof fetch {
  return isHostMock() ? createMockHostFetch(session.mockScenario ?? "default") : fetch;
}

/** Fixed-audience Google identity for the Experience BFF; never contains a host's NIHO access token. */
export async function experienceHostServiceIdToken(): Promise<string> {
  if (isHostMock()) return MOCK_EXPERIENCE_HOST_SERVICE_TOKEN;
  return issueExperienceHostServiceIdToken();
}

export type NihoIdentityLookup = { ok: true; nihoUserId: string } | { ok: false; reason: "rejected" | "unavailable" };

/**
 * Who the NIHO connection that was just exchanged belongs to: Host v1 `identity` (the NIHO user ID of an `ACTIVE`
 * account), with Experience's service ID token beside the access token. `rejected`: NIHO refused the token or the
 * account (4xx other than a timeout or a rate limit); `unavailable`: try again later. Neither carries the token.
 */
export async function lookupNihoIdentity(accessToken: string): Promise<NihoIdentityLookup> {
  try {
    const client = createSelectedExperienceHostApiClient({
      nihoWebOrigin: config.nihoWebOrigin,
      accessToken,
      serviceIdToken: await experienceHostServiceIdToken(),
      fetch,
    });
    const identity = await client.getIdentity();
    if (identity.ok) return { ok: true, nihoUserId: identity.data.nihoUserId };
    if (identity.kind === "error" && identity.status >= 400 && identity.status < 500 && identity.status !== 408 && identity.status !== 429) return { ok: false, reason: "rejected" };
    return { ok: false, reason: "unavailable" };
  } catch {
    // An unusable service identity or origin: the same as NIHO being away, and never the token.
    return { ok: false, reason: "unavailable" };
  }
}

export type ProvidersLoad =
  /** The authenticated actor ID can be a NIHO identity or an Experience host-account ID. */
  | { status: "ok"; actorId: string; providers: HostProvider[] }
  | { status: "signed-out" }
  /** The NIHO Web access token is (nearly) expired: the browser refreshes, then reloads. */
  | { status: "refresh" }
  /** NIHO refused a token we thought valid (connection ended elsewhere). */
  | { status: "rejected" }
  | { status: "error" };

/** Legacy provider client for synthetic preview only; live consumers use the selected Host v1 client. */
export function hostApiClient(session: NihoHostSession): ExperienceHostApiClient {
  if (!isHostMock()) throw new Error("NIHO legacy host operations are outside contract v1.0.0");
  return createLegacyExperienceHostApiClient({
    nihoWebOrigin: config.nihoWebOrigin,
    accessToken: session.accessToken,
    fetch: nihoApiFetch(session),
  });
}

/** NIHO host common contract v1.0.0: identity and legacy Connect projection only. */
export async function selectedHostApiClient(session: NihoHostSession, options: { legacyProviderId?: string } = {}): Promise<SelectedExperienceHostApiClient> {
  const serviceIdToken = await experienceHostServiceIdToken();
  const apiFetch = isHostMock()
    ? createMockExperienceHostFetch({
      accessToken: session.accessToken,
      serviceIdToken,
      legacyProviderId: options.legacyProviderId,
      stripeAccountId: session.mockScenario === "payments-pending" ? null : undefined,
      connectReady: session.mockScenario !== "payments-pending",
      reuseConsentAccepted: session.mockScenario !== "payments-pending",
    })
    : fetch;
  return createSelectedExperienceHostApiClient({
    nihoWebOrigin: config.nihoWebOrigin,
    accessToken: session.accessToken,
    serviceIdToken,
    fetch: apiFetch,
  });
}

/**
 * Resolve the signed-in identity to local Experience seller memberships without request memoization: the NIHO identity
 * (Host v1) with the NIHO login, or the Experience host account's memberships in the experience DB, with no call to NIHO.
 */
export async function loadHostProvidersFresh(): Promise<ProvidersLoad> {
  let session: HostSession | null;
  try { session = await readHostSession(); }
  catch { return { status: "error" }; }
  if (!session) return { status: "signed-out" };
  if (session.kind === "experience") {
    try {
      const providers = await listExperienceHostProviders(session);
      return providers ? { status: "ok", actorId: session.hostAccountId, providers } : { status: "error" };
    } catch {
      return { status: "error" };
    }
  }
  if (!accessTokenUsable(session, Date.now())) return { status: "refresh" };
  try {
    const identityResult = await (await selectedHostApiClient(session)).getIdentity();
    if (!identityResult.ok) {
      if (identityResult.kind === "error" && identityResult.status === 401) return { status: "rejected" };
      return { status: "error" };
    }
    if (isHostMock()) {
      // Keep the existing synthetic scenarios (empty, payments-pending, cohost, etc.) in
      // preview without reopening the legacy provider directory in the live HTTP contract.
      const legacyMock = createLegacyExperienceHostApiClient({
        nihoWebOrigin: config.nihoWebOrigin,
        accessToken: session.accessToken,
        fetch: nihoApiFetch(session),
      });
      const preview = await legacyMock.listExperienceProviders();
      if (!preview.ok) {
        if (preview.kind === "error" && preview.status === 401) return { status: "rejected" };
        return { status: "error" };
      }
      const providers = usableProviders(preview.data.providers.map((provider) => ({
        id: provider.id,
        legacyProviderId: provider.id,
        displayName: provider.displayName,
        memberRole: session.mockScenario === "cohost" && provider.id === "sample-provider-kitchen" ? "COHOST" as const : provider.memberRole,
        actorId: identityResult.data.nihoUserId,
        singleMember: provider.memberRole === "OWNER" && session.mockScenario !== "cohost",
        kind: provider.kind,
        bio: provider.bio,
        sellerDisclosureUrl: provider.sellerDisclosureUrl,
        reviewStatus: provider.reviewStatus,
        consentVersion: provider.consentVersion,
        paymentReuseSourceSpotId: provider.paymentReuseSourceSpotId,
      })));
      return { status: "ok", actorId: identityResult.data.nihoUserId, providers };
    }
    const repository = experiencePublicationRepository();
    if (!repository) return { status: "error" };
    const nihoUserId = identityResult.data.nihoUserId;
    let members = await repository.listHostProviders(nihoUserId);
    if (members.length === 0 && config.experienceHostPublicationApiEnabled) {
      // The console must bind a pre-provisioned seller before its first product page can
      // render. Waiting for a product API call strands that seller on the register prompt.
      const binding = await repository.ensureMappedOwnerMembership(nihoUserId);
      if (binding.kind === "ambiguous" || binding.kind === "membership-conflict") return { status: "error" };
      if (binding.kind === "linked" || binding.kind === "already-owner") members = await repository.listHostProviders(nihoUserId);
    }
    const providers = usableProviders(members.map((member) => ({
      id: member.providerId,
      legacyProviderId: member.legacyProviderId,
      displayName: member.providerDisplayName,
      memberRole: member.memberRole,
      actorId: identityResult.data.nihoUserId,
      ...(member.singleMember === undefined ? {} : { singleMember: member.singleMember }),
    })));
    return { status: "ok", actorId: identityResult.data.nihoUserId, providers };
  } catch {
    // A misconfigured origin or an unusable token: show the error state, never the token.
    return { status: "error" };
  }
}

/** Normal host reads share one identity and membership projection within a request. */
export const loadHostProviders = cache(loadHostProvidersFresh);

export type Renewal =
  | { outcome: "refreshed"; session: NihoHostSession }
  /** NIHO ended the connection (expired, revoked, or an old refresh token): sign in again. */
  | { outcome: "rejected" }
  /** Try again later. Store `session`: NIHO may already have rotated the refresh token. */
  | { outcome: "unavailable"; session: NihoHostSession };

/**
 * Exchanges the connection's refresh token for a new one and a new NIHO Web access token.
 * Only /host/auth/refresh (serialised by the browser across tabs) and logout call this.
 */
export async function renewSession(session: NihoHostSession): Promise<Renewal> {
  if (isHostMock()) {
    const now = Date.now();
    return { outcome: "refreshed", session: startSession({ ...session, refreshToken: mockToken("mock-refresh-token."), accessToken: mockToken(MOCK_ACCESS_TOKEN_PREFIX), accessTokenExpiresAt: now + MOCK_ACCESS_TOKEN_TTL_MS }, now) };
  }
  const deps = nihoAuthDeps();
  const refreshed = await refreshConnection(deps, session.refreshToken);
  if (!refreshed.ok) return refreshed.reason === "rejected" ? { outcome: "rejected" } : { outcome: "unavailable", session };
  const rotated: NihoHostSession = { ...session, refreshToken: refreshed.value.refreshToken, connectionExpiresAt: refreshed.value.connectionExpiresAt };
  return { outcome: "refreshed", session: startSession({ ...rotated, accessToken: refreshed.value.accessToken, accessTokenExpiresAt: refreshed.value.accessTokenExpiresAt }, Date.now()) };
}

export const MOCK_ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;

const NO_STORE = "private, no-store";

export function noStoreJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "cache-control": NO_STORE, "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow" } });
}

/** Host routes answer 404 while the console is off (and mock-only routes in http mode). */
export function hostNotFound(): NextResponse {
  return noStoreJson({ error: "not_found" }, 404);
}

/** 303 to a path on this site. A relative Location keeps redirects right behind any proxy. */
export function seeOther(location: string): NextResponse {
  return new NextResponse(null, { status: 303, headers: { location, "cache-control": NO_STORE } });
}

export function setSessionCookie(response: NextResponse, session: NihoHostSession, now: number) {
  // ResponseCookies keys by name and cannot retain two paths for one name.
  // Serialize the root cookie on a temporary response, then append both raw
  // headers. The sole live cookie stays last for simple cookie parsers.
  const serialized = new NextResponse();
  serialized.cookies.set(SESSION_COOKIE, encodeSession(sessionSealer(), session), hostCookieOptions(SESSION_COOKIE_PATH, sessionMaxAgeSeconds(session, now)));
  response.headers.append("set-cookie", `${SESSION_COOKIE}=; Path=${LEGACY_SESSION_COOKIE_PATH}; Max-Age=0; Secure; HttpOnly; SameSite=Lax`);
  response.headers.append("set-cookie", serialized.headers.get("set-cookie")!);
}

export function clearSessionCookie(response: NextResponse) {
  // Deleting a __Secure- cookie needs the same Secure attribute and path. Clear
  // both the current scope and the one issued before /write shared the login.
  const serialized = new NextResponse();
  serialized.cookies.set(SESSION_COOKIE, "", hostCookieOptions(SESSION_COOKIE_PATH, 0));
  response.headers.append("set-cookie", `${SESSION_COOKIE}=; Path=${LEGACY_SESSION_COOKIE_PATH}; Max-Age=0; Secure; HttpOnly; SameSite=Lax`);
  response.headers.append("set-cookie", serialized.headers.get("set-cookie")!);
}

export function setLoginCookie(response: NextResponse, login: HostLoginState) {
  response.cookies.set(LOGIN_COOKIE, encodeLoginState(loginSealer(), login), hostCookieOptions(LOGIN_COOKIE_PATH, LOGIN_MAX_AGE_SECONDS));
}

export function clearLoginCookie(response: NextResponse) {
  response.cookies.set(LOGIN_COOKIE, "", hostCookieOptions(LOGIN_COOKIE_PATH, 0));
}

/** 自分でホスト登録する (#708): what NIHO proved, sealed for 30 minutes on /host only (REGISTRATION_COOKIE). Nothing is created yet. */
export function setRegistrationCookie(response: NextResponse, registration: HostRegistrationState) {
  response.cookies.set(REGISTRATION_COOKIE, encodeRegistration(registrationSealer(), registration), hostCookieOptions(REGISTRATION_COOKIE_PATH, REGISTRATION_MAX_AGE_SECONDS));
}

/** See REGISTER_HINT_COOKIE: on the auth path, for 30 minutes. */
export function setRegisterHint(response: NextResponse) {
  response.cookies.set(REGISTER_HINT_COOKIE, "1", hostCookieOptions("/host/auth", REGISTER_HINT_MAX_AGE_SECONDS));
}

export function clearRegisterHint(response: NextResponse) {
  response.cookies.set(REGISTER_HINT_COOKIE, "", hostCookieOptions("/host/auth", 0));
}

export function clearRegistrationCookie(response: NextResponse) {
  response.cookies.set(REGISTRATION_COOKIE, "", hostCookieOptions(REGISTRATION_COOKIE_PATH, 0));
}

/** The registration a cookie value holds, or null for none, an old (over 30 minutes), forged or other-purpose one. */
export function readRegistration(value: string | undefined, now = Date.now()): HostRegistrationState | null {
  return decodeRegistration(registrationSealer(), value, now);
}
