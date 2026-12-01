import "server-only";
import {
  StoreAccessDeniedError,
  StoreConflictError,
  StoreNotFoundError,
  StoreValidationError,
  type BookingCancellations,
  type CancellationReason,
  type CancellationResult,
  type GuestBookingRepository,
  type HostActor,
  type HostGuestBooking,
  type HostGuestBookingPage,
} from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { sendRefunds, stripeRefundSubmitter } from "@/lib/experience/booking-refunds";
import { bookingCancellations, experiencePublicationRepository, guestBookingRepository, translateSiteBookingRepository } from "@/lib/experience/store-server";
import type { HostProvider } from "@/lib/host/providers";
import { hostProductMediaPath } from "@/lib/host/routes";
import { isHostMock, loadHostProviders, readHostSession } from "@/lib/host/server";
import { accessTokenUsable } from "@/lib/host/session";
import type { BookingExperience } from "./bookings";
import { HOST_INVALID_INPUT_TEXT, HOST_SESSION_ENDED_TEXT } from "./errors";
import { addDays, todayInJapan, yen } from "./format";
import { MOCK_TODAY } from "./mock/bookings";
import { MOCK_KITCHEN_EXPERIENCES, MOCK_STUDIO_EXPERIENCES } from "./mock/experiences";
import { mockExperienceBookings } from "./mock/experience-reservations";
import type { HostActionResult } from "./payout";
import { SITE_BOOKING_LOAD_FAILED_TEXT, SITE_CANCEL_RESULT_UNKNOWN_TEXT, siteBooking, siteBookingExperiences, siteBookingNotCancelledText } from "./site-bookings";
import type { HostBooking } from "./types";

/*
 * 予約's bookings made on this site, kept in the experience DB (#285 slice 8, docs/guest-booking.md「ホストの画面」).
 * NIHO proves the account and that it is the provider's OWNER; the experience store checks its own OWNER
 * membership as well (ADR 0002), as 予約前の質問 does. With guest sales closed, the translate flag may expose
 * existing bookings read-only for the OWNER's interpreter flow. The guest's address never reaches the console.
 */

export const SITE_BOOKING_OWNER_ONLY_TEXT = "このサイトで受けた予約は、オーナーとスタッフ（担当：すべての体験）が確認できます";

/** The list reads this many bookings: the upcoming ones from today, the nearest first, then the latest past ones. */
const LIST_LIMIT = 100;

/** Use the authenticated NIHO identity returned by contract v1; Experience checks membership again. */
export function ownerActor(provider: Pick<HostProvider, "id" | "actorId" | "memberRole">): HostActor {
  if (provider.memberRole !== "OWNER") throw new Error("A current provider owner is required.");
  return { providerId: provider.id, actorId: provider.actorId, calendarRoleCeiling: "OWNER" };
}

/** Read/reply authority only. Do not pass this actor to cancellation, refund, sales or payout code. */
export function bookingReaderActor(provider: Pick<HostProvider, "id" | "actorId" | "memberRole">): HostActor {
  if (provider.memberRole !== "OWNER" && provider.memberRole !== "COHOST") throw new Error("A current booking reader is required.");
  return { providerId: provider.id, actorId: provider.actorId, calendarRoleCeiling: provider.memberRole === "OWNER" ? "OWNER" : "EDITOR" };
}

/** The start of the day in Japan: the list's これから counts today's bookings, as the screen does (ホーム's 今日 too). */
export function startOfJapanDay(today: string): string {
  return new Date(`${today}T00:00:00+09:00`).toISOString();
}

/** One page as 予約 shows it. */
export interface HostSiteBookingPage {
  bookings: HostBooking[];
  experiences: BookingExperience[];
  /** 続きを見る reads the rest from here; null when every booking is on the list. */
  nextCursor: string | null;
}

function screenPage(bookings: readonly HostGuestBooking[], nextCursor: string | null, ownerFinancial: boolean): HostSiteBookingPage {
  return { bookings: bookings.map((booking) => siteBooking(booking, ownerFinancial)), experiences: siteBookingExperiences(bookings), nextCursor };
}

/**
 * Whether a booking made here has its messages with the guest (#285 slice 6b): open with the guest's booking page
 * (booking on this site and the mail job), where the guest reads and writes them.
 */
export function siteBookingMessagesEnabled(): boolean {
  return config.guestBookingEnabled && config.guestMailEnabled;
}

export type HostSiteBookingsLoad =
  | (HostSiteBookingPage & {
      status: "live";
      /** `?booking=` names none of the provider's bookings made here. */
      requestedMissing: boolean;
      today: string;
      /** Each booking leads to its messages with the guest (#285 slice 6b). */
      messages: boolean;
      /** Guest sales are closed; existing reservations are shown for interpreter access only. */
      readOnly: boolean;
      /** The store may have another page even while this view suppresses pagination. */
      hasMore?: boolean;
      /** Cancellation/refund is always OWNER-only, independently of message and pagination access. */
      canCancel: boolean;
      /** The preview's synthetic bookings (`?mock=site-bookings`): read only, nothing is sent. */
      preview?: true;
    })
  /** Not kept here for them: the flag is off, no DB, not the OWNER (NIHO or the experience DB). Today's screen. */
  | { status: "closed" }
  | { status: "error" };

/** The ordinary mock sign-in and the explicit site-bookings alias share this provider-scoped preview. */
function previewSiteBookings(provider: HostProvider, requestedBooking: string | null): HostSiteBookingsLoad {
  if (provider.memberRole !== "OWNER" && provider.memberRole !== "COHOST") return { status: "closed" };
  const bookings = mockExperienceBookings(provider.id);
  const requestedMissing = requestedBooking !== null && !bookings.some((booking) => booking.publicBookingId === requestedBooking);
  return { status: "live", ...screenPage(bookings, null, provider.memberRole === "OWNER"), requestedMissing, today: MOCK_TODAY, messages: true, readOnly: true, canCancel: false, preview: true };
}

/**
 * 予約 for an OWNER (NIHO's role): the provider's bookings made here, with the one `?booking=` names among them.
 * Mock mode reads the same provider-scoped Experience fixtures for every scenario; no external booking API is called.
 */
export async function loadSiteBookings(provider: HostProvider, requestedBooking: string | null, { covers = false } = {}): Promise<HostSiteBookingsLoad> {
  if (isHostMock()) {
    const preview = previewSiteBookings(provider, requestedBooking);
    if (!covers || preview.status !== "live") return preview;
    return { ...preview, experiences: preview.experiences.map((experience) => ({
      ...experience,
      coverUrl: [...MOCK_KITCHEN_EXPERIENCES, ...MOCK_STUDIO_EXPERIENCES].find(({ id }) => id === experience.id)?.cover ?? null,
    })) };
  }
  const salesBookings = guestBookingRepository();
  const bookings = salesBookings ?? translateSiteBookingRepository();
  if (!bookings || (provider.memberRole !== "OWNER" && provider.memberRole !== "COHOST")) return { status: "closed" };
  const readOnly = !salesBookings;
  const actor = bookingReaderActor(provider);
  const today = todayInJapan(Date.now());
  try {
    const page = await bookings.listGuestBookingsForHost(actor, { from: startOfJapanDay(today), limit: LIST_LIMIT });
    const stored = [...page.bookings];
    let requestedMissing = false;
    if (requestedBooking && !stored.some((booking) => booking.publicBookingId === requestedBooking)) {
      try {
        stored.push(await bookings.getGuestBookingForHost(actor, requestedBooking));
      } catch (error) {
        if (!(error instanceof StoreNotFoundError || error instanceof StoreValidationError)) throw error;
        requestedMissing = true;
      }
    }
    const view = screenPage(stored, readOnly ? null : page.nextCursor, provider.memberRole === "OWNER");
    const media = covers && config.experienceHostPublicationApiEnabled && provider.memberRole === "OWNER" ? experiencePublicationRepository() : null;
    if (media) {
      const near = new Set(stored.filter((booking) => booking.localDate === today || booking.localDate === addDays(today, 1)).map((booking) => booking.productId));
      view.experiences = await Promise.all(view.experiences.map(async (experience) => {
        if (!near.has(experience.id)) return experience;
        const gallery = await media.listMedia(actor, experience.id).catch(() => []);
        const cover = gallery.find((asset) => asset.placement === "GALLERY");
        return cover ? { ...experience, coverUrl: hostProductMediaPath(provider.id, experience.id, cover.id) } : experience;
      }));
    }
    return {
      status: "live",
      ...view,
      requestedMissing,
      hasMore: page.nextCursor !== null,
      today,
      messages: siteBookingMessagesEnabled(),
      readOnly,
      canCancel: provider.memberRole === "OWNER" && !readOnly,
    };
  } catch (error) {
    return error instanceof StoreAccessDeniedError ? { status: "closed" } : { status: "error" };
  }
}

type OwnerReadRepository = Pick<GuestBookingRepository, "getGuestBookingForHost">;
type OwnerCheck<T extends OwnerReadRepository = GuestBookingRepository> = { ok: true; bookings: T; actor: HostActor } | { ok: false; message: string };

/** A usable session, a read repository, and current ownership from the session's provider directory. */
async function ownerWithBookings<T extends OwnerReadRepository>(providerId: string, bookings: T | null): Promise<OwnerCheck<T>> {
  const session = await readHostSession();
  if (!session || !accessTokenUsable(session, Date.now())) return { ok: false, message: HOST_SESSION_ENDED_TEXT };
  if (!bookings) return { ok: false, message: SITE_BOOKING_LOAD_FAILED_TEXT };
  const providers = await loadHostProviders();
  if (providers.status !== "ok") return { ok: false, message: providers.status === "error" ? SITE_BOOKING_LOAD_FAILED_TEXT : HOST_SESSION_ENDED_TEXT };
  const provider = providers.providers.find((entry) => entry.id === providerId);
  if (provider?.memberRole !== "OWNER") return { ok: false, message: SITE_BOOKING_OWNER_ONLY_TEXT };
  return { ok: true, bookings, actor: ownerActor(provider) };
}

/** Mutations require guest sales to be enabled; cancellations and pagination use this OWNER check. */
export function asOwner(providerId: string): Promise<OwnerCheck> {
  return ownerWithBookings(providerId, guestBookingRepository());
}

async function asBookingReader(providerId: string): Promise<OwnerCheck> {
  const session = await readHostSession();
  if (!session || !accessTokenUsable(session, Date.now())) return { ok: false, message: HOST_SESSION_ENDED_TEXT };
  const bookings = guestBookingRepository();
  if (!bookings) return { ok: false, message: SITE_BOOKING_LOAD_FAILED_TEXT };
  const providers = await loadHostProviders();
  if (providers.status !== "ok") return { ok: false, message: providers.status === "error" ? SITE_BOOKING_LOAD_FAILED_TEXT : HOST_SESSION_ENDED_TEXT };
  const provider = providers.providers.find((entry) => entry.id === providerId);
  if (!provider || (provider.memberRole !== "OWNER" && provider.memberRole !== "COHOST")) return { ok: false, message: SITE_BOOKING_OWNER_ONLY_TEXT };
  return { ok: true, bookings, actor: bookingReaderActor(provider) };
}

/** The interpreter BFF can only read the booking under the translate flag, without opening guest sales. */
export function asTranslateOwner(providerId: string): Promise<OwnerCheck<OwnerReadRepository>> {
  return ownerWithBookings(providerId, translateSiteBookingRepository());
}

/** 続きを見る: the bookings after the list's last one, from the cursor the previous page gave (it keeps that page's today). */
export async function loadMoreSiteBookings(providerId: string, cursor: string): Promise<HostActionResult<HostSiteBookingPage>> {
  const owner = await asBookingReader(providerId);
  if (!owner.ok) return owner;
  try {
    const page: HostGuestBookingPage = await owner.bookings.listGuestBookingsForHost(owner.actor, { cursor, limit: LIST_LIMIT });
    return { ok: true, message: "", ...screenPage(page.bookings, page.nextCursor, owner.actor.calendarRoleCeiling === "OWNER") };
  } catch (error) {
    if (error instanceof StoreAccessDeniedError) return { ok: false, message: SITE_BOOKING_OWNER_ONLY_TEXT };
    if (error instanceof StoreValidationError) return { ok: false, message: HOST_INVALID_INPUT_TEXT };
    return { ok: false, message: SITE_BOOKING_LOAD_FAILED_TEXT };
  }
}

export const SITE_CANCEL_FAILED_TEXT = "取り消せませんでした。時間をおいて、もう一度お試しください。";
const SITE_CANCEL_CONFLICT_TEXT = "画面を開き直して、もう一度お試しください。";

export interface SiteCancelInput {
  commandId: string;
  reason: CancellationReason;
  /** The host's own note (never sent to the guest); empty for none. */
  note: string;
}

/** 取消 by the OWNER (#285 slice 7): the store's command, then the refunds to Stripe. A refund Stripe cannot take now stays requested. */
export async function runOwnerCancellation(
  providerId: string,
  run: (cancellations: BookingCancellations, actor: HostActor) => Promise<CancellationResult>,
): Promise<{ ok: true; result: CancellationResult; bookings: GuestBookingRepository; actor: HostActor } | { ok: false; message: string }> {
  const owner = await asOwner(providerId);
  if (!owner.ok) return owner;
  const cancellations = bookingCancellations();
  if (!cancellations) return { ok: false, message: SITE_CANCEL_FAILED_TEXT };
  let result: CancellationResult;
  try {
    result = await run(cancellations, owner.actor);
  } catch (error) {
    if (error instanceof StoreAccessDeniedError) return { ok: false, message: SITE_BOOKING_OWNER_ONLY_TEXT };
    if (error instanceof StoreValidationError) return { ok: false, message: HOST_INVALID_INPUT_TEXT };
    if (error instanceof StoreNotFoundError) return { ok: false, message: SITE_BOOKING_LOAD_FAILED_TEXT };
    if (error instanceof StoreConflictError) return { ok: false, message: SITE_CANCEL_CONFLICT_TEXT };
    // Not one of the store's refusals (which all come before anything is done): the connection may have broken before or after
    // the commit, so whether it was cancelled, and refunded, is not known. Never "取り消せませんでした" with the entry offered again (#865).
    console.error("Experience host cancellation failed", { error: error instanceof Error ? error.name : typeof error });
    return { ok: false, message: SITE_CANCEL_RESULT_UNKNOWN_TEXT };
  }
  // The command has run. sendRefunds keeps every failure of a refund to itself (a refund Stripe cannot take stays requested), but
  // if anything still comes out of it the cancellation is done and only its refunds are unknown: not a failure to cancel.
  try {
    await sendRefunds(result.refunds, { cancellations, submit: stripeRefundSubmitter() });
  } catch (error) {
    console.error("Experience host cancellation refund step failed", { error: error instanceof Error ? error.name : typeof error });
    return { ok: false, message: SITE_CANCEL_RESULT_UNKNOWN_TEXT };
  }
  return { ok: true, result, bookings: owner.bookings, actor: owner.actor };
}

/**
 * 予約 › 取り消して全額を返金する (#285 slice 7): the OWNER cancels one booking made here; the guest gets the whole
 * payment back (the host's decision) and an email. Answers the booking as the store has it now.
 */
export async function cancelSiteBookingAsOwner(providerId: string, bookingId: string, input: SiteCancelInput): Promise<HostActionResult<{ booking: HostBooking }>> {
  const done = await runOwnerCancellation(providerId, (cancellations, actor) => cancellations.cancelAsHost(actor, bookingId, input));
  if (!done.ok) return done;
  let booking: HostBooking;
  try {
    booking = siteBooking(await done.bookings.getGuestBookingForHost(done.actor, bookingId));
  } catch {
    // The command has run (and the refund was sent): only the booking could not be read back. The host is not told it failed.
    return { ok: false, message: SITE_CANCEL_RESULT_UNKNOWN_TEXT };
  }
  // Nothing was cancelled: why, from the booking as it is now (the screen shows it as a caution, with that booking).
  if (done.result.outcome !== "CANCELLED") return { ok: true, message: siteBookingNotCancelledText(booking), booking };
  return {
    ok: true,
    message: booking.amountYen === 0
      ? "無料予約を取り消しました。支払いは発生していないため、返金はありません"
      : `予約を取り消しました。予約者に ${yen(booking.amountYen)} を全額返金します`,
    booking,
  };
}
