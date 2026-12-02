import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoreAccessDeniedError } from "@niho-experience/experience-store";

const state = vi.hoisted(() => ({
  config: { siteUrl: "https://experience.example.test" },
  mock: false,
  session: null as null | { kind: "experience"; hostAccountId: string; authenticatedAtUtc: string } | { kind: "niho" },
  reauthFails: false,
  repository: null as null | { close: ReturnType<typeof vi.fn> },
  revoked: [] as Array<[string, string | null]>,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: state.config }));
vi.mock("@/lib/experience/store-server", () => ({ providerClosureRepository: () => state.repository }));
vi.mock("@/lib/host/niho-identity-server", () => ({
  reauthenticationHref: async (_account: string, returnTo: string) => {
    if (state.reauthFails) throw new Error("synthetic");
    return `/host/auth/login?reauth=1&returnTo=${encodeURIComponent(returnTo)}`;
  },
}));
vi.mock("@/host/closure-server", () => ({ revokeClosedHostGoogle: async (providerId: string, sealed: string | null) => { state.revoked.push([providerId, sealed]); } }));
vi.mock("@/lib/host/server", () => ({
  isHostMock: () => state.mock,
  readHostSession: async () => state.session,
  noStoreJson: (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "private, no-store" } }),
}));

import { POST as closeHost } from "@/app/(host)/host/api/provider-closure/[providerId]/route";

const OWNER = `hst_${"01".repeat(16)}`;
const COMMAND = "10000000-0000-4000-8000-000000000001";
const context = { params: Promise.resolve({ providerId: "provider-a" }) };
const headers = { origin: state.config.siteUrl, "sec-fetch-site": "same-origin", "content-type": "application/json" };
const press = (body: unknown = { commandId: COMMAND, confirmName: "合成のホスト" }, url = "/host/api/provider-closure/provider-a", custom = headers) =>
  closeHost(new Request(`${state.config.siteUrl}${url}`, { method: "POST", headers: custom, body: JSON.stringify(body) }), context);

const signedIn = (minutesAgo: number) => ({ kind: "experience" as const, hostAccountId: OWNER, authenticatedAtUtc: new Date(Date.now() - minutesAgo * 60_000).toISOString() });

beforeEach(() => {
  state.mock = false;
  state.reauthFails = false;
  state.session = signedIn(5);
  state.revoked = [];
  state.repository = {
    close: vi.fn(async () => ({ outcome: "CLOSED", closedAtUtc: "2026-12-02T00:00:00.000Z", summary: {}, sealedGoogleRefreshToken: "v1.sealed" })),
  };
});

describe("closing a host (#942)", () => {
  it("closes as the session's OWNER with the command and the typed name, then ends the Google grant; the token never leaves the server", async () => {
    const response = await press();
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(JSON.parse(body)).toEqual({ outcome: "CLOSED" });
    expect(body).not.toContain("sealed");
    expect(state.repository?.close).toHaveBeenCalledWith({ providerId: "provider-a", hostAccountId: OWNER, commandId: COMMAND, confirmName: "合成のホスト" });
    expect(state.revoked).toEqual([["provider-a", "v1.sealed"]]);
  });

  it("answers a second press as done, what is still open as 409, and a wrong name as 400, without touching Google", async () => {
    state.repository!.close.mockResolvedValueOnce({ outcome: "ALREADY_CLOSED", closedAtUtc: "2026-12-02T00:00:00.000Z" });
    expect(await (await press()).json()).toEqual({ outcome: "ALREADY_CLOSED" });
    state.repository!.close.mockResolvedValueOnce({ outcome: "BLOCKED", blockers: [{ kind: "HOLDS", count: 1 }] });
    const blocked = await press();
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toEqual({ error: "blocked", blockers: [{ kind: "HOLDS", count: 1 }] });
    state.repository!.close.mockResolvedValueOnce({ outcome: "NAME_MISMATCH" });
    const wrong = await press();
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toEqual({ error: "name" });
    state.repository!.close.mockRejectedValueOnce(new StoreAccessDeniedError());
    expect((await press()).status).toBe(403);
    expect(state.revoked).toEqual([]);
  });

  it("asks for a sign-in within 30 minutes first, and brings the host back to やめたいとき; nothing is closed meanwhile", async () => {
    state.session = signedIn(31);
    const stale = await press();
    expect(stale.status).toBe(401);
    expect(await stale.json()).toEqual({ error: "reauth", href: `/host/auth/login?reauth=1&returnTo=${encodeURIComponent("/host/account#account-leave")}` });
    state.reauthFails = true;
    expect(await (await press()).json()).toEqual({ error: "reauth", href: `/host/auth/sign-in?reauth=1&next=${encodeURIComponent("/host/account#account-leave")}` });
    expect(state.repository?.close).not.toHaveBeenCalled();
    state.session = signedIn(29);
    expect((await press()).status).toBe(200);
  });

  it("refuses a cross-site request, a query, a malformed body, a NIHO-login session and a closed feature; the preview changes nothing", async () => {
    expect((await press(undefined, undefined, { ...headers, origin: "https://evil.example", "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await press(undefined, "/host/api/provider-closure/provider-a?as=someone")).status).toBe(400);
    for (const body of [{ commandId: "not-a-uuid", confirmName: "x" }, { commandId: COMMAND }, { commandId: COMMAND, confirmName: "x", hostAccountId: OWNER }, []]) {
      expect((await press(body)).status).toBe(400);
    }
    state.session = { kind: "niho" };
    expect((await press()).status).toBe(401);
    state.session = signedIn(5);
    state.repository = null;
    expect((await press()).status).toBe(404);
    state.mock = true;
    expect(await (await press()).json()).toEqual({ outcome: "CLOSED" });
    expect(state.revoked).toEqual([]);
  });
});
