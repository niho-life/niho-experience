import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ href: "" }));
vi.mock("next/navigation", () => ({ redirect: (href: string) => { state.href = href; throw new Error("redirected"); } }));

import HostBookingGuidesPage from "./page";

describe("legacy booking guide route", () => {
  beforeEach(() => { state.href = ""; });

  // An old `?providerId=` is taken into the chosen host on the way (proxy, #964); the page itself names no host.
  it("redirects to the experience list", () => {
    expect(() => HostBookingGuidesPage()).toThrow("redirected");
    expect(state.href).toBe("/host/experiences");
  });
});
