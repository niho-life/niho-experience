import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/host/shown-host", () => ({ withShownHost: <Page,>(page: Page) => page }));
import { HostProfileWorkspace } from "@/components/host/HostProfileWorkspace";
import HostProfilePage from "./page";

const state = vi.hoisted(() => ({
  role: "OWNER",
  providerKind: "BUSINESS",
  providerNotFound: false,
  overview: vi.fn(),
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
});

describe("host profile page", () => {
  it("loads a personal host's profile", async () => {
    state.providerKind = "INDIVIDUAL";
    state.overview.mockResolvedValue({ kind: "PERSON", displayName: "公開する名前", state: { bioJa: "現在の紹介文", bioEn: null } });
    const tree = await profileElements();
    const workspace = tree.find((element) => element.type === HostProfileWorkspace);
    expect(workspace?.props).toMatchObject({ kind: "PERSON", name: "公開する名前", editable: true, live: true, initialBio: { bioJa: "現在の紹介文" } });
    expect(workspace?.props).not.toHaveProperty("summaries");
  });

  it("lets staff read the confirmed host bio, and not edit the host", async () => {
    state.role = "COHOST";
    state.overview.mockResolvedValue({ kind: "BUSINESS", displayName: "公開名", displayNameEn: "Public Name", state: { bioJa: "現在の紹介文", bioEn: "Unconfirmed", englishConfirmed: false } });
    const tree = await profileElements();
    const workspace = tree.find((element) => element.type === HostProfileWorkspace);
    expect(workspace?.props).toMatchObject({
      kind: "BUSINESS", name: "公開名", nameEn: "Public Name", editable: false, live: true, initialBio: { bioJa: "現在の紹介文", bioEn: "" },
    });
  });

  it("reads only, with no experience API calls, for the editor role", async () => {
    state.role = "EDITOR";
    state.overview.mockResolvedValue({ kind: "BUSINESS", displayName: "公開名", state: { bioJa: null } });
    const workspace = (await profileElements()).find((element) => element.type === HostProfileWorkspace);
    expect(workspace?.props).toMatchObject({ name: "公開名", editable: false, live: false });
  });

  it("does not load another host's profile through the selected host fallback", async () => {
    state.providerNotFound = true;
    const tree = await profileElements();
    expect(tree.some((element) => element.type === HostProfileWorkspace)).toBe(false);
    expect(state.overview).not.toHaveBeenCalled();
  });
});
