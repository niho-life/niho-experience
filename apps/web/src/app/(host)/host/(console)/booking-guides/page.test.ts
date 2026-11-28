import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ href: "" }));
vi.mock("next/navigation", () => ({ redirect: (href: string) => { state.href = href; throw new Error("redirected"); } }));

import HostBookingGuidesPage from "./page";

describe("legacy booking guide route", () => {
  beforeEach(() => { state.href = ""; });

  it("redirects to the experience list and preserves the selected provider", async () => {
    await expect(HostBookingGuidesPage({ searchParams: Promise.resolve({ providerId: "provider-one" }) })).rejects.toThrow("redirected");
    expect(state.href).toBe("/host/experiences?providerId=provider-one");
  });

  it("keeps the first providerId when the old URL contains multiple values", async () => {
    await expect(HostBookingGuidesPage({ searchParams: Promise.resolve({ providerId: ["provider-one", "provider-two"] }) })).rejects.toThrow("redirected");
    expect(state.href).toBe("/host/experiences?providerId=provider-one");
  });
});
