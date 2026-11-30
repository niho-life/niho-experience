import "server-only";
import type { HostProvider } from "@/lib/host/providers";
import { loadSiteBookings } from "./site-bookings-server";
import { loadGuestQuestions } from "./guest-questions-server";
import { loadGuestReviews } from "./guest-reviews-server";
import { waitingSince } from "./messages";
import { reviewReplyStage } from "./reviews";
import type { HostBadges } from "./badges";
import { isHostMock } from "@/lib/host/server";
import { loadHostReviews } from "./data";

type Mark = HostBadges["bookings"];
const unavailable: Mark = { attention: null, count: null };
const closed: Mark = { attention: false, count: 0 };

export async function loadHostBadges(provider: HostProvider): Promise<HostBadges> {
  const reviews = isHostMock() && provider.memberRole === "OWNER"
    ? Promise.resolve((() => {
        const list = loadHostReviews(provider).list;
        return list.status === "ready" ? { status: "live" as const, reviews: list.reviews, nextCursor: null } : { status: "closed" as const };
      })())
    : loadGuestReviews(provider);
  const [bookingLoad, messageLoad, reviewLoad] = await Promise.all([
    loadSiteBookings(provider, null).catch(() => ({ status: "error" as const })),
    loadGuestQuestions(provider, null).catch(() => ({ status: "error" as const })),
    reviews.catch(() => ({ status: "error" as const })),
  ]);
  const pending = bookingLoad.status === "live" ? bookingLoad.bookings.filter((booking) => booking.status === "pending").length : 0;
  const bookings: Mark = bookingLoad.status === "live"
    ? { attention: pending > 0, count: bookingLoad.nextCursor === null && !bookingLoad.hasMore ? pending : null }
    : bookingLoad.status === "error" ? unavailable : closed;
  const waiting = messageLoad.status === "live" ? messageLoad.threads.filter((thread) => waitingSince(thread) !== null).length : 0;
  const messages: Mark = messageLoad.status === "live"
    ? { attention: waiting > 0, count: messageLoad.nextCursor === null ? waiting : null }
    : messageLoad.status === "error" ? unavailable : closed;
  const unreplied = reviewLoad.status === "live" ? reviewLoad.reviews.filter((review) => reviewReplyStage(review) === "open").length : 0;
  const menu: Mark = reviewLoad.status === "live"
    ? { attention: unreplied > 0, count: reviewLoad.nextCursor === null ? unreplied : null }
    : reviewLoad.status === "error" ? unavailable : closed;
  const appBadgeCount = bookings.count !== null && messages.count !== null ? bookings.count + messages.count : null;
  return { bookings, messages, menu, appBadgeCount };
}
