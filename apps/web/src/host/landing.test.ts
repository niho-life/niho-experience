import { describe, expect, it } from "vitest";
import { hostInitialPath } from "./landing";

describe("hostInitialPath (#803)", () => {
  it("opens the first permitted member screen", () => {
    expect(hostInitialPath({ kind: "MEMBER", role: "OWNER", hasPublishedExperience: true })).toBe("/host/bookings");
    expect(hostInitialPath({ kind: "MEMBER", role: "OWNER", hasPublishedExperience: false })).toBe("/host/experiences");
    expect(hostInitialPath({ kind: "MEMBER", role: "OWNER", hasPublishedExperience: null })).toBe("/host/bookings");
    expect(hostInitialPath({ kind: "MEMBER", role: "COHOST" })).toBe("/host/bookings");
    expect(hostInitialPath({ kind: "MEMBER", role: "VIEWER" })).toBe("/host/bookings");
    expect(hostInitialPath({ kind: "MEMBER", role: "EDITOR" })).toBe("/host/experiences");
  });

  it("keeps operators and accounts without a host inside their boundary", () => {
    expect(hostInitialPath({ kind: "OPERATOR" })).toBe("/host/calendar");
    expect(hostInitialPath({ kind: "NONE" })).toBe("/host/menu");
  });
});
