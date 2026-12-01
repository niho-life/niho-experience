import { Children, createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { HOST_PROVIDER_OWNER_LIMIT } from "@niho-experience/experience-store";
import type { HostConsoleChoice } from "@/lib/host/providers";

const mocks = vi.hoisted(() => ({ assignments: vi.fn(), selfRegistration: false, sessionKind: "niho", reviewStore: null as object | null, mock: false }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/host/bookings", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/config", () => ({ config: {
  hostPwaEnabled: false,
  nihoWebOrigin: "https://niho.example",
  get hostSelfRegistrationEnabled() { return mocks.selfRegistration; },
} }));
vi.mock("@/lib/experience/store-server", () => ({ productOperatorRepository: () => ({ listAssignments: mocks.assignments }), guestReviewRepository: () => mocks.reviewStore }));
vi.mock("@/lib/host/server", () => ({
  requireHostConsole: vi.fn(), isHostMock: () => mocks.mock,
  readHostSession: async () => ({ kind: mocks.sessionKind, accessToken: "synthetic-access-token", displayName: "Synthetic teacher", iconUrl: null, accessTokenExpiresAt: Date.now() + 3600_000 }),
  loadHostProviders: async () => ({ status: "ok", providers: [
    { id: "owned-provider", nihoUserId: "synthetic-cohost", displayName: "Owned provider", memberRole: "OWNER" },
    { id: "provider-a", nihoUserId: "seller-a", displayName: "Synthetic provider", memberRole: "COHOST" },
  ] }),
}));

import HostConsoleLayout from "./layout";
import { HostShell } from "@/components/host/HostShell";
import { HostSidebar, hostNavForChoice, hostWriterNavAllowed } from "@/components/host/HostNav";
import { HostHeader } from "@/components/host/HostHeader";

beforeEach(() => {
  mocks.selfRegistration = false;
  mocks.sessionKind = "niho";
  mocks.reviewStore = null;
  mocks.mock = false;
  mocks.assignments.mockResolvedValue([{ providerId: "provider-a", productId: "tea-a", productTitle: "Synthetic tea", sellerDisplayName: "Synthetic seller", assignmentLabel: "Teacher", grantVersion: 1 }]);
});

async function shellProps() {
  const tree = await HostConsoleLayout({ children: createElement("div", null, "Calendar") });
  const shell = Children.toArray(tree.props.children).find((node) => isValidElement(node) && node.type === HostShell);
  expect(shell).toBeDefined();
  return (shell as ReactElement<{ providers: readonly HostConsoleChoice[]; reviewsUnavailable?: boolean; writePath?: string; addHost: { state: string; limit: number } }>).props;
}

const shellChoices = async () => (await shellProps()).providers;

it("always sends the host writer entry to same-origin /write", async () => {
  expect((await shellProps()).writePath).toBe("/write");
  const choices = await shellChoices();
  expect(hostWriterNavAllowed(choices.find((choice) => choice.id === "owned-provider"), "/write")).toBe(true);
  expect(hostWriterNavAllowed(choices.find((choice) => choice.id === "provider-a"), "/write")).toBe(false);
  expect(hostWriterNavAllowed(undefined, "/write", true)).toBe(true);
  expect(hostWriterNavAllowed(undefined, "/write")).toBe(false);
});

it("passes the actual HostShell an operator choice for a COHOST with an owned identity and assigned product", async () => {
  const choices = await shellChoices();
  const target = choices.find((choice) => choice.id === "provider-a");
  expect(target).toMatchObject({ id: "provider-a", kind: "OPERATOR", memberRole: null });
  expect(hostNavForChoice(target!).map((item) => item.href)).toEqual(["/host/calendar"]);
});

it("keeps a genuine COHOST's established member read navigation when no product grant exists", async () => {
  mocks.assignments.mockResolvedValue([]);
  const choices = await shellChoices();
  expect(choices.find((choice) => choice.id === "provider-a")).toMatchObject({ id: "provider-a", kind: "MEMBER", memberRole: "COHOST" });
});

it("offers PC host registration with the same flag and Experience session requirement as the menu", async () => {
  expect((await shellProps()).addHost.state).toBe("hidden");
  mocks.selfRegistration = true;
  expect((await shellProps()).addHost.state).toBe("hidden");
  mocks.sessionKind = "experience";
  expect((await shellProps()).addHost).toEqual({ state: "available", limit: HOST_PROVIDER_OWNER_LIMIT });
});

it("opens the PC host list for a single member choice when host registration is available", () => {
  const member: HostConsoleChoice = { id: "provider-a", kind: "MEMBER", displayName: "Synthetic host", memberRole: "OWNER" };
  const operator: HostConsoleChoice = { id: "provider-a", kind: "OPERATOR", displayName: "Synthetic host", memberRole: null };
  const renderSidebar = (provider: HostConsoleChoice, state: "available" | "hidden") =>
    renderToStaticMarkup(createElement(HostSidebar, {
      account: { displayName: "Synthetic person", iconUrl: null },
      providers: [provider],
      nihoAppUrl: "https://niho.example",
      addHost: { state, limit: 3 },
    }));
  const eligible = renderSidebar(member, "available");
  expect(eligible).toContain("ホストを切り替える");
  expect(eligible).toContain('href="/host/start"');
  for (const ineligible of [renderSidebar(member, "hidden"), renderSidebar(operator, "available")]) {
    expect(ineligible).not.toContain("ホストを切り替える");
    expect(ineligible).not.toContain('href="/host/start"');
  }
});

it("hides レビュー only when the server says it is 準備中 (no store in http mode), never for a read failure", async () => {
  expect((await shellProps()).reviewsUnavailable).toBe(true);
  mocks.reviewStore = {};
  expect((await shellProps()).reviewsUnavailable).toBe(false);
  mocks.reviewStore = null;
  mocks.mock = true;
  expect((await shellProps()).reviewsUnavailable).toBe(false);
});

it("opens the PC header's host list for a single member choice when host registration is available, and keeps レビュー out while 準備中", () => {
  const member: HostConsoleChoice = { id: "provider-a", kind: "MEMBER", displayName: "Synthetic host", memberRole: "OWNER" };
  const operator: HostConsoleChoice = { id: "provider-a", kind: "OPERATOR", displayName: "Synthetic host", memberRole: null };
  const render = (provider: HostConsoleChoice, state: "available" | "hidden", reviewsUnavailable = false) =>
    renderToStaticMarkup(createElement(HostHeader, {
      account: { displayName: "Synthetic person", iconUrl: null },
      providers: [provider],
      nihoAppUrl: "https://niho.example",
      addHost: { state, limit: 3 },
      reviewsUnavailable,
    }));
  const eligible = render(member, "available");
  expect(eligible).toContain("ホストを切り替える");
  expect(eligible).toContain("レビュー");
  for (const ineligible of [render(member, "hidden"), render(operator, "available")]) expect(ineligible).not.toContain("ホストを切り替える");
  expect(render(member, "hidden", true)).not.toContain("レビュー");
});
