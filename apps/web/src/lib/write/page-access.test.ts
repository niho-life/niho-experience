import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  config: { experienceHostPublicationApiEnabled: true },
  session: null as unknown,
  get: vi.fn(),
  context: { actorId: "hst_synthetic", ownerProviders: [{ id: "provider-a", displayName: "Synthetic A" }] } as { actorId: string; ownerProviders: { id: string; displayName: string }[] },
}));

vi.mock("server-only", () => ({}));
vi.mock("react", () => ({ cache: (read: unknown) => read }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/config", () => ({ config: state.config }));
vi.mock("@/lib/experience/store-server", () => ({ memberProfileRepository: () => ({ get: state.get }) }));
vi.mock("@/lib/host/server", () => ({ readHostSession: async () => state.session, loadHostProviders: async () => ({ status: "ok", actorId: state.context.actorId, providers: [] }) }));
vi.mock("./server", () => ({ loadWriteContext: async () => ({ ok: true, value: state.context }) }));

import { loadWritePageAccess } from "./page-access";

const experienceSession = (displayName: string, iconUrl: string | null) => ({ kind: "experience", displayName, iconUrl });
const account = async () => {
  const access = await loadWritePageAccess("/write");
  if (!access.ok) throw new Error("not ok");
  return access.context.account;
};

describe("the writer's header shows the same name and photo as the host console (#859)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.session = null;
    state.config.experienceHostPublicationApiEnabled = true;
    state.context = { actorId: "hst_synthetic", ownerProviders: [{ id: "provider-a", displayName: "Synthetic A" }] };
    state.get.mockResolvedValue({ draft: null });
  });

  it("takes NIHO's name and photo from an Experience session (it used to read them from the former cookie session only)", async () => {
    state.session = experienceSession("Aki Mori", "https://images.example.test/aki.png");
    expect(await account()).toEqual({ displayName: "Aki Mori", iconUrl: "https://images.example.test/aki.png" });
    expect(state.get).not.toHaveBeenCalled();
  });

  it("falls back to the person's own profile at their host, with their own id", async () => {
    state.session = experienceSession("", null);
    state.get.mockResolvedValue({ draft: { name: "Own Name", photoReady: true, photo: { assetId: "asset-1" } } });
    expect(await account()).toEqual({ displayName: "Own Name", iconUrl: "/host/api/member-profiles/provider-a/photo?assetId=asset-1" });
    expect(state.get).toHaveBeenCalledWith({ providerId: "provider-a", memberId: "hst_synthetic" });
  });

  it("is the neutral account for a writer with no host and no name, and when the profile cannot be read", async () => {
    state.session = experienceSession("", null);
    state.context = { actorId: "hst_synthetic", ownerProviders: [] };
    expect(await account()).toEqual({ displayName: "", iconUrl: null });
    state.context = { actorId: "hst_synthetic", ownerProviders: [{ id: "provider-a", displayName: "Synthetic A" }] };
    state.get.mockRejectedValue(new Error("down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await account()).toEqual({ displayName: "", iconUrl: null });
    error.mockRestore();
    state.session = null;
    expect(await account()).toEqual({ displayName: "", iconUrl: null });
  });
});
