import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  live: { status: "error" } as { status: string },
  list: { status: "unavailable" } as { status: string; reviews?: unknown[] },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/host/shown-host", () => ({ withShownHost: <Page,>(page: Page) => page }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/host/data", () => ({
  hostPageContext: async () => ({
    session: {},
    provider: { id: "sample-provider", displayName: "Synthetic provider", memberRole: "OWNER" },
    providerNotFound: false,
  }),
  loadHostReviews: () => ({ list: state.list, experiences: [], now: "2026-12-01T09:00" }),
}));
vi.mock("@/host/guest-reviews-server", () => ({
  GUEST_REVIEW_LOAD_FAILED_TEXT: "レビューを読み込めませんでした。時間をおいて、ページを読み込み直してください。",
  GUEST_REVIEW_OWNER_ONLY_TEXT: "レビューはオーナーが確認できます",
  loadGuestReviews: async () => state.live,
}));
vi.mock("@/host/review-actions", () => ({}));
vi.mock("@/host/actions", () => ({}));

import HostReviewsPage from "./page";

const html = async () => renderToStaticMarkup(await HostReviewsPage({ searchParams: Promise.resolve({}) }));

beforeEach(() => {
  state.live = { status: "error" };
  state.list = { status: "unavailable" };
});

describe("レビュー when it cannot be shown (#843)", () => {
  it("does not hide a read that failed: it says so and offers 読み直す to the same screen", async () => {
    const page = await html();
    expect(page).toContain("レビューを読み込めませんでした");
    expect(page).toContain("時間をおいて、ページを読み込み直してください。");
    expect(page).toContain('href="/host/reviews"');
    expect(page).toContain("読み直す");
  });

  it("offers nothing to press when the reviews are only for the owner or not open yet", async () => {
    state.live = { status: "owner-only" };
    const ownerOnly = await html();
    expect(ownerOnly).toContain("レビューはオーナーが確認できます");
    expect(ownerOnly).not.toContain("読み直す");

    state.live = { status: "closed" };
    const unavailable = await html();
    expect(unavailable).toContain("この画面は準備中です");
    expect(unavailable).toContain("予約者のレビューは、NIHO との接続ができしだいここで読み、返信できるようになります。");
    expect(unavailable).not.toContain("読み直す");
  });
});
