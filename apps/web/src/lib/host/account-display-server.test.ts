import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  config: { experienceHostPublicationApiEnabled: true },
  get: vi.fn(),
  repository: true,
  load: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("react", () => ({ cache: (read: unknown) => read }));
vi.mock("@/lib/config", () => ({ config: state.config }));
vi.mock("@/lib/experience/store-server", () => ({ memberProfileRepository: () => (state.repository ? { get: state.get } : null) }));
vi.mock("./server", () => ({ loadHostProviders: state.load }));

import { StoreAccessDeniedError } from "@niho-experience/experience-store";
import { hostAccountDisplay, resolveHostAccountDisplay } from "./account-display-server";

const HOST = `hst_${"a".repeat(32)}`;
const providers = [{ id: "provider-a", actorId: HOST }, { id: "provider-b", actorId: HOST }];
const draft = (name: string, asset: string | null) => ({ draft: { name, photoReady: asset !== null, photo: asset ? { assetId: asset } : null } });

describe("the account's name and photo, with the person's own profile behind the session's (#859)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.config.experienceHostPublicationApiEnabled = true;
    state.repository = true;
    state.get.mockResolvedValue({ draft: null });
    state.load.mockResolvedValue({ status: "ok", actorId: HOST, providers });
  });

  it("reads nothing when the session has both", async () => {
    expect(await resolveHostAccountDisplay({ displayName: "Aki Mori", iconUrl: "https://images.example.test/a.png" }, providers)).toEqual({ displayName: "Aki Mori", iconUrl: "https://images.example.test/a.png" });
    expect(state.get).not.toHaveBeenCalled();
  });

  it("reads the profile, to keep its photo behind NIHO's, when the session's photo is a signed URL that will expire (#859)", async () => {
    const signed = "https://storage.example.test/icon.webp?X-Goog-Expires=900&X-Goog-Signature=abc";
    state.get.mockResolvedValue(draft("Own Name", "asset-1"));
    expect(await resolveHostAccountDisplay({ displayName: "Aki Mori", iconUrl: signed }, providers)).toEqual({
      displayName: "Aki Mori",
      iconUrl: signed,
      fallbackIconUrl: "/host/api/member-profiles/provider-a/photo?assetId=asset-1",
    });
    expect(state.get).toHaveBeenCalled();
    // The person has no profile photo: NIHO's alone, and the screen falls to the initial when it cannot be read.
    state.get.mockResolvedValue(draft("Own Name", null));
    expect(await resolveHostAccountDisplay({ displayName: "Aki Mori", iconUrl: signed }, providers)).toEqual({ displayName: "Aki Mori", iconUrl: signed });
    // The profile cannot be read: the session's photo stays, nothing else is lost.
    state.get.mockRejectedValue(new Error("down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await resolveHostAccountDisplay({ displayName: "Aki Mori", iconUrl: signed }, providers)).toEqual({ displayName: "Aki Mori", iconUrl: signed });
    // The signed URL itself is never written to a log.
    expect(error.mock.calls.flat().join("\n")).not.toContain("X-Goog-Signature");
    error.mockRestore();
  });

  it("reads the person's own profile (their own id at each host) when the session lacks a name or a photo", async () => {
    state.get.mockImplementation(async ({ providerId }: { providerId: string }) => providerId === "provider-a" ? draft("Own Name", "asset-1") : draft("Other Host Name", null));
    expect(await resolveHostAccountDisplay({ displayName: "", iconUrl: null }, providers)).toEqual({
      displayName: "Own Name",
      iconUrl: "/host/api/member-profiles/provider-a/photo?assetId=asset-1",
    });
    expect(state.get).toHaveBeenCalledTimes(2);
    for (const [ref] of state.get.mock.calls) expect(ref).toMatchObject({ memberId: HOST });
  });

  it("reads at most three hosts", async () => {
    const many = Array.from({ length: 6 }, (_, index) => ({ id: `provider-${index}`, actorId: HOST }));
    await resolveHostAccountDisplay({ displayName: "", iconUrl: null }, many);
    expect(state.get).toHaveBeenCalledTimes(3);
  });

  it("keeps the session's value and opens when a read fails or the person is no member there", async () => {
    state.get.mockImplementation(async ({ providerId }: { providerId: string }) => {
      if (providerId === "provider-a") throw new StoreAccessDeniedError();
      throw new Error("connection reset: private-detail");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await resolveHostAccountDisplay({ displayName: "Aki Mori", iconUrl: null }, providers)).toEqual({ displayName: "Aki Mori", iconUrl: null });
    // The class of the failure only, never its message or any value.
    expect(error.mock.calls.flat().join("\n")).not.toContain("private-detail");
    error.mockRestore();
  });

  it("does not read the profile with the publication API off, without a repository or for a person with no host", async () => {
    state.config.experienceHostPublicationApiEnabled = false;
    expect(await resolveHostAccountDisplay({ displayName: "", iconUrl: null }, providers)).toEqual({ displayName: "", iconUrl: null });
    state.config.experienceHostPublicationApiEnabled = true;
    state.repository = false;
    expect(await resolveHostAccountDisplay({ displayName: "", iconUrl: null }, providers)).toEqual({ displayName: "", iconUrl: null });
    state.repository = true;
    expect(await resolveHostAccountDisplay({ displayName: "", iconUrl: null }, [])).toEqual({ displayName: "", iconUrl: null });
    expect(state.get).not.toHaveBeenCalled();
  });

  it("the console's read lists the hosts itself, and a list that cannot be read leaves the session's values", async () => {
    state.get.mockResolvedValue(draft("Own Name", null));
    expect(await hostAccountDisplay({ displayName: "", iconUrl: null })).toEqual({ displayName: "Own Name", iconUrl: null });
    state.load.mockResolvedValue({ status: "error" });
    expect(await hostAccountDisplay({ displayName: "Aki", iconUrl: null })).toEqual({ displayName: "Aki", iconUrl: null });
    state.load.mockRejectedValue(new Error("down"));
    expect(await hostAccountDisplay({ displayName: "Aki", iconUrl: null })).toEqual({ displayName: "Aki", iconUrl: null });
  });
});
