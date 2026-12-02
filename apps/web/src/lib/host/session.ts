import type { CookieSealer } from "./cookie-seal";
import { ACCESS_TOKEN_MIN_REMAINING_MS, REFRESH_WINDOW_MS } from "./timing";

/**
 * The host/writer session: NIHO's scoped app-connect access token and rotating
 * refresh token, sealed in an HttpOnly cookie. The browser only sees expiry time.
 */
export const SESSION_COOKIE = "__Secure-niho_host_session";
export const LOGIN_COOKIE = "__Secure-niho_host_login";
/**
 * The host and writer are one same-origin authenticated surface. New NIHO
 * sessions therefore use one cookie at Path=/; the old /host-scoped cookie is
 * accepted only by the migration bridge and is cleared whenever a session is
 * written or removed.
 */
export const SESSION_COOKIE_PATH = "/";
export const LEGACY_SESSION_COOKIE_PATH = "/host";
export const LOGIN_COOKIE_PATH = "/host/auth";
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
export const LOGIN_MAX_AGE_SECONDS = 10 * 60;

/**
 * 自分でホスト登録する (Epic #700, #708, EXPERIENCE_HOST_SELF_REGISTRATION_ENABLED): a NIHO account that no host account is bound
 * to comes back from NIHO verified, and nothing is created yet. This sealed cookie carries what NIHO proved (the NIHO user ID, when
 * the person signed in there, the display name/photo and contact email NIHO shared for this registration) from the return to the registration
 * (`/host/start`, POST /host/api/registration) for 30 minutes. It holds no token, never reaches the browser's JavaScript, and is
 * cleared when the registration succeeds. Path=/host covers the two places that read it and no other part of the site.
 */
export const REGISTRATION_COOKIE = "__Secure-niho_host_registration";
/**
 * A mark with no content (#890): this browser started the sign-in for 「ホストとして登録」 (`intent=register`). It lives 30 minutes on /host/auth, longer than the
 * sign-in cookie (10 minutes), so that a sign-in that ran out says so on the error page and offers 「登録を続ける」. It holds no account and no identity;
 * the traveler's login mark (TRAVELER_LOGIN_HINT_COOKIE) is the same kind of thing.
 */
export const REGISTER_HINT_COOKIE = "__Secure-niho_host_register";
export const REGISTER_HINT_MAX_AGE_SECONDS = 30 * 60;
export const REGISTRATION_COOKIE_PATH = "/host";
export const REGISTRATION_MAX_AGE_SECONDS = 30 * 60;
/** What of NIHO's display name is kept: longer names are cut (the field in the form allows 100). */
export const REGISTRATION_DISPLAY_NAME_MAX = 80;
/** What of NIHO's contact email is kept for the editable registration field. */
export const REGISTRATION_EMAIL_MAX = 254;

/**
 * Experience host accounts (ADR 0003, EXPERIENCE_HOST_ACCOUNTS_ENABLED, docs/host-accounts.md). The session cookie holds
 * the store's opaque session token as is (only its SHA-256 is stored server-side); `__Host-` pins it to this origin and
 * Path=/. The link cookie holds the random value whose SHA-256 binds an emailed link to the browser that asked for it,
 * only on the auth path and for the link's 15 minutes.
 */
export const ACCOUNT_SESSION_COOKIE = "__Host-niho_host_account_session";
export const ACCOUNT_SESSION_COOKIE_PATH = "/";
export const LINK_BINDING_COOKIE = "__Secure-niho_host_link";
export const LINK_BINDING_COOKIE_PATH = "/host/auth";
export const LINK_BINDING_MAX_AGE_SECONDS = 15 * 60;
/**
 * Where a sign-in asked for by a sensitive change returns (設定 › 受取口座, ADR 0003 slice 3): the allowlisted path in
 * base64url, beside the link cookie on the auth path for the link's 15 minutes. Read again only through
 * hostReturnPathOrNull, so a forged value can only lead to the console's home.
 */
export const RETURN_PATH_COOKIE = "__Secure-niho_host_return";
/**
 * The invitation link's browser binding (Epic #591, #596): the random value whose SHA-256 the store keeps for the browser
 * that opened the link first, on the auth path only, for the invitation's days. The NIHO sign-in has to come back with it.
 */
export const INVITE_BINDING_COOKIE = "__Secure-niho_host_invite";
export const INVITE_BINDING_COOKIE_PATH = "/host/auth";
export const INVITE_BINDING_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
/** The same for a provider's team invitation (#636): its own cookie, so a team invitation never meets a host invitation's binding. */
export const TEAM_INVITE_BINDING_COOKIE = "__Secure-niho_host_team_invite";
export const TEAM_INVITE_BINDING_COOKIE_PATH = "/host/auth";
export const TEAM_INVITE_BINDING_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
/**
 * The returning host's mark (#632): this browser signed a host in with NIHO, and the session did not end with a logout. When
 * the console finds no session (idle or absolute expiry, a revoked session), a browser with the mark starts the NIHO sign-in
 * by itself, and NIHO passes a host who is still signed in there straight back. Logout clears it, so a logout is followed by the
 * entrance and its one button, never by a sign-in nobody asked for. The value is a fixed "1": nothing about who signed in.
 * `__Host-` and Path=/, since the console's pages read it; 400 days, the longest a browser keeps a cookie.
 */
export const RETURNING_HOST_COOKIE = "__Host-niho_host_returning";
export const RETURNING_HOST_COOKIE_PATH = "/";
export const RETURNING_HOST_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;
/** The automatic sign-in starts at most once in this many seconds, so a session that does not reopen cannot loop. */
export const AUTO_LOGIN_COOKIE = "__Secure-niho_host_auto_login";
export const AUTO_LOGIN_COOKIE_PATH = "/host/auth";
export const AUTO_LOGIN_INTERVAL_SECONDS = 2 * 60;
/** Browsers drop cookies whose name and value exceed 4096 bytes. */
export const COOKIE_BYTES_LIMIT = 4096;

const DISPLAY_NAME_MAX = 80;
const ICON_URL_MAX = 1024;

/**
 * Mock sessions only (`?mock=` on /host/auth/mock-login); mock-niho.ts maps them to the api-client mock's scenarios.
 * `calendar-revoked` is the default providers with the kitchen's Google Calendar access taken away in Google (#109);
 * `site-sales` the same providers, with 売上 read from a synthetic ledger of bookings made on this site (#91);
 * `site-bookings` the same providers, with 予約 showing synthetic bookings made on this site (#285, #84);
 * `search-off` the same providers, with 分析's search (Search Console, #950) not connected.
 */
export type HostMockScenario = "default" | "empty" | "payments-pending" | "calendar-revoked" | "cohost" | "site-sales" | "site-bookings" | "ota-bookings" | "search-off";
export const HOST_MOCK_SCENARIOS: readonly HostMockScenario[] = ["default", "empty", "payments-pending", "calendar-revoked", "cohost", "site-sales", "site-bookings", "ota-bookings", "search-off"];

/**
 * Where the sign-in started (#177). iOS and macOS Safari copy the browser's cookies into a home-screen
 * or Dock app when it is added, and NIHO ends the whole connection when an old refresh token is reused,
 * so inside the app only a session signed in there (`"app"`) is ever refreshed.
 */
export type HostSessionSurface = "app";

/**
 * A /host session: NIHO's app-connect tokens sealed in the cookie (the NIHO login), or an Experience host account's
 * server-side session (EXPERIENCE_HOST_ACCOUNTS_ENABLED, ADR 0003). Code that calls NIHO with the host's access token
 * takes `NihoHostSession` only, so an Experience session can never reach it.
 */
export type HostSession = NihoHostSession | ExperienceHostSession;

export interface NihoHostSession {
  kind: "niho";
  refreshToken: string;
  accessToken: string;
  /** Epoch ms. */
  accessTokenExpiresAt: number;
  connectionId: string;
  /** Epoch ms. NIHO ends the connection here regardless of refreshes. */
  connectionExpiresAt: number;
  /** Epoch ms. Sliding: 30 days after the last sign-in or refresh, never past the connection. */
  expiresAt: number;
  displayName: string;
  iconUrl: string | null;
  /** Synthetic sessions only (mock mode): which provider list the mock API returns. */
  mockScenario?: HostMockScenario;
  /** Signed in inside the installed app. Absent: a browser session, as every cookie from before #177. */
  surface?: HostSessionSurface;
}

/**
 * An Experience host account's session as the store read it for this request (HostAccounts.readSession): valid,
 * unexpired and the account ACTIVE. There is no NIHO token, nothing to refresh and no app surface: the cookie holds no
 * rotating secret, so a copy the OS made into the installed app is as good as the browser's.
 */
export interface ExperienceHostSession {
  readonly kind: "experience";
  /** The cookie's value: only to sign this session out. Never logged, never sent to the browser. */
  readonly sessionToken: string;
  /** `hst_` + 32 hex. It goes where a NIHO user ID went (`*_niho_user_id` columns) until they are renamed. */
  readonly hostAccountId: string;
  readonly email: string | null;
  /** Not a secret: names this session for push subscriptions and "sign out that device". */
  readonly sessionRef: string;
  /** When the host last proved the address with a link (sensitive changes ask for a recent one). */
  readonly authenticatedAtUtc: string;
  readonly idleExpiresAtUtc: string;
  readonly absoluteExpiresAtUtc: string;
  /** NIHO's session-scoped profile name, or "" when NIHO supplied none (never a stand-in word: `account-display.ts` decides what a screen shows). */
  readonly displayName: string;
  /** NIHO's session-scoped HTTPS profile photo, if it supplied one. */
  readonly iconUrl: string | null;
  readonly mockScenario?: undefined;
  readonly surface?: undefined;
}

export interface HostLoginState {
  verifier: string;
  state: string;
  providerId: string | null;
  preparationCaseId: string | null;
  invitationId?: string | null;
  /** An allowlisted same-origin page, revalidated again at the callback. */
  returnPath?: string | null;
  /** `/host/auth/login?surface=app`: the sign-in was started inside the installed app. */
  surface?: HostSessionSurface;
  /**
   * `link`: a signed-in host binds the NIHO account they sign in with to their host account (設定, Epic #591): the return
   * opens no session, it adds the binding to the one that is open. `invite`: the host opened an invitation link (#596):
   * the return binds the NIHO account to the invited host account and opens its session. `traveler`: a traveler logs in or
   * signs up (Epic #591, #597): the return opens the traveler's own session, never a host account's. `team-invite`: a person
   * opened a provider's team invitation (#636): the return finds or makes their host account, adds it to the team and opens its session.
   * `register`: the person pressed 「ホストとして登録」 (#708): the return is an ordinary sign-in, and a NIHO account with no host account
   * goes on to the registration instead of the 「登録されていません」 page.
   */
  purpose?: "link" | "invite" | "traveler" | "team-invite" | "register";
  /**
   * `link` only: the host account that asked to bind (the session that was open when the round trip started). The return binds
   * to this one and no other: a session that changed meanwhile (another tab signed in as someone else) is refused.
   */
  hostAccountId?: string;
  /** Binding of the signed NIHO ID token to this one login and its requested auth_time freshness. */
  nihoIdentity?: { nonce: string; maxAgeSeconds?: number };
  /** Epoch ms; the login cookie lives 10 minutes. */
  expiresAt: number;
}

interface SessionWire {
  v: 3;
  r: string;
  at: string;
  ate: number;
  c: string;
  ce: number;
  x: number;
  n: string;
  p?: string;
  m?: HostMockScenario;
  /** surface "app"; absent for browser sessions. */
  a?: 1;
}

interface LoginWire {
  v: 1;
  pv: string;
  s: string;
  pid?: string;
  pc?: string;
  ii?: string;
  rt?: string;
  sf?: 1;
  lk?: 1 | 2 | 3 | 4 | 5;
  ha?: string;
  ni?: HostLoginState["nihoIdentity"];
  x: number;
}

export class HostSessionTooLargeError extends Error {
  constructor() {
    super("The host session does not fit in one cookie");
  }
}

const isString = (value: unknown, max = 8192): value is string => typeof value === "string" && value.length > 0 && value.length <= max;
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

export function cleanDisplayName(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, DISPLAY_NAME_MAX).trim() : "";
}

/** Only plain https image URLs are kept; anything else falls back to the initial. */
export function cleanIconUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > ICON_URL_MAX) return null;
  try {
    const url = new URL(value);
    // The normalized form is what is stored, and it can be longer than what came in (percent-encoding): it must fit the column too (#859).
    return url.protocol === "https:" && !url.username && !url.password && url.href.length <= ICON_URL_MAX ? url.href : null;
  } catch {
    return null;
  }
}

/** Builds a session after sign-in or refresh; the 30-day window starts again. */
export function startSession(fields: Omit<NihoHostSession, "expiresAt" | "kind">, now: number): NihoHostSession {
  return { ...fields, kind: "niho", expiresAt: Math.min(now + SESSION_MAX_AGE_SECONDS * 1000, fields.connectionExpiresAt) };
}

export function sessionMaxAgeSeconds(session: NihoHostSession, now: number): number {
  return Math.max(0, Math.floor((session.expiresAt - now) / 1000));
}

/**
 * True while the session may be used for this request: for the NIHO login, while NIHO can still be called with the
 * stored scoped Web access token; an Experience session was checked by the store when it was read, so always.
 */
export function accessTokenUsable(session: HostSession, now: number): boolean {
  if (session.kind === "experience") return true;
  return session.accessTokenExpiresAt - now > ACCESS_TOKEN_MIN_REMAINING_MS;
}

/** True when /host/auth/refresh should rotate the NIHO access and refresh tokens. */
export function shouldRefresh(session: NihoHostSession, now: number): boolean {
  return session.accessTokenExpiresAt - now < REFRESH_WINDOW_MS;
}

/** The NIHO login's session, or null: for the features that call NIHO with the host's own access token. */
export function nihoSessionOrNull(session: HostSession | null): NihoHostSession | null {
  return session && session.kind !== "experience" ? session : null;
}

/**
 * Whether the installed app may use this session (#177): a NIHO session signed in there, or any Experience session (no
 * refresh token rotates, so the copy the OS made at install time cannot end the browser's).
 */
export function sessionUsableInApp(session: HostSession): boolean {
  return session.kind === "experience" || session.surface === "app";
}

/**
 * When the browser's HostSessionKeeper asks /host/auth/refresh next (epoch ms): the NIHO access token's expiry, or an
 * Experience session's idle end (never later than its absolute end; within setTimeout's range, 14 days at most).
 */
export function sessionKeeperExpiresAt(session: HostSession): number {
  if (session.kind !== "experience") return session.accessTokenExpiresAt;
  return Math.min(Date.parse(session.idleExpiresAtUtc), Date.parse(session.absoluteExpiresAtUtc));
}

/** Whether an Experience session proved its address recently enough for a sensitive change (ADR 0003: 30 minutes). */
export function recentlyAuthenticated(session: ExperienceHostSession, now: number, minutes: number): boolean {
  const at = Date.parse(session.authenticatedAtUtc);
  return Number.isFinite(at) && now - at <= minutes * 60_000;
}

export function cookieFits(name: string, value: string): boolean {
  return Buffer.byteLength(name) + Buffer.byteLength(value) <= COOKIE_BYTES_LIMIT;
}

export function encodeSession(sealer: CookieSealer, session: NihoHostSession): string {
  const wire: SessionWire = {
    v: 3,
    r: session.refreshToken,
    at: session.accessToken,
    ate: session.accessTokenExpiresAt,
    c: session.connectionId,
    ce: session.connectionExpiresAt,
    x: session.expiresAt,
    n: session.displayName,
    ...(session.iconUrl ? { p: session.iconUrl } : {}),
    ...(session.mockScenario ? { m: session.mockScenario } : {}),
    ...(session.surface === "app" ? { a: 1 as const } : {}),
  };
  let value = sealer.seal(wire);
  if (!cookieFits(SESSION_COOKIE, value) && wire.p) {
    // The face is optional; the tokens are not.
    delete wire.p;
    value = sealer.seal(wire);
  }
  if (!cookieFits(SESSION_COOKIE, value)) throw new HostSessionTooLargeError();
  return value;
}

/** A session that opens, has a connection and has not expired; otherwise null. */
export function decodeSession(sealer: CookieSealer, raw: string | undefined | null, now: number): NihoHostSession | null {
  const wire = sealer.open(raw) as Partial<SessionWire> | null;
  if (!wire || typeof wire !== "object" || wire.v !== 3) return null;
  if (!isString(wire.r) || !isString(wire.at) || !isString(wire.c, 256) || !isTime(wire.ate) || !isTime(wire.ce) || !isTime(wire.x)) return null;
  if (now >= wire.x || now >= wire.ce) return null;
  const scenario = HOST_MOCK_SCENARIOS.find((candidate) => candidate === wire.m);
  return {
    kind: "niho",
    refreshToken: wire.r,
    accessToken: wire.at,
    accessTokenExpiresAt: wire.ate,
    connectionId: wire.c,
    connectionExpiresAt: wire.ce,
    expiresAt: wire.x,
    displayName: cleanDisplayName(wire.n),
    iconUrl: cleanIconUrl(wire.p),
    ...(scenario ? { mockScenario: scenario } : {}),
    ...(wire.a === 1 ? { surface: "app" as const } : {}),
  };
}

export function encodeLoginState(sealer: CookieSealer, login: HostLoginState): string {
  const wire: LoginWire = { v: 1, pv: login.verifier, s: login.state, x: login.expiresAt, ...(login.providerId ? { pid: login.providerId } : {}), ...(login.preparationCaseId ? { pc: login.preparationCaseId } : {}), ...(login.invitationId ? { ii: login.invitationId } : {}), ...(login.returnPath ? { rt: login.returnPath } : {}), ...(login.surface === "app" ? { sf: 1 as const } : {}), ...(login.purpose === "link" ? { lk: 1 as const } : login.purpose === "invite" ? { lk: 2 as const } : login.purpose === "traveler" ? { lk: 3 as const } : login.purpose === "team-invite" ? { lk: 4 as const } : login.purpose === "register" ? { lk: 5 as const } : {}), ...(login.hostAccountId ? { ha: login.hostAccountId } : {}) };
  if (login.nihoIdentity) wire.ni = login.nihoIdentity;
  return sealer.seal(wire);
}

export function decodeLoginState(sealer: CookieSealer, raw: string | undefined | null, now: number): HostLoginState | null {
  const wire = sealer.open(raw) as Partial<LoginWire> | null;
  if (!wire || typeof wire !== "object" || wire.v !== 1) return null;
  if (!isString(wire.pv, 128) || !isString(wire.s, 128) || !isTime(wire.x) || now >= wire.x) return null;
  const nihoIdentity = wire.ni;
  if (nihoIdentity !== undefined && (!nihoIdentity || typeof nihoIdentity.nonce !== "string"
    || !/^[A-Za-z0-9_-]{43}$/.test(nihoIdentity.nonce)
    || (nihoIdentity.maxAgeSeconds !== undefined && (!Number.isSafeInteger(nihoIdentity.maxAgeSeconds)
      || nihoIdentity.maxAgeSeconds < 60 || nihoIdentity.maxAgeSeconds > 86_400)))) return null;
  const preparationCaseId = typeof wire.pc === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(wire.pc) ? wire.pc : null;
  const invitationId = typeof wire.ii === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(wire.ii) ? wire.ii : null;
  if (preparationCaseId && invitationId) return null;
  return { verifier: wire.pv, state: wire.s, providerId: isString(wire.pid, 64) ? wire.pid : null, preparationCaseId, ...(invitationId ? { invitationId } : {}), ...(isString(wire.rt, 300) ? { returnPath: wire.rt } : {}), ...(wire.sf === 1 ? { surface: "app" as const } : {}), ...(wire.lk === 1 ? { purpose: "link" as const } : wire.lk === 2 ? { purpose: "invite" as const } : wire.lk === 3 ? { purpose: "traveler" as const } : wire.lk === 4 ? { purpose: "team-invite" as const } : wire.lk === 5 ? { purpose: "register" as const } : {}), ...(typeof wire.ha === "string" && /^hst_[0-9a-f]{32}$/.test(wire.ha) ? { hostAccountId: wire.ha } : {}), ...(nihoIdentity ? { nihoIdentity } : {}), expiresAt: wire.x };
}

/** HttpOnly, Secure, SameSite=Lax; the caller supplies the narrowest compatible path. */
export function hostCookieOptions(path: string, maxAge: number) {
  return { httpOnly: true, secure: true, sameSite: "lax" as const, path, maxAge };
}

/** What NIHO proved at the return, kept between it and the registration (REGISTRATION_COOKIE). */
export interface HostRegistrationState {
  /** NIHO's stable user ID: only ever in this sealed cookie and on its way to the store. */
  nihoUserId: string;
  /** When the person signed in at NIHO (epoch ms), never later than the return. The store judges how recent. */
  authTimeMs: number;
  /** The short-lived, cleaned NIHO display name used to open the new host's first session. */
  displayName: string | null;
  /** The short-lived, cleaned NIHO photo URL used to open the new host's first session. */
  iconUrl?: string | null;
  /** NIHO's optional contact email, held only for the editable registration field and confirmation flow. */
  notificationEmail?: string | null;
  /** Epoch ms; the cookie lives 30 minutes. */
  expiresAt: number;
}

interface RegistrationWire {
  v: 1;
  u: string;
  t: number;
  n?: string;
  p?: string;
  e?: string;
  x: number;
}

function cleanRegistrationEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim();
  return email.length > 0 && email.length <= REGISTRATION_EMAIL_MAX && !/[\s\u0000-\u001f\u007f]/.test(email) && email.includes("@")
    ? email : null;
}

export function encodeRegistration(sealer: CookieSealer, registration: HostRegistrationState): string {
  const name = cleanDisplayName(registration.displayName).slice(0, REGISTRATION_DISPLAY_NAME_MAX);
  const iconUrl = cleanIconUrl(registration.iconUrl);
  const email = cleanRegistrationEmail(registration.notificationEmail);
  const wire: RegistrationWire = {
    v: 1,
    u: registration.nihoUserId,
    t: registration.authTimeMs,
    x: registration.expiresAt,
    ...(name ? { n: name } : {}),
    ...(iconUrl ? { p: iconUrl } : {}),
    ...(email ? { e: email } : {}),
  };
  return sealer.seal(wire);
}

/** The registration the cookie holds, or null for none, a forged or old one. */
export function decodeRegistration(sealer: CookieSealer, raw: string | undefined | null, now: number): HostRegistrationState | null {
  const wire = sealer.open(raw) as Partial<RegistrationWire> | null;
  if (!wire || typeof wire !== "object" || wire.v !== 1) return null;
  if (!isString(wire.u, 256) || !isTime(wire.t) || !isTime(wire.x) || now >= wire.x) return null;
  const email = cleanRegistrationEmail(wire.e);
  return {
    nihoUserId: wire.u,
    authTimeMs: wire.t,
    displayName: wire.n === undefined ? null : cleanDisplayName(wire.n).slice(0, REGISTRATION_DISPLAY_NAME_MAX) || null,
    iconUrl: cleanIconUrl(wire.p),
    ...(email ? { notificationEmail: email } : {}),
    expiresAt: wire.x,
  };
}
