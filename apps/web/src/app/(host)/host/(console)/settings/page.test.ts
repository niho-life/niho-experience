import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  sessionKind: "niho",
  hostTeamEnabled: false,
  loadConsole: vi.fn(),
  loadPayout: vi.fn(),
  loadCalendar: vi.fn(),
  loadAddress: vi.fn(),
  loadExperiencePayout: vi.fn(),
  providerRole: "OWNER",
  providerNotFound: false,
  chosenIgnored: false,
  translateEnabled: true,
  loadStandaloneTranslationSetting: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/host/shown-host", () => ({ withShownHost: <Page,>(page: Page) => page }));
vi.mock("@/host/data", () => ({
  hostPageContext: async () => ({
    session: { kind: state.sessionKind, displayName: "Synthetic host", iconUrl: null },
    providers: [],
    provider: { id: "provider-one", displayName: "Synthetic provider", memberRole: state.providerRole },
    providerNotFound: state.providerNotFound,
    chosenIgnored: state.chosenIgnored,
  }),
  loadHostConsoleData: state.loadConsole,
  loadHostPayout: state.loadPayout,
}));
vi.mock("@/host/calendar-server", () => ({ loadHostCalendar: state.loadCalendar }));
vi.mock("@/host/notification-address-server", () => ({ loadNotificationAddress: state.loadAddress }));
vi.mock("@/host/payout-account-server", () => ({ loadExperiencePayout: state.loadExperiencePayout }));
vi.mock("@/host/standalone-translation-settings-server", () => ({ loadStandaloneTranslationSetting: (...args: unknown[]) => state.loadStandaloneTranslationSetting(...args) }));
vi.mock("@/lib/host/translate-rooms-server", () => ({ translateRoomsEnabled: () => state.translateEnabled }));
vi.mock("@/lib/experience/calendar-actor", () => ({ resolveCalendarContext: vi.fn() }));
vi.mock("@/lib/host/server", () => ({ isHostMock: () => true }));
vi.mock("@/lib/host/provider-operations-server", () => ({ providerOperationsEnabled: () => false }));
vi.mock("@/lib/config", () => ({ config: {
  get hostTeamEnabled() { return state.hostTeamEnabled; },
  hostPwaEnabled: true,
  hostPushEnabled: false,
  hostPushVapidPublicKey: "",
  hostArticleLinksEnabled: true,
  hostMailEnabled: true,
  experienceHostPublicationApiEnabled: false,
  nihoWebOrigin: "https://niho.example",
} }));

import { HostSettingsDefaultItem } from "@/components/host/HostSettingsDefaultItem";
import { HostNotice } from "@/components/host/HostNotice";
import { HostSettingsIndex } from "@/components/host/HostSettingsIndex";
import { HostStandaloneTranslateSetting } from "@/components/host/HostStandaloneTranslateSetting";
import HostSettingsPage from "./page";

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

beforeEach(() => {
  state.sessionKind = "niho";
  state.hostTeamEnabled = false;
  state.loadConsole.mockReset();
  state.loadPayout.mockReset();
  state.loadCalendar.mockReset();
  state.loadAddress.mockReset();
  state.loadExperiencePayout.mockReset();
  state.providerRole = "OWNER";
  state.chosenIgnored = false;
  state.translateEnabled = true;
  state.loadStandaloneTranslationSetting.mockReset();
  state.loadStandaloneTranslationSetting.mockResolvedValue({ status: "live", enabled: false });
});

describe("host settings server assembly", () => {
  it("forwards the moved sections to their new screens before looking at the provider", async () => {
    const redirected = async (query: Record<string, string | string[]>) => {
      try { await HostSettingsPage({ searchParams: Promise.resolve(query) }); } catch (error) { return (error as { digest?: string }).digest ?? String(error); }
      return null;
    };
    expect(await redirected({ providerId: "provider-one", section: "team" })).toContain("/host/members");
    expect(await redirected({ providerId: "provider-one", section: "account", niho: ["linked"] })).toContain("/host/account?niho=linked");
    expect(await redirected({ providerId: "provider-one", section: "device" })).toContain("/host/account#account-device");
    expect(await redirected({ providerId: "provider-one", section: "meeting" })).toContain("/host/experiences");
    expect(state.loadConsole).not.toHaveBeenCalled();
  });

  it("sends ?section=support (NIHOサポート) to 売り方 for the owner, and to the overview for another role (#868, #940)", async () => {
    const redirected = async (role: string) => {
      state.providerRole = role;
      try { await HostSettingsPage({ searchParams: Promise.resolve({ providerId: "provider-one", section: "support" }) }); } catch (error) { return (error as { digest?: string }).digest ?? String(error); }
      return null;
    };
    expect(await redirected("OWNER")).toContain("/host/settings?section=sales");
    expect(await redirected("EDITOR")).toContain("/host/settings");
    expect(state.loadConsole).not.toHaveBeenCalled();
  });

  it("does not send a host that could not be opened to another host's NIHOサポート: the overview and its notice instead (#868)", async () => {
    state.providerRole = "OWNER";
    state.providerNotFound = true;
    try {
      const tree = await HostSettingsPage({ searchParams: Promise.resolve({ providerId: "no-such-host", section: "support" }) });
      expect(elements(tree).find((element) => element.type === HostSettingsIndex)).toBeDefined();
      expect(elements(tree).some((element) => element.type === HostNotice && element.props.tone === "warn")).toBe(true);
    } finally {
      state.providerNotFound = false;
    }
  });

  it("does not act on Stripe's way back for a host this person cannot open, kept chosen on the way here (#964)", async () => {
    state.loadConsole.mockResolvedValue({ settings: {}, googleConnection: null });
    state.loadPayout.mockResolvedValue({ load: { status: "unavailable" }, notice: null, redirectTo: null });
    state.chosenIgnored = true;
    // The overview, as for a host that could not be opened: Stripe is not asked for a new link for the host shown instead.
    await HostSettingsPage({ searchParams: Promise.resolve({ connect: "refresh" }) }).catch(() => undefined);
    expect(state.loadPayout).not.toHaveBeenCalled();
    state.chosenIgnored = false;
    await HostSettingsPage({ searchParams: Promise.resolve({ connect: "refresh" }) }).catch(() => undefined);
    expect(state.loadPayout).toHaveBeenCalledWith(expect.anything(), { connect: "refresh" });
  });

  it("renders the overview from provider context without loading every setting", async () => {
    const tree = elements(await HostSettingsPage({ searchParams: Promise.resolve({ providerId: "provider-one" }) }));
    const settingsIndex = tree.find((element) => element.type === HostSettingsIndex);
    expect(settingsIndex?.key).toBe("provider-one");
    expect(settingsIndex?.props).toMatchObject({
      role: "OWNER",
      articlesEnabled: true,
      standaloneTranslation: { status: "live", enabled: false },
    });
    expect(state.loadStandaloneTranslationSetting).toHaveBeenCalledWith(expect.objectContaining({ id: "provider-one" }));
    expect(state.loadConsole).not.toHaveBeenCalled();
    expect(state.loadPayout).not.toHaveBeenCalled();
    expect(state.loadCalendar).not.toHaveBeenCalled();
    expect(state.loadAddress).not.toHaveBeenCalled();
    expect(state.loadExperiencePayout).not.toHaveBeenCalled();
  });

  it("moves on from lg to the first item that reads nothing from outside, keeping the host", async () => {
    const opensOn = async (role: string, query: Record<string, string> = {}) => {
      state.providerRole = role;
      return elements(await HostSettingsPage({ searchParams: Promise.resolve({ providerId: "provider-one", ...query }) })).find((element) => element.type === HostSettingsDefaultItem)?.props.href;
    };
    expect(await opensOn("OWNER")).toBe("/host/profile");
    expect(await opensOn("EDITOR")).toBe("/host/profile");
    expect(await opensOn("VIEWER")).toBe("/host/settings?section=notifications");
    // A section screen stays where it is (Stripe's way back and the other sections draw no overview at all).
    expect(await opensOn("OWNER", { section: "translation" })).toBeUndefined();
  });

  it("omits advanced settings for non-owners and when the environment flag is off", async () => {
    state.providerRole = "EDITOR";
    let tree = elements(await HostSettingsPage({ searchParams: Promise.resolve({ providerId: "provider-one" }) }));
    expect(tree.find((element) => element.type === HostSettingsIndex)?.props.standaloneTranslation).toBeNull();
    expect(state.loadStandaloneTranslationSetting).not.toHaveBeenCalled();

    state.providerRole = "OWNER";
    state.translateEnabled = false;
    tree = elements(await HostSettingsPage({ searchParams: Promise.resolve({ providerId: "provider-one" }) }));
    expect(tree.find((element) => element.type === HostSettingsIndex)?.props.standaloneTranslation).toBeNull();
    expect(state.loadStandaloneTranslationSetting).not.toHaveBeenCalled();
  });

  it("opens the existing translation switch in its own section without loading unrelated settings", async () => {
    const tree = elements(await HostSettingsPage({ searchParams: Promise.resolve({ providerId: "provider-one", section: "translation" }) }));
    expect(tree.find((element) => element.type === HostStandaloneTranslateSetting)?.props).toMatchObject({
      providerId: "provider-one",
      initialEnabled: false,
    });
    expect(state.loadStandaloneTranslationSetting).toHaveBeenCalledOnce();
    expect(state.loadConsole).not.toHaveBeenCalled();
    expect(state.loadPayout).not.toHaveBeenCalled();
    expect(state.loadCalendar).not.toHaveBeenCalled();
    expect(state.loadAddress).not.toHaveBeenCalled();
  });
});
