import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  providers: [] as { id: string; displayName: string; memberRole: string }[],
  enabled: false,
  redirected: null as string | null,
  chosen: null as string | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/host/shown-host", () => ({ withShownHost: <Page,>(page: Page) => page }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { state.redirected = to; throw new Error(`redirect:${to}`); } }));
vi.mock("@/host/console-frame-server", () => ({ consoleShownHostId: async () => state.chosen ?? state.providers[0]?.id ?? null }));
vi.mock("@/lib/host/server", () => ({ loadHostProviders: async () => ({ status: "ok", providers: state.providers }) }));
vi.mock("@/lib/host/support-settings-server", () => ({ isHostSupportSettingsEnabled: () => state.enabled, isHostSupportSettingsPreview: () => false }));

import { HostExperienceSupportSettings } from "@/components/host/HostExperienceSupportSettings";
import { HostSettingsFrame } from "@/components/host/HostSettingsFrame";
import { HostSupportSettings } from "@/components/host/HostSupportSettings";
import HostSupportPage from "./page";

const open = (query: Record<string, string | string[]>) => HostSupportPage({ searchParams: Promise.resolve(query) });
function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

beforeEach(() => {
  state.providers = [{ id: "provider-one", displayName: "合成の台所", memberRole: "OWNER" }, { id: "provider-two", displayName: "合成の工房", memberRole: "EDITOR" }];
  state.enabled = false;
  state.redirected = null;
  state.chosen = null;
});

describe("NIHOサポート's page (#868)", () => {
  it("sends the owner's own old link to 売り方 (#940), where the agreement sits folded while the host still has an earlier-contract sale", async () => {
    await expect(open({ hostKind: "EXPERIENCE_PROVIDER", hostId: "provider-one" })).rejects.toThrow("redirect:");
    // The link names its host: on the way, the console keeps it chosen (#964).
    expect(state.redirected).toBe("/host/settings?section=sales&providerId=provider-one");
  });

  it("keeps the office's list its own screen, in the two panes under 売り方, where that list is open (staff, the preview)", async () => {
    state.enabled = true;
    const nodes = elements(await open({ hostKind: "EXPERIENCE_PROVIDER", hostId: "provider-one" }));
    expect(nodes[0]!.type).toBe(HostSettingsFrame);
    expect(nodes[0]!.props.current).toBe("sales");
    expect(nodes.find((node) => node.type === HostExperienceSupportSettings)?.props).toMatchObject({ providerId: "provider-one", framed: true, targetList: true });
    expect(state.redirected).toBeNull();
  });

  it("keeps the screen alone for another host of this person than the one the console shows (#964): the left list would be the other host's", async () => {
    state.enabled = true;
    state.providers = [...state.providers, { id: "provider-three", displayName: "合成の宿", memberRole: "OWNER" }];
    state.chosen = "provider-one";
    const tree = await open({ hostKind: "EXPERIENCE_PROVIDER", hostId: "provider-three" });
    expect(isValidElement(tree) && tree.type).toBe(HostExperienceSupportSettings);
    expect(isValidElement(tree) && (tree.props as { framed: boolean }).framed).toBe(false);
    state.chosen = "provider-three";
    expect(elements(await open({ hostKind: "EXPERIENCE_PROVIDER", hostId: "provider-three" }))[0]!.type).toBe(HostSettingsFrame);
    expect(state.redirected).toBeNull();
  });

  it("sends another role to 設定, keeping the host, instead of a screen it cannot use", async () => {
    await expect(open({ hostKind: "EXPERIENCE_PROVIDER", hostId: "provider-two" })).rejects.toThrow("redirect:");
    expect(state.redirected).toBe("/host/settings?providerId=provider-two");
  });

  it("keeps an unknown host's screen alone", async () => {
    const tree = await open({ hostKind: "EXPERIENCE_PROVIDER", hostId: "provider-unknown" });
    expect(isValidElement(tree) && tree.type).toBe(HostExperienceSupportSettings);
    expect(state.redirected).toBeNull();
  });

  it("sends the target list to 設定 while it is not open (it would only say 準備中), and opens it when it is", async () => {
    await expect(open({})).rejects.toThrow("redirect:");
    expect(state.redirected).toBe("/host/settings");
    state.redirected = null;
    state.enabled = true;
    const tree = await open({});
    expect(isValidElement(tree) && tree.type).toBe(HostSupportSettings);
  });
});
