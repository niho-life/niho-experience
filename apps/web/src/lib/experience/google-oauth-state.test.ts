import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: { hostSessionSecret: "synthetic-google-state-secret-0123456789" } }));

import { cookieSealer } from "@/lib/host/cookie-seal";
import { decodeGoogleOAuthState, encodeGoogleOAuthState } from "./google-oauth-state";

const NOW = 1_800_000_000_000;

describe("Google OAuth actor state", () => {
  it("uses actorId in code while keeping the signed wire key readable by old revisions", () => {
    const sealed = encodeGoogleOAuthState({ state: "state", verifier: "verifier", providerId: "provider-a", actorId: "hst_actor", expiresAt: NOW + 60_000 });
    expect(cookieSealer("synthetic-google-state-secret-0123456789", "google-calendar-oauth").open(sealed)).toEqual({
      state: "state", verifier: "verifier", providerId: "provider-a", nihoUserId: "hst_actor", expiresAt: NOW + 60_000,
    });
    expect(decodeGoogleOAuthState(sealed, NOW)).toEqual({ state: "state", verifier: "verifier", providerId: "provider-a", actorId: "hst_actor", expiresAt: NOW + 60_000 });
  });

  it("reads a state cookie already issued with the previous field name", () => {
    const previous = cookieSealer("synthetic-google-state-secret-0123456789", "google-calendar-oauth").seal({
      state: "state", verifier: "verifier", providerId: "provider-a", nihoUserId: "hst_actor", expiresAt: NOW + 60_000,
    });
    expect(decodeGoogleOAuthState(previous, NOW)?.actorId).toBe("hst_actor");
  });
});
