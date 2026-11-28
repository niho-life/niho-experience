import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoreConflictError, StoreNotFoundError } from "@niho-experience/experience-store";

const state = vi.hoisted(() => ({
  config: { nihoSupportSalesEnabled: true }, http: true, mutation: true, load: vi.fn(), calculate: vi.fn(), repository: true,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ get config() { return state.config; } }));
vi.mock("@/lib/admin/server", async () => {
  const { NextResponse } = await import("next/server");
  return {
    isAdminHttp: () => state.http, adminMutationAllowed: () => state.mutation, loadAdminHttpSession: state.load,
    adminJson: (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "private, no-store" } }),
  };
});
vi.mock("@/lib/experience/store-server", () => ({ supportPayoutStatements: () => state.repository ? { calculate: state.calculate } : null }));

import { POST } from "./route";

const URL = "https://experience.example/admin/api/support-payout-statements/calculate";
const request = (body: unknown) => new Request(URL, { method: "POST", headers: { "content-type": "application/json", origin: "https://experience.example", "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  state.config = { nihoSupportSalesEnabled: true }; state.http = true; state.mutation = true; state.repository = true;
  state.load.mockResolvedValue({ status: "ok", actor: { id: "admin-744" } });
  state.calculate.mockResolvedValue({ providerId: "provider-744", payoutMonth: "2026-11-01", status: "READY", version: 1 });
});

describe("NIHOサポート月次報酬のAdmin再計算", () => {
  it("same-originかつ現在のAdminだけが、明示したホストと月を再計算できる", async () => {
    const response = await POST(request({ providerId: "provider-744", payoutMonth: "2026-11-01" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(state.calculate).toHaveBeenCalledWith("provider-744", "2026-11-01", expect.any(Date));
    expect(await response.json()).toEqual({ statement: { providerId: "provider-744", payoutMonth: "2026-11-01", status: "READY", version: 1 } });
  });

  it("flag・same-origin・Admin sessionの境界で閉じる", async () => {
    state.config.nihoSupportSalesEnabled = false;
    expect((await POST(request({ providerId: "provider-744", payoutMonth: "2026-11-01" }))).status).toBe(404);
    state.config.nihoSupportSalesEnabled = true; state.mutation = false;
    expect((await POST(request({ providerId: "provider-744", payoutMonth: "2026-11-01" }))).status).toBe(403);
    state.mutation = true; state.load.mockResolvedValue({ status: "signed-out" });
    expect((await POST(request({ providerId: "provider-744", payoutMonth: "2026-11-01" }))).status).toBe(401);
    expect(state.calculate).not.toHaveBeenCalled();
  });

  it("余分な入力を拒み、未終了月・対象予約なしを明示する", async () => {
    expect((await POST(request({ providerId: "provider-744", payoutMonth: "2026-11-01", send: true }))).status).toBe(400);
    state.calculate.mockRejectedValueOnce(new StoreConflictError("not closed"));
    expect((await POST(request({ providerId: "provider-744", payoutMonth: "2026-11-01" }))).status).toBe(409);
    state.calculate.mockRejectedValueOnce(new StoreNotFoundError("no bookings"));
    expect((await POST(request({ providerId: "provider-744", payoutMonth: "2026-11-01" }))).status).toBe(404);
  });
});
