import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  bookings: { status: "live", bookings: [], nextCursor: null } as Record<string, unknown>,
  messages: { status: "live", threads: [], nextCursor: null } as Record<string, unknown>,
  reviews: { status: "live", reviews: [], nextCursor: null } as Record<string, unknown>,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/host/server", () => ({ isHostMock: () => false }));
vi.mock("./data", () => ({ loadHostReviews: vi.fn() }));
vi.mock("./site-bookings-server", () => ({ loadSiteBookings: async () => state.bookings }));
vi.mock("./guest-questions-server", () => ({ loadGuestQuestions: async () => state.messages }));
vi.mock("./guest-reviews-server", () => ({ loadGuestReviews: async () => state.reviews }));

import { loadHostBadges } from "./badges-server";

const PROVIDER = { id: "provider-a", actorId: "actor-a", memberRole: "OWNER" } as never;

describe("loadHostBadges (#803)", () => {
  beforeEach(() => {
    state.bookings = { status: "live", bookings: [], nextCursor: null };
    state.messages = { status: "live", threads: [], nextCursor: null };
    state.reviews = { status: "live", reviews: [], nextCursor: null };
  });

  it("counts approval, reply and review attention independently", async () => {
    state.bookings = { status: "live", bookings: [{ status: "pending" }, { status: "confirmed" }], nextCursor: null };
    state.messages = { status: "live", threads: [{ needsReply: true, waitingSince: "2026-11-30T10:00", messages: [] }], nextCursor: null };
    state.reviews = { status: "live", reviews: [{ status: "published", reply: null }, { status: "published", reply: {} }], nextCursor: null };
    expect(await loadHostBadges(PROVIDER)).toEqual({
      bookings: { attention: true, count: 1 }, messages: { attention: true, count: 1 }, menu: { attention: true, count: 1 }, appBadgeCount: 2,
    });
  });

  it("keeps dots but hides partial totals", async () => {
    state.bookings = { status: "live", bookings: [{ status: "pending" }], nextCursor: "more" };
    expect(await loadHostBadges(PROVIDER)).toMatchObject({ bookings: { attention: true, count: null }, appBadgeCount: null });
  });

  it("fails closed when a read fails", async () => {
    state.messages = { status: "error" };
    expect(await loadHostBadges(PROVIDER)).toMatchObject({ messages: { attention: null, count: null }, appBadgeCount: null });
  });
});
