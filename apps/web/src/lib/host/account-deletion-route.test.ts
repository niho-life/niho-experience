import type { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoreAccessDeniedError } from "@niho-experience/experience-store";

const state = vi.hoisted(() => ({
  config: { siteUrl: "https://experience.example.test", japaneseSiteEnabled: true },
  mock: false,
  session: null as null | { kind: "experience"; hostAccountId: string; authenticatedAtUtc: string } | { kind: "niho" },
  repository: null as null | { delete: ReturnType<typeof vi.fn> },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: state.config }));
vi.mock("@/lib/experience/store-server", () => ({ hostAccountDeletionRepository: () => state.repository }));
vi.mock("@/lib/host/niho-identity-server", () => ({
  reauthenticationHref: async (_account: string, returnTo: string) => `/host/auth/login?reauth=1&returnTo=${encodeURIComponent(returnTo)}`,
}));
vi.mock("@/lib/host/server", async () => {
  const { NextResponse: Response } = await import("next/server");
  const clear = (name: string) => (response: NextResponse) => response.cookies.set(name, "", { maxAge: 0, path: "/" });
  return {
    isHostMock: () => state.mock,
    readHostSession: async () => state.session,
    noStoreJson: (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "private, no-store" } }),
    clearLoginCookie: clear("synthetic-login"),
    clearRegistrationCookie: clear("synthetic-registration"),
    clearSessionCookie: clear("synthetic-niho-session"),
  };
});
vi.mock("@/lib/host/accounts", () => {
  const clear = (name: string) => (response: NextResponse) => response.cookies.set(name, "", { maxAge: 0, path: "/" });
  return { clearAccountSessionCookie: clear("synthetic-account-session"), clearLinkBindingCookie: clear("synthetic-link-binding") };
});
vi.mock("@/lib/host/returning-host", () => ({
  clearReturningHostCookie: (response: NextResponse) => response.cookies.set("synthetic-returning", "", { maxAge: 0, path: "/" }),
}));

import { POST as deleteAccount } from "@/app/(host)/host/api/account-deletion/route";

const PERSON = `hst_${"01".repeat(16)}`;
const COMMAND = "10000000-0000-4000-8000-000000000001";
const headers = { origin: state.config.siteUrl, "sec-fetch-site": "same-origin", "content-type": "application/json" };
const press = (body: unknown = { commandId: COMMAND, confirm: "アカウントを消す" }, url = "/host/api/account-deletion", custom = headers) =>
  deleteAccount(new Request(`${state.config.siteUrl}${url}`, { method: "POST", headers: custom, body: JSON.stringify(body) }));
const signedIn = (minutesAgo: number) => ({ kind: "experience" as const, hostAccountId: PERSON, authenticatedAtUtc: new Date(Date.now() - minutesAgo * 60_000).toISOString() });

beforeEach(() => {
  state.mock = false;
  state.session = signedIn(5);
  state.repository = { delete: vi.fn(async () => ({ outcome: "DELETED", deletedAtUtc: "2026-12-02T00:00:00.000Z", summary: {} })) };
});

describe("deleting one's host account (#942)", () => {
  it("deletes the session's own account with the command, signs this browser out and sends it to the host introduction", async () => {
    const response = await press();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: "DELETED", next: "/ja/host" });
    expect(state.repository?.delete).toHaveBeenCalledWith({ hostAccountId: PERSON, commandId: COMMAND });
    const cleared = response.headers.getSetCookie().map((cookie) => cookie.split("=")[0]);
    expect(cleared).toEqual(expect.arrayContaining(["synthetic-account-session", "synthetic-returning", "synthetic-link-binding", "synthetic-login", "synthetic-registration", "synthetic-niho-session"]));
    // The host chosen in the console (#964) goes with the account.
    expect(cleared).toEqual(expect.arrayContaining(["niho_host_provider", "niho_host_provider_prev", "niho_host_provider_asked"]));
    // A second press is done too, and signs out as well.
    state.repository!.delete.mockResolvedValueOnce({ outcome: "ALREADY_DELETED", deletedAtUtc: "2026-12-02T00:00:00.000Z" });
    expect(await (await press()).json()).toEqual({ outcome: "ALREADY_DELETED", next: "/ja/host" });
  });

  it("asks for the words as typed, a sign-in within 30 minutes and no open host owned; nothing is deleted meanwhile", async () => {
    const wrong = await press({ commandId: COMMAND, confirm: "消す" });
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toEqual({ error: "confirm" });
    expect((await press({ commandId: COMMAND, confirm: "  アカウントを消す " })).status).toBe(200);
    state.repository!.delete.mockClear();
    state.session = signedIn(31);
    const stale = await press();
    expect(stale.status).toBe(401);
    expect(await stale.json()).toEqual({ error: "reauth", href: `/host/auth/login?reauth=1&returnTo=${encodeURIComponent("/host/account#account-leave")}` });
    expect(state.repository?.delete).not.toHaveBeenCalled();
    state.session = signedIn(5);
    state.repository!.delete.mockResolvedValueOnce({ outcome: "BLOCKED", ownerOf: ["provider-a"] });
    const blocked = await press();
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toEqual({ error: "owner", owners: 1 });
    expect(blocked.headers.getSetCookie()).toEqual([]);
    state.repository!.delete.mockRejectedValueOnce(new StoreAccessDeniedError());
    expect((await press()).status).toBe(403);
  });

  it("refuses a cross-site request, a query, a malformed body, a NIHO-login session and a closed feature; the preview changes nothing", async () => {
    expect((await press(undefined, undefined, { ...headers, origin: "https://evil.example", "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await press(undefined, "/host/api/account-deletion?as=someone")).status).toBe(400);
    for (const body of [{ commandId: "x", confirm: "アカウントを消す" }, { commandId: COMMAND }, { commandId: COMMAND, confirm: "アカウントを消す", hostAccountId: PERSON }, []]) {
      expect((await press(body)).status).toBe(400);
    }
    state.session = { kind: "niho" };
    expect((await press()).status).toBe(401);
    // No session (an earlier press deleted the account and its answer was lost): the screen goes to the introduction, not to an error.
    state.session = null;
    const gone = await press();
    expect(gone.status).toBe(401);
    expect(await gone.json()).toEqual({ error: "unauthenticated", next: "/ja/host" });
    state.session = signedIn(5);
    state.repository = null;
    expect((await press()).status).toBe(404);
    state.mock = true;
    const preview = await press();
    expect(await preview.json()).toEqual({ outcome: "DELETED", next: "/ja/host" });
    expect(preview.headers.getSetCookie()).toEqual([]);
  });
});
