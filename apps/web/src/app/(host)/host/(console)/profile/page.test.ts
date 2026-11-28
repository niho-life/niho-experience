import { isValidElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HostProfileWorkspace } from "@/components/host/HostProfileWorkspace";
import HostProfilePage from "./page";

const state = vi.hoisted(() => ({
  role: "OWNER",
  providerNotFound: false,
  overview: vi.fn(),
  summaries: vi.fn(),
}));

vi.mock("@/host/data", () => ({
  hostPageContext: async () => ({
    provider: { id: "provider-a", displayName: "合成ホスト", nihoUserId: "member-a", memberRole: state.role },
    providerNotFound: state.providerNotFound,
  }),
}));
vi.mock("@/lib/config", () => ({ config: { apiMode: "http", experienceHostPublicationApiEnabled: true } }));
vi.mock("@/lib/experience/store-server", () => ({
  providerHostBioRepository: () => ({ getConsoleOverview: state.overview }),
  memberProfileRepository: () => ({ listOtherMemberSummaries: state.summaries }),
}));

function workspaceProps(node: ReactNode): Record<string, unknown> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const props = workspaceProps(child);
      if (props) return props;
    }
  }
  if (!isValidElement<Record<string, unknown>>(node)) return null;
  return node.type === HostProfileWorkspace ? node.props : workspaceProps(node.props.children as ReactNode);
}

async function openProfile() {
  return workspaceProps(await HostProfilePage({ searchParams: Promise.resolve({ providerId: "provider-a" }) }));
}

beforeEach(() => {
  state.role = "OWNER";
  state.providerNotFound = false;
  state.overview.mockReset();
  state.summaries.mockReset();
});

describe("host profile page", () => {
  it("loads a personal host without reading member summaries", async () => {
    state.overview.mockResolvedValue({ kind: "PERSON", displayName: "公開する名前", state: { bioJa: "現在の紹介文", bioEn: null } });
    expect(await openProfile()).toMatchObject({ kind: "PERSON", name: "公開する名前", editable: true, initialBio: { bioJa: "現在の紹介文" } });
    expect(state.summaries).not.toHaveBeenCalled();
  });

  it("lets staff read only the confirmed host bio and loads member summaries for the current host", async () => {
    state.role = "COHOST";
    state.overview.mockResolvedValue({ kind: "BUSINESS", state: { bioJa: "現在の紹介文", bioEn: "Unconfirmed", englishConfirmed: false } });
    state.summaries.mockResolvedValue([{ name: "合成メンバー", visible: true }]);
    expect(await openProfile()).toMatchObject({
      kind: "BUSINESS", editable: false, live: true, summaries: [{ name: "合成メンバー", visible: true }],
      initialBio: { bioJa: "現在の紹介文", bioEn: "" },
    });
    expect(state.summaries).toHaveBeenCalledWith({ providerId: "provider-a", memberId: "member-a" });
  });

  it("does not load another host's profile through the selected host fallback", async () => {
    state.providerNotFound = true;
    expect(await openProfile()).toBeNull();
    expect(state.overview).not.toHaveBeenCalled();
    expect(state.summaries).not.toHaveBeenCalled();
  });
});
