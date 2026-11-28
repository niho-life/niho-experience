import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  role: "OWNER",
  providerNotFound: false,
  getOverview: vi.fn(),
}));

vi.mock("@/host/data", () => ({
  hostPageContext: async () => ({
    provider: { id: "provider-one", kind: "BUSINESS", nihoUserId: "user-one", displayName: "Synthetic host", memberRole: state.role },
    providerNotFound: state.providerNotFound,
  }),
}));
vi.mock("@/lib/config", () => ({ config: { experienceHostPublicationApiEnabled: true, apiMode: "http" } }));
vi.mock("@/lib/experience/store-server", () => ({ providerHostBioRepository: () => ({ getConsoleOverview: state.getOverview }) }));
vi.mock("@/components/host/HostBioForm", () => ({ HostBioForm: (props: Record<string, unknown>) => createElement("div", { ...props, "data-form": "bio" }) }));
vi.mock("@/components/host/HostProviderMediaForm", () => ({ HostProviderMediaForm: (props: Record<string, unknown>) => createElement("div", { ...props, "data-form": "media" }) }));
vi.mock("@/components/host/HostSettingsBackLink", () => ({ HostSettingsBackLink: () => null }));
vi.mock("@/components/host/ui", () => ({
  HostPageBody: ({ children }: { children: ReactNode }) => createElement("main", null, children),
  PageHead: ({ title }: { title: string }) => createElement("h1", null, title),
}));

import HostProfilePage from "./page";

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

beforeEach(() => {
  state.role = "OWNER";
  state.providerNotFound = false;
  state.getOverview.mockReset();
  state.getOverview.mockResolvedValue({ kind: "BUSINESS" });
});

describe("host profile page", () => {
  it("shows host media editing to the provider owner", async () => {
    const tree = elements(await HostProfilePage({ searchParams: Promise.resolve({ providerId: "provider-one" }) }));
    expect(tree.find((element) => element.props.providerKind === "BUSINESS")?.props).toMatchObject({
      providerId: "provider-one",
      providerKind: "BUSINESS",
    });
  });

  it("does not show host media editing to a non-owner", async () => {
    state.role = "EDITOR";
    const tree = elements(await HostProfilePage({ searchParams: Promise.resolve({ providerId: "provider-one" }) }));
    expect(tree.some((element) => element.props.providerKind === "BUSINESS")).toBe(false);
    expect(state.getOverview).not.toHaveBeenCalled();
  });
});
