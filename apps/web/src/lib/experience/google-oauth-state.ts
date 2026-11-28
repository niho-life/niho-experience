import "server-only";
import { config } from "@/lib/config";
import { cookieSealer } from "@/lib/host/cookie-seal";

export const GOOGLE_OAUTH_COOKIE = "__Secure-niho_experience_google_oauth";
export const GOOGLE_OAUTH_COOKIE_PATH = "/host/calendar/google";
export const GOOGLE_OAUTH_MAX_AGE = 10 * 60;

export interface GoogleOAuthState {
  state: string;
  verifier: string;
  providerId: string;
  actorId: string;
  expiresAt: number;
}

const sealer = () => cookieSealer(config.hostSessionSecret, "google-calendar-oauth");

export function encodeGoogleOAuthState(value: GoogleOAuthState): string {
  // Keep the signed wire key readable by in-flight revisions; its value is an actor identity, not
  // necessarily a NIHO user ID. decodeGoogleOAuthState exposes only the canonical property.
  return sealer().seal({ state: value.state, verifier: value.verifier, providerId: value.providerId, nihoUserId: value.actorId, expiresAt: value.expiresAt });
}

export function decodeGoogleOAuthState(raw: string | undefined, now: number): GoogleOAuthState | null {
  const value = sealer().open(raw) as (Partial<GoogleOAuthState> & { nihoUserId?: unknown }) | null;
  const actorId = typeof value?.actorId === "string" ? value.actorId : typeof value?.nihoUserId === "string" ? value.nihoUserId : null;
  if (!value || (typeof value.actorId === "string" && typeof value.nihoUserId === "string" && value.actorId !== value.nihoUserId)
    || typeof value.state !== "string" || typeof value.verifier !== "string" || typeof value.providerId !== "string" || actorId === null || typeof value.expiresAt !== "number" || now >= value.expiresAt) return null;
  return { state: value.state, verifier: value.verifier, providerId: value.providerId, actorId, expiresAt: value.expiresAt };
}
