import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  provider: { id: "provider-a", displayName: "鎌倉の台所", memberRole: "OWNER", actorId: "actor-a" } as Record<string, unknown> | null,
  linkProviderId: "provider-a" as string | null,
  operator: null as Record<string, unknown> | null,
  published: true as boolean | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (href: string) => { throw new Error(`REDIRECT:${href}`); } }));
vi.mock("@/host/data", () => ({ hostPageContext: async () => ({ provider: state.provider, linkProviderId: state.linkProviderId }) }));
vi.mock("@/lib/experience/calendar-actor", () => ({ resolveCalendarContext: async () => ({ choice: state.operator }) }));
vi.mock("@/host/landing-server", () => ({ ownerHasPublishedExperience: async () => state.published }));

import HostHomeRedirect from "./page";

async function destination(query: Record<string, string> = {}): Promise<string> {
  try {
    await HostHomeRedirect({ searchParams: Promise.resolve(query) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("REDIRECT:")) return message.slice(9);
    throw error;
  }
  throw new Error("redirect was not called");
}

describe("/host/home compatibility entrance (#803)", () => {
  beforeEach(() => {
    state.provider = { id: "provider-a", displayName: "鎌倉の台所", memberRole: "OWNER", actorId: "actor-a" };
    state.linkProviderId = "provider-a";
    state.operator = null;
    state.published = true;
  });

  it("preserves providerId and sends an OWNER to bookings or experiences by publication", async () => {
    expect(await destination({ providerId: "provider-a" })).toBe("/host/bookings?providerId=provider-a");
    state.published = false;
    expect(await destination({ providerId: "provider-a" })).toBe("/host/experiences?providerId=provider-a");
    state.published = null;
    expect(await destination({ providerId: "provider-a" })).toBe("/host/bookings?providerId=provider-a");
  });

  it("uses each role's first permitted screen", async () => {
    state.provider = { ...state.provider!, memberRole: "EDITOR" };
    expect(await destination()).toBe("/host/experiences?providerId=provider-a");
    state.provider = { ...state.provider!, memberRole: "VIEWER" };
    expect(await destination()).toBe("/host/bookings?providerId=provider-a");
    state.operator = { kind: "OPERATOR", id: "operator-provider" };
    expect(await destination()).toBe("/host/calendar?providerId=operator-provider");
  });

  it("sends an account without a host to menu without a redirect loop", async () => {
    state.provider = null;
    state.linkProviderId = null;
    expect(await destination()).toBe("/host/menu");
  });
});
