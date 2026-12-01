import "server-only";
import { guestReviewRepository } from "@/lib/experience/store-server";
import { isHostMock } from "@/lib/host/server";
import { reviewList } from "./console-data";

/**
 * レビュー is 準備中 when reviews/page.tsx would show its 「この画面は準備中です」: the guest reviews are closed (no store)
 * and the console's own list is unavailable (http mode). Not a read failure: an error never hides the entry.
 */
export function hostReviewsUnavailable(): boolean {
  return !guestReviewRepository() && reviewList({ reviews: [] }, isHostMock() ? "mock" : "http").status === "unavailable";
}
