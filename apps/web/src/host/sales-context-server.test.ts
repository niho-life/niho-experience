import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  mock: false,
  pool: {} as object | null,
  result: undefined as unknown,
  error: false,
  calls: [] as string[],
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/host/server", () => ({ isHostMock: () => state.mock }));
vi.mock("@/lib/experience/store-server", () => ({ experiencePool: () => state.pool }));
vi.mock("@niho-experience/experience-store", () => ({
  ManagedExperienceSalesRepository: class {
    async salesContext(providerId: string) {
      state.calls.push(providerId);
      if (state.error) throw new Error("database");
      return state.result;
    }
  },
}));

import { loadHostSalesContext } from "./sales-context-server";

const context = { plans: { independent: false, nihoSupport: true, agent: false }, legacySupportContract: false };

beforeEach(() => { state.mock = false; state.pool = {}; state.result = context; state.error = false; state.calls = []; });

describe("how this host sells, from the server's facts (#891 9・10)", () => {
  it("returns what the store says", async () => {
    expect(await loadHostSalesContext("provider-read")).toEqual(context);
    expect(state.calls).toEqual(["provider-read"]);
  });

  it("is unknown (null), never an answer, in mock mode, with no database, or when the read fails: callers then keep what they showed before", async () => {
    state.mock = true;
    expect(await loadHostSalesContext("provider-mock")).toBeNull();
    state.mock = false; state.pool = null;
    expect(await loadHostSalesContext("provider-nopool")).toBeNull();
    state.pool = {}; state.error = true;
    expect(await loadHostSalesContext("provider-error")).toBeNull();
  });
});
