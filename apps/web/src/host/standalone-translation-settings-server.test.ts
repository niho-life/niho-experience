import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoreAccessDeniedError } from "@niho-experience/experience-store";

const state = vi.hoisted(() => ({
  mock: false,
  repo: { get: vi.fn(), update: vi.fn() },
  identity: { status: "ok", actorId: "owner-a", providers: [{ id: "provider-a", actorId: "owner-a", memberRole: "OWNER" }] } as Record<string, unknown>,
  session: { accessToken: "sealed", accessTokenExpiresAt: Date.now() + 60_000 } as Record<string, unknown> | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/experience/store-server", () => ({ providerStandaloneTranslationSettings: () => state.repo }));
vi.mock("@/lib/host/server", () => ({
  isHostMock: () => state.mock,
  loadHostProviders: async () => state.identity,
  readHostSession: async () => state.session,
}));
vi.mock("@/lib/host/session", () => ({ accessTokenUsable: () => true }));

import { loadStandaloneTranslationSetting, saveStandaloneTranslationSetting } from "./standalone-translation-settings-server";

describe("host standalone translation setting boundary (#758)", () => {
  beforeEach(() => {
    state.mock = false;
    state.identity = { status: "ok", actorId: "owner-a", providers: [{ id: "provider-a", actorId: "owner-a", memberRole: "OWNER" }] };
    state.session = { accessToken: "sealed", accessTokenExpiresAt: Date.now() + 60_000 };
    state.repo.get.mockReset().mockResolvedValue({ enabled: false });
    state.repo.update.mockReset().mockImplementation(async (_actor, enabled) => ({ enabled }));
  });

  it("reads and writes only the selected current OWNER setting", async () => {
    const provider = { id: "provider-a", actorId: "owner-a", memberRole: "OWNER" as const };
    expect(await loadStandaloneTranslationSetting(provider)).toEqual({ status: "live", enabled: false });
    expect(state.repo.get).toHaveBeenCalledWith({ providerId: "provider-a", actorId: "owner-a", calendarRoleCeiling: "OWNER" });

    expect(await saveStandaloneTranslationSetting({ providerId: "provider-a", enabled: true })).toEqual({ ok: true, enabled: true });
    expect(state.repo.update).toHaveBeenCalledWith({ providerId: "provider-a", actorId: "owner-a", calendarRoleCeiling: "OWNER" }, true);
  });

  it("does not expose a switch to a non-OWNER and handles a revoked database membership", async () => {
    state.identity = { status: "ok", actorId: "editor-a", providers: [{ id: "provider-a", actorId: "editor-a", memberRole: "EDITOR" }] };
    expect(await loadStandaloneTranslationSetting({ id: "provider-a", actorId: "editor-a", memberRole: "EDITOR" })).toEqual({ status: "forbidden" });
    expect(await saveStandaloneTranslationSetting({ providerId: "provider-a", enabled: true })).toEqual({ ok: false, message: "この設定はオーナーだけが変更できます。" });
    expect(state.repo.get).not.toHaveBeenCalled();
    expect(state.repo.update).not.toHaveBeenCalled();

    state.identity = { status: "ok", actorId: "owner-a", providers: [{ id: "provider-a", actorId: "owner-a", memberRole: "OWNER" }] };
    state.repo.get.mockRejectedValueOnce(new StoreAccessDeniedError());
    expect(await loadStandaloneTranslationSetting({ id: "provider-a", actorId: "owner-a", memberRole: "OWNER" })).toEqual({ status: "forbidden" });
  });

  it("uses isolated synthetic preview state and validates save inputs", async () => {
    state.mock = true;
    const provider = { id: "provider-a", actorId: "owner-a", memberRole: "OWNER" as const };
    expect(await loadStandaloneTranslationSetting(provider)).toEqual({ status: "live", enabled: false });
    expect(await saveStandaloneTranslationSetting({ providerId: "provider-a", enabled: true })).toEqual({ ok: true, enabled: true });
    expect(await loadStandaloneTranslationSetting(provider)).toEqual({ status: "live", enabled: true });
    expect(await saveStandaloneTranslationSetting({ providerId: "../other", enabled: "yes" })).toEqual({ ok: false, message: "入力を確かめてください。" });
    expect(state.repo.get).not.toHaveBeenCalled();
    expect(state.repo.update).not.toHaveBeenCalled();
    await saveStandaloneTranslationSetting({ providerId: "provider-a", enabled: false });
  });
});
