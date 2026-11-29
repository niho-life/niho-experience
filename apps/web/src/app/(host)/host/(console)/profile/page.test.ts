import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HostProviderMediaForm } from "@/components/host/HostProviderMediaForm";
import { HostProfileWorkspace } from "@/components/host/HostProfileWorkspace";
import HostProfilePage from "./page";

const state = vi.hoisted(() => ({
  role: "OWNER",
  providerKind: "BUSINESS",
  providerNotFound: false,
  overview: vi.fn(),
  summaries: vi.fn(),
}));

vi.mock("@/host/data", () => ({
  hostPageContext: async () => ({
    provider: { id: "provider-a", kind: state.providerKind, displayName: "合成ホスト", actorId: "member-a", memberRole: state.role },
    providerNotFound: state.providerNotFound,
  }),
}));
vi.mock("@/lib/config", () => ({ config: { apiMode: "http", experienceHostPublicationApiEnabled: true } }));
vi.mock("@/lib/experience/store-server", () => ({
  providerHostBioRepository: () => ({ getConsoleOverview: state.overview }),
  memberProfileRepository: () => ({ listOtherMemberSummaries: state.summaries }),
}));
vi.mock("@/components/host/HostProviderMediaForm", () => ({
  HostProviderMediaForm: (props: Record<string, unknown>) => createElement("div", { ...props, "data-form": "media" }),
}));
vi.mock("@/components/host/HostSettingsBackLink", () => ({ HostSettingsBackLink: () => null }));
vi.mock("@/components/host/ui", () => ({
  HostPageBody: ({ children }: { children: ReactNode }) => createElement("main", null, children),
  PageHead: ({ title }: { title: string }) => createElement("h1", null, title),
}));

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

async function profileElements() {
  return elements(await HostProfilePage({ searchParams: Promise.resolve({ providerId: "provider-a" }) }));
}

beforeEach(() => {
  state.role = "OWNER";
  state.providerKind = "BUSINESS";
  state.providerNotFound = false;
  state.overview.mockReset();
  state.summaries.mockReset();
});

describe("host profile page", () => {
  it("loads a personal host without reading member summaries", async () => {
    state.providerKind = "INDIVIDUAL";
    state.overview.mockResolvedValue({ kind: "PERSON", displayName: "公開する名前", state: { bioJa: "現在の紹介文", bioEn: null } });
    const tree = await profileElements();
    const workspace = tree.find((element) => element.type === HostProfileWorkspace);
    expect(workspace?.props).toMatchObject({ kind: "PERSON", name: "公開する名前", editable: true, initialBio: { bioJa: "現在の紹介文" } });
    expect(state.summaries).not.toHaveBeenCalled();
  });

  it("lets staff read the confirmed host bio and loads summaries for the current host", async () => {
    state.role = "COHOST";
    state.overview.mockResolvedValue({ kind: "BUSINESS", displayName: "公開名", displayNameEn: "Public Name", state: { bioJa: "現在の紹介文", bioEn: "Unconfirmed", englishConfirmed: false } });
    state.summaries.mockResolvedValue([{ name: "合成メンバー", visible: true }]);
    const tree = await profileElements();
    const workspace = tree.find((element) => element.type === HostProfileWorkspace);
    expect(workspace?.props).toMatchObject({
      kind: "BUSINESS", name: "公開名", nameEn: "Public Name", editable: false, live: true, summaries: [{ name: "合成メンバー", visible: true }],
      initialBio: { bioJa: "現在の紹介文", bioEn: "" },
    });
    expect(state.summaries).toHaveBeenCalledWith({ providerId: "provider-a", memberId: "member-a" });
  });

  it("uses the public profile kind for owner media editing", async () => {
    state.overview.mockResolvedValue({ kind: "PERSON", displayName: "合成ホスト", state: { bioJa: "", bioEn: null } });
    state.summaries.mockResolvedValue([]);
    const media = (await profileElements()).find((element) => element.type === HostProviderMediaForm);
    expect(media?.props).toMatchObject({ providerId: "provider-a", providerKind: "PERSON", editable: true });
  });

  it("does not show host media editing to a non-owner", async () => {
    state.role = "EDITOR";
    state.overview.mockResolvedValue({ kind: "BUSINESS", displayName: "公開名", state: { bioJa: null } });
    const tree = await profileElements();
    expect(tree.find((element) => element.type === HostProviderMediaForm)?.props).toMatchObject({ editable: false });
    expect(tree.find((element) => element.type === HostProfileWorkspace)?.props).toMatchObject({ name: "公開名", editable: false });
  });

  it("does not load another host's profile through the selected host fallback", async () => {
    state.providerNotFound = true;
    const tree = await profileElements();
    expect(tree.some((element) => element.type === HostProfileWorkspace)).toBe(false);
    expect(tree.some((element) => element.type === HostProviderMediaForm)).toBe(false);
    expect(state.overview).not.toHaveBeenCalled();
    expect(state.summaries).not.toHaveBeenCalled();
  });
});
