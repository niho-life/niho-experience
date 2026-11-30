import { describe, expect, it } from "vitest";
import { hostBadgesFrom } from "./badges";

describe("hostBadgesFrom", () => {
  it("keeps dots while omitting partial counts", () => {
    expect(hostBadgesFrom({ bookings: { attention: true, count: null }, messages: { attention: false, count: 0 }, menu: { attention: true, count: 2 }, appBadgeCount: null }))
      .toEqual({ bookings: { attention: true, count: null }, messages: { attention: false, count: 0 }, menu: { attention: true, count: 2 }, appBadgeCount: null });
  });
  it("fails closed for malformed responses", () => {
    expect(hostBadgesFrom(null)).toBeNull();
    expect(hostBadgesFrom({ bookings: { attention: true, count: -1 } })).toBeNull();
  });
});
