import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  config: { experienceHostPublicationApiEnabled: true },
  session: null as unknown,
  get: vi.fn(),
  context: { actorId: "hst_synthetic", ownerProviders: [{ id: "provider-a", displayName: "Synthetic A" }] } as { actorId: string; ownerProviders: { id: string; displayName: string }[] },
  /** The console's list of the person's hosts, every role, in its order (`loadHostProviders`). */
  hosts: [{ id: "provider-a", actorId: "hst_synthetic", memberRole: "OWNER" }] as { id: string; actorId: string; memberRole: string }[],
}));

vi.mock("server-only", () => ({}));
vi.mock("react", () => ({ cache: (read: unknown) => read }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/config", () => ({ config: state.config }));
vi.mock("@/lib/experience/store-server", () => ({ memberProfileRepository: () => ({ get: state.get }) }));
vi.mock("@/lib/host/server", () => ({ readHostSession: async () => state.session, loadHostProviders: async () => ({ status: "ok", actorId: state.context.actorId, providers: state.hosts }) }));
vi.mock("./server", () => ({ loadWriteContext: async () => ({ ok: true, value: state.context }) }));

import { hostAccountDisplay } from "@/lib/host/account-display-server";
import { loadWritePageAccess, writeNewQuery } from "./page-access";

const experienceSession = (displayName: string, iconUrl: string | null) => ({ kind: "experience", displayName, iconUrl });
const draft = (name: string, asset: string | null) => ({ draft: { name, photoReady: asset !== null, photo: asset ? { assetId: asset } : null } });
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
    state.hosts = [{ id: "provider-a", actorId: "hst_synthetic", memberRole: "OWNER" }];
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
    state.hosts = [];
    expect(await account()).toEqual({ displayName: "", iconUrl: null });
    state.context = { actorId: "hst_synthetic", ownerProviders: [{ id: "provider-a", displayName: "Synthetic A" }] };
    state.hosts = [{ id: "provider-a", actorId: "hst_synthetic", memberRole: "OWNER" }];
    state.get.mockRejectedValue(new Error("down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await account()).toEqual({ displayName: "", iconUrl: null });
    error.mockRestore();
    state.session = null;
    expect(await account()).toEqual({ displayName: "", iconUrl: null });
  });

  it("names the person as the host console does when a host they are staff at comes before the one they own (#859)", async () => {
    // The console lists every host the person belongs to, in its order; /write's write context knows only the hosts they own. The name must not depend on which.
    state.hosts = [
      { id: "provider-cohost", actorId: "hst_synthetic", memberRole: "COHOST" },
      { id: "provider-owned", actorId: "hst_synthetic", memberRole: "OWNER" },
    ];
    state.context = { actorId: "hst_synthetic", ownerProviders: [{ id: "provider-owned", displayName: "Synthetic Owned" }] };
    state.session = experienceSession("", null);
    state.get.mockImplementation(async ({ providerId }: { providerId: string }) => providerId === "provider-cohost"
      ? draft("Name At The Staff Host", "asset-staff")
      : draft("Name At The Owned Host", "asset-owned"));
    const written = await account();
    expect(written).toEqual({ displayName: "Name At The Staff Host", iconUrl: "/host/api/member-profiles/provider-cohost/photo?assetId=asset-staff" });
    // The console's own call, on the same session, gives the same result.
    expect(await hostAccountDisplay(state.session as { displayName: string; iconUrl: string | null })).toEqual(written);
    expect(state.get.mock.calls.map(([ref]) => (ref as { providerId: string }).providerId)).toContain("provider-cohost");
  });
});

describe("/write/new の query（#927）", () => {
  it("体験（任意）と書く名義（writer かホストの ID、任意）だけを受け付ける", () => {
    expect(writeNewQuery({})).toEqual({ ok: true, experience: null, as: null });
    expect(writeNewQuery({ experience: "tea-walk" })).toEqual({ ok: true, experience: "tea-walk", as: null });
    expect(writeNewQuery({ as: "writer" })).toEqual({ ok: true, experience: null, as: "writer" });
    expect(writeNewQuery({ experience: "tea-walk", as: "prv_1" })).toEqual({ ok: true, experience: "tea-walk", as: "prv_1" });
  });

  it("ほかの項目・重ねた指定・形の違う値は受け付けない", () => {
    const rejected: Record<string, string | string[]>[] = [{ returnTo: "https://evil.example" }, { as: ["a", "b"] }, { as: "a/b" }, { as: "" }, { as: "x".repeat(129) }, { experience: "UPPER" }, { experience: ["a", "b"] }];
    for (const query of rejected) expect(writeNewQuery(query)).toEqual({ ok: false });
  });
});
