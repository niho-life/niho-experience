import type { NextResponse } from "next/server";
import { config } from "@/lib/config";
import { cookieSealer } from "./cookie-seal";
import { cleanDisplayName, cleanIconUrl, cookieFits, hostCookieOptions } from "./session";

export const OPERATOR_INVITATION_COOKIE = "__Secure-niho_operator_invitation";
export const OPERATOR_INVITATION_COOKIE_PATH = "/host";
export const OPERATOR_INVITATION_MAX_AGE_SECONDS = 10 * 60;
export const OPERATOR_INVITATION_IDENTITY_COOKIE = "__Secure-niho_operator_invitation_identity";

export interface OperatorInvitationCookie {
  readonly invitationId: string;
  readonly token: string;
  readonly expiresAt: number;
}

interface Wire { readonly v: 1; readonly i: string; readonly t: string; readonly x: number }
const sealer = () => cookieSealer(config.hostSessionSecret, "product-operator-invitation");
const identitySealer = () => cookieSealer(config.hostSessionSecret, "product-operator-identity");

export function encodeOperatorInvitationCookie(value: OperatorInvitationCookie): string {
  const sealed = sealer().seal({ v: 1, i: value.invitationId, t: value.token, x: value.expiresAt } satisfies Wire);
  if (!cookieFits(OPERATOR_INVITATION_COOKIE, sealed)) throw new Error("Invitation cookie is too large");
  return sealed;
}

export function decodeOperatorInvitationCookie(raw: string | null | undefined, now = Date.now()): OperatorInvitationCookie | null {
  const wire = sealer().open(raw) as Partial<Wire> | null;
  if (!wire || wire.v !== 1 || typeof wire.i !== "string" || typeof wire.t !== "string" || typeof wire.x !== "number" || now >= wire.x) return null;
  if (!/^[0-9a-f-]{36}$/i.test(wire.i) || !/^[A-Za-z0-9_-]{43}$/.test(wire.t)) return null;
  return { invitationId: wire.i, token: wire.t, expiresAt: wire.x };
}

export function setOperatorInvitationCookie(response: NextResponse, value: OperatorInvitationCookie, now = Date.now()): void {
  const maxAge = Math.max(0, Math.min(OPERATOR_INVITATION_MAX_AGE_SECONDS, Math.floor((value.expiresAt - now) / 1000)));
  response.cookies.set(OPERATOR_INVITATION_COOKIE, encodeOperatorInvitationCookie(value), hostCookieOptions(OPERATOR_INVITATION_COOKIE_PATH, maxAge));
}

export function clearOperatorInvitationCookie(response: NextResponse): void {
  response.cookies.set(OPERATOR_INVITATION_COOKIE, "", hostCookieOptions(OPERATOR_INVITATION_COOKIE_PATH, 0));
}

/** NIHO's just-verified identity, held only until the invitee explicitly accepts this product invitation. */
export interface OperatorInvitationIdentityCookie {
  readonly invitationId: string;
  readonly nihoUserId: string;
  readonly authenticatedAtUtc: string;
  /** NIHO's name and photo for this sign-in (display only; null when NIHO gave none). Kept only until the acceptance opens the session. */
  readonly displayName: string | null;
  readonly iconUrl: string | null;
  readonly expiresAt: number;
}

interface IdentityWire { readonly v: 1; readonly i: string; readonly u: string; readonly a: string; readonly x: number; readonly n?: string; readonly p?: string }

export function decodeOperatorInvitationIdentityCookie(raw: string | null | undefined, now = Date.now()): OperatorInvitationIdentityCookie | null {
  const wire = identitySealer().open(raw) as Partial<IdentityWire> | null;
  if (!wire || wire.v !== 1 || typeof wire.i !== "string" || typeof wire.u !== "string" || wire.u.length < 1 || wire.u.length > 256
    || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(wire.u) || /^(?:hst|sel)_/.test(wire.u)
    || typeof wire.a !== "string" || !Number.isFinite(Date.parse(wire.a)) || new Date(wire.a).toISOString() !== wire.a
    || typeof wire.x !== "number" || now >= wire.x) return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(wire.i)) return null;
  return {
    invitationId: wire.i,
    nihoUserId: wire.u,
    authenticatedAtUtc: wire.a,
    displayName: cleanDisplayName(wire.n) || null,
    iconUrl: cleanIconUrl(wire.p),
    expiresAt: wire.x,
  };
}

export function setOperatorInvitationIdentityCookie(response: NextResponse, value: OperatorInvitationIdentityCookie, now = Date.now()): void {
  const base = { v: 1, i: value.invitationId, u: value.nihoUserId, a: value.authenticatedAtUtc, x: value.expiresAt } as const;
  const withProfile = identitySealer().seal({
    ...base,
    ...(value.displayName ? { n: value.displayName } : {}),
    ...(value.iconUrl ? { p: value.iconUrl } : {}),
  } satisfies IdentityWire);
  // The name and photo are only for display: when they would not fit, the identity goes alone rather than failing the invitation.
  const sealed = cookieFits(OPERATOR_INVITATION_IDENTITY_COOKIE, withProfile) ? withProfile : identitySealer().seal(base satisfies IdentityWire);
  if (!cookieFits(OPERATOR_INVITATION_IDENTITY_COOKIE, sealed)) throw new Error("Invitation identity cookie is too large");
  const maxAge = Math.max(0, Math.min(OPERATOR_INVITATION_MAX_AGE_SECONDS, Math.floor((value.expiresAt - now) / 1000)));
  response.cookies.set(OPERATOR_INVITATION_IDENTITY_COOKIE, sealed, hostCookieOptions(OPERATOR_INVITATION_COOKIE_PATH, maxAge));
}

export function clearOperatorInvitationIdentityCookie(response: NextResponse): void {
  response.cookies.set(OPERATOR_INVITATION_IDENTITY_COOKIE, "", hostCookieOptions(OPERATOR_INVITATION_COOKIE_PATH, 0));
}
