import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  config: { nihoSupportSalesEnabled: true, guestBookingEnabled: true, guestMailEnabled: true, guestBookingChangeEnabled: true },
  sameOrigin: true,
  authenticated: true,
  actor: { providerId: "provider-a", nihoUserId: "hst_a" },
  hostOptions: vi.fn(),
  supportOptions: vi.fn(),
  hostChange: vi.fn(),
  supportChange: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: state.config }));
vi.mock("@/lib/experience/store-server", () => ({
  bookingChanges: () => ({
    listChangeOptionsAsHost: state.hostOptions,
    listChangeOptionsAsSupport: state.supportOptions,
    changeAsHost: state.hostChange,
    changeAsSupport: state.supportChange,
  }),
}));
vi.mock("@/lib/experience/publication-host-boundary", () => ({
  publicationHostMutationAllowed: () => state.sameOrigin,
  publicationHostBoundary: async () => state.authenticated
    ? { ok: true, value: { actor: state.actor } }
    : { ok: false, response: new Response(null, { status: 403 }) },
}));
vi.mock("@/lib/experience/provider-context", () => ({ requestedProviderId: () => ({ ok: true, providerId: "provider-a" }) }));
vi.mock("@/lib/admin/server", () => ({
  adminMutationAllowed: () => state.sameOrigin,
  isAdminHttp: () => true,
  loadAdminHttpSession: async () => state.authenticated
    ? { status: "ok", actor: { id: "admin-a" } }
    : { status: "unauthenticated" },
}));

import { POST as adminChange } from "@/app/(admin)/admin/api/site-bookings/change/route";
import { POST as hostChange } from "@/app/(host)/host/api/bookings/change/route";

const publicBookingId = "00000000-0000-4000-8000-000000000001";
const options = { action: "OPTIONS", publicBookingId };
const command = {
  action: "CHANGE", publicBookingId, commandId: "00000000-0000-4000-8000-000000000002", toDate: "2026-12-14",
  shownFromStartUtc: "2026-12-12T01:00:00.000Z", shownToStartUtc: "2026-12-14T01:00:00.000Z",
  shownNewDeadlineUtc: "2026-12-13T01:00:00.000Z",
};
function request(body: Record<string, unknown>): Request {
  return new Request("https://travel.example.test", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  state.config.nihoSupportSalesEnabled = true;
  state.sameOrigin = true;
  state.authenticated = true;
  state.hostOptions.mockResolvedValue({ changeable: false });
  state.supportOptions.mockResolvedValue({ changeable: false });
  state.hostChange.mockResolvedValue({ outcome: "OK", repeated: true, changeNumber: 1 });
  state.supportChange.mockResolvedValue({ outcome: "OK", repeated: false, changeNumber: 1 });
});

describe("booking changes by the host or office", () => {
  it("binds the authenticated actor and never accepts a handler or actor from the body", async () => {
    expect((await hostChange(request(options))).status).toBe(200);
    expect(state.hostOptions).toHaveBeenCalledWith(state.actor, publicBookingId);
    expect((await adminChange(request(options))).status).toBe(200);
    expect(state.supportOptions).toHaveBeenCalledWith({ nihoUserId: "admin-a" }, publicBookingId);
    expect((await hostChange(request({ ...command, actor: { nihoUserId: "admin-a" } }))).status).toBe(400);
    expect(state.hostChange).not.toHaveBeenCalled();
    const response = await adminChange(request(command));
    expect(await response.json()).toEqual({ outcome: "OK" });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(state.supportChange).toHaveBeenCalledTimes(1);
  });

  it("rejects cross-origin requests, unauthenticated operators, and bookings their role cannot read", async () => {
    state.sameOrigin = false;
    expect((await adminChange(request(command))).status).toBe(403);
    expect((await hostChange(request(command))).status).toBe(403);
    state.sameOrigin = true;
    state.authenticated = false;
    expect((await adminChange(request(command))).status).toBe(401);
    expect((await hostChange(request(command))).status).toBe(403);
    expect(state.hostChange).not.toHaveBeenCalled();
    expect(state.supportChange).not.toHaveBeenCalled();
    state.authenticated = true;
    state.hostChange.mockResolvedValueOnce(null);
    state.supportChange.mockResolvedValueOnce(null);
    expect((await hostChange(request(command))).status).toBe(404);
    expect((await adminChange(request(command))).status).toBe(404);
  });

  it("keeps these entry points closed without the new sales mode", async () => {
    state.config.nihoSupportSalesEnabled = false;
    expect((await hostChange(request(options))).status).toBe(404);
    expect((await adminChange(request(options))).status).toBe(404);
    expect(state.hostOptions).not.toHaveBeenCalled();
    expect(state.supportOptions).not.toHaveBeenCalled();
  });
});
