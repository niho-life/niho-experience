import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoreAccessDeniedError } from "@niho-experience/experience-store";

const mocks = vi.hoisted(() => ({ mock: false, repository: vi.fn(), providerSummary: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: { siteUrl: "https://travel.niho.life" } }));
vi.mock("@/lib/host/server", () => ({ isHostMock: () => mocks.mock }));
vi.mock("@/lib/experience/store-server", () => ({ searchConsoleRepository: mocks.repository }));

import { loadHostSearchSummary } from "./search-console-server";

const owner = { id: "provider-a", actorId: "hst_owner", memberRole: "OWNER" as const };
const period = { from: "2026-11-01", to: "2026-11-30" };
const summary = { connection: { status: "NOT_CONNECTED", detail: "PERMISSION", dataThrough: null, lastSuccessAtUtc: null }, totals: { impressions: 0, clicks: 0, ctr: null, position: null }, products: [], topQueries: [] };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.mock = false;
  mocks.repository.mockReturnValue({ providerSummary: mocks.providerSummary });
  mocks.providerSummary.mockResolvedValue(summary);
});

describe("分析の「検索」の読み取り (#950)", () => {
  it("reads this host's experiences as its member, for the site's property", async () => {
    expect(await loadHostSearchSummary(owner, { ...period, productId: "tea" })).toEqual({ status: "ok", summary });
    expect(mocks.providerSummary).toHaveBeenCalledWith(
      { providerId: "provider-a", actorId: "hst_owner", calendarRoleCeiling: "OWNER" },
      { property: "https://travel.niho.life/", from: "2026-11-01", to: "2026-11-30", productId: "tea" },
    );
    await loadHostSearchSummary({ ...owner, memberRole: "VIEWER" }, period);
    expect(mocks.providerSummary).toHaveBeenLastCalledWith(expect.objectContaining({ calendarRoleCeiling: "VIEWER" }), expect.anything());
  });

  it("says forbidden to someone who is not a member, and unavailable when it cannot be read", async () => {
    expect(await loadHostSearchSummary({ ...owner, memberRole: null }, period)).toEqual({ status: "forbidden" });
    mocks.providerSummary.mockRejectedValueOnce(new StoreAccessDeniedError());
    expect(await loadHostSearchSummary(owner, period)).toEqual({ status: "forbidden" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.providerSummary.mockRejectedValueOnce(new Error("db down"));
    expect(await loadHostSearchSummary(owner, period)).toEqual({ status: "unavailable" });
    error.mockRestore();
    mocks.mock = true;
    expect(await loadHostSearchSummary(owner, period)).toEqual({ status: "unavailable" });
    mocks.mock = false;
    mocks.repository.mockReturnValue(null);
    expect(await loadHostSearchSummary(owner, period)).toEqual({ status: "unavailable" });
    expect(await loadHostSearchSummary(owner, { from: "2026-12-01", to: "2026-11-01" })).toEqual({ status: "unavailable" });
  });
});
