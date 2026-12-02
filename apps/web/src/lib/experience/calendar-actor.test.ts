import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ adopted: [] as (string | null)[], chosen: null as string | null, session: null as Record<string, unknown> | null, load: { status: "ok", actorId: "operator-a", providers: [] } as Record<string, unknown>, assignments: vi.fn(), config: { hostMailEnabled: false, otaGuestDetailsEnabled: false } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ get config() { return mocks.config; } }));
vi.mock("@/lib/host/server", async () => {
  const { NextResponse } = await import("next/server");
  return { readHostSession: async () => mocks.session, loadHostProviders: async () => mocks.load,
    noStoreJson: (body: unknown, status = 200) => NextResponse.json(body, { status }) };
});
vi.mock("@/lib/experience/store-server", () => ({ productOperatorRepository: () => ({ listAssignments: mocks.assignments }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (name === "niho_host_provider" && mocks.chosen !== null ? { name, value: mocks.chosen } : undefined) }) }));
vi.mock("@/host/adopted-host-server", () => ({ adoptHost: (id: string | null) => { mocks.adopted.push(id); } }));

import { calendarActor, resolveCalendarContext } from "./calendar-actor";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.chosen = null;
  mocks.session = { accessToken: "sealed-token", accessTokenExpiresAt: Date.now() + 3600_000 };
  mocks.load = { status: "ok", actorId: "operator-a", providers: [{ id: "owned-provider", actorId: "operator-a", displayName: "Owned provider", memberRole: "OWNER" }] };
  mocks.assignments.mockResolvedValue([{ providerId: "provider-a", productId: "tea", productTitle: "Tea", sellerDisplayName: "Synthetic seller", assignmentLabel: "Teacher", grantVersion: 1 }]);
});

describe("calendar actor", () => {
  it("uses one owned provider as the current identity for an operator grant", async () => {
    const result = await calendarActor("provider-a");
    expect(result).toMatchObject({ actor: { providerId: "provider-a", actorId: "operator-a", calendarScope: "OPERATOR" }, access: { kind: "OPERATOR" } });
    expect(await resolveCalendarContext({ providerId: "provider-a" })).toMatchObject({ choice: { kind: "OPERATOR", id: "provider-a", memberRole: null } });
  });

  it("does not guess a host for a product's entry (#964): with nothing chosen, the first host, as the editor that links here opens", async () => {
    // One OWNER host, and the first is an EDITOR's: the editor (and so its product) is the first's, not the OWNER host's.
    mocks.load = { status: "ok", actorId: "operator-a", providers: [
      { id: "editor-first", actorId: "operator-a", displayName: "A editor workspace", memberRole: "EDITOR" },
      { id: "owned-provider", actorId: "operator-a", displayName: "Z owner workspace", memberRole: "OWNER" },
    ] };
    expect(await resolveCalendarContext({ experience: "product-synthetic" })).toMatchObject({ choice: { kind: "MEMBER", id: "editor-first" }, providerNotFound: false });
    // The editor's link names its host: that one.
    expect(await resolveCalendarContext({ experience: "product-synthetic", providerId: "owned-provider" })).toMatchObject({ choice: { id: "owned-provider" }, providerNotFound: false });
  });

  it("opens, on a page, the host this browser chose when it is one of the choices; a host API names its own (#964)", async () => {
    mocks.load = { status: "ok", actorId: "operator-a", providers: [
      { id: "owner-a", actorId: "operator-a", displayName: "Owner A", memberRole: "OWNER" },
      { id: "owner-b", actorId: "operator-a", displayName: "Owner B", memberRole: "OWNER" },
    ] };
    mocks.chosen = "owner-b";
    expect(await resolveCalendarContext({})).toMatchObject({ choice: { kind: "MEMBER", id: "owner-b" }, providerNotFound: false });
    // A product's entry opens the chosen host too.
    expect(await resolveCalendarContext({ experience: "product-synthetic" })).toMatchObject({ choice: { id: "owner-b" }, providerNotFound: false });
    mocks.chosen = "provider-a";
    mocks.adopted = [];
    expect(await resolveCalendarContext({})).toMatchObject({ choice: { kind: "OPERATOR", id: "provider-a" }, providerNotFound: false });
    // The screen opens the operator's host: its frame names it (withShownHost).
    expect(mocks.adopted).toEqual(["provider-a"]);
    expect(await resolveCalendarContext({ providerId: "owner-a" })).toMatchObject({ choice: { id: "owner-a" } });
    expect(await resolveCalendarContext({}, { chosen: false })).toMatchObject({ choice: { id: "owner-a" }, providerNotFound: false });
    // A host this person cannot open is ignored, without a word.
    mocks.chosen = "someone-else";
    expect(await resolveCalendarContext({})).toMatchObject({ choice: { id: "owner-a" }, providerNotFound: false });
  });

  it("opens the first host for a product's entry when two OWNER hosts and nothing is chosen, without saying a host could not be opened (#964)", async () => {
    mocks.load = { status: "ok", actorId: "operator-a", providers: [
      { id: "owner-a", actorId: "operator-a", displayName: "Owner A", memberRole: "OWNER" },
      { id: "owner-b", actorId: "operator-a", displayName: "Owner B", memberRole: "OWNER" },
    ] };
    expect(await resolveCalendarContext({ experience: "product-synthetic" })).toMatchObject({ choice: { id: "owner-a" }, providerNotFound: false });
    // An OWNER of none (an operator only): the first choice, with no word either.
    mocks.load = { status: "ok", actorId: "operator-a", providers: [] };
    expect(await resolveCalendarContext({ experience: "product-synthetic" })).toMatchObject({ choice: { kind: "OPERATOR", id: "provider-a" }, providerNotFound: false });
  });

  it("uses the Host v1 identity when no seller membership is returned", async () => {
    mocks.load = { status: "ok", actorId: "operator-a", providers: [] };
    expect(await calendarActor("provider-a")).toMatchObject({ actor: { actorId: "operator-a", calendarScope: "OPERATOR" }, access: { kind: "OPERATOR" } });
    expect(await resolveCalendarContext({ providerId: "provider-a" })).toMatchObject({ choice: { kind: "OPERATOR", id: "provider-a" }, providerNotFound: false });
    expect(mocks.assignments).toHaveBeenCalledWith("operator-a");
  });

  it("gives an operator 設定 for their own email address while this site emails hosts (#194)", async () => {
    expect((await resolveCalendarContext({ providerId: "provider-a" }))?.choice).toMatchObject({ kind: "OPERATOR", screens: ["/host/calendar"] });
    mocks.config = { hostMailEnabled: true, otaGuestDetailsEnabled: false };
    try {
      expect((await resolveCalendarContext({ providerId: "provider-a" }))?.choice).toMatchObject({ kind: "OPERATOR", screens: ["/host/calendar", "/host/settings"] });
    } finally {
      mocks.config = { hostMailEnabled: false, otaGuestDetailsEnabled: false };
    }
  });

  it("gives an operator 予約 for the OTA bookings of their products while they are shown (#194 PR B)", async () => {
    mocks.config = { hostMailEnabled: true, otaGuestDetailsEnabled: true };
    try {
      expect((await resolveCalendarContext({ providerId: "provider-a" }))?.choice).toMatchObject({ kind: "OPERATOR", screens: ["/host/calendar", "/host/bookings", "/host/settings"] });
    } finally {
      mocks.config = { hostMailEnabled: false, otaGuestDetailsEnabled: false };
    }
  });

  it("fails closed when NIHO identity cannot be refreshed and never substitutes the grant for identity", async () => {
    mocks.load = { status: "error" };
    const result = await calendarActor("provider-a");
    expect("response" in result && result.response.status).toBe(503);
    expect(mocks.assignments).not.toHaveBeenCalled();
  });

  it("keeps a real NIHO provider as MEMBER and does not create a false operator choice", async () => {
    mocks.load = { status: "ok", actorId: "operator-a", providers: [{ id: "provider-a", actorId: "operator-a", displayName: "Member provider", memberRole: "OWNER" }] };
    const result = await calendarActor("provider-a");
    expect(result).toMatchObject({ access: { kind: "MEMBER", nihoRole: "OWNER" } });
    expect(mocks.assignments).not.toHaveBeenCalled();
  });

  it("uses the current NIHO membership for a provider before considering an operator grant", async () => {
    mocks.load = { status: "ok", actorId: "operator-a", providers: [
      { id: "owned-provider", actorId: "operator-a", displayName: "Owned provider", memberRole: "OWNER" },
      { id: "provider-a", actorId: "seller-a", displayName: "Member provider", memberRole: "COHOST" },
    ] };
    expect(await calendarActor("provider-a")).toMatchObject({ response: { status: 503 } });
    expect(mocks.assignments).not.toHaveBeenCalled();
  });

  it("uses the authenticated NIHO identity for a cohost", async () => {
    mocks.load = { status: "ok", actorId: "operator-a", providers: [{ id: "provider-a", actorId: "operator-a", displayName: "Member provider", memberRole: "COHOST" }] };
    expect(await calendarActor("provider-a")).toMatchObject({ actor: { actorId: "operator-a", calendarRoleCeiling: "EDITOR" }, access: { kind: "MEMBER", nihoRole: "COHOST" } });
    expect(mocks.assignments).not.toHaveBeenCalled();
  });
});
