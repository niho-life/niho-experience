import type { ExperienceCheckoutResponse } from "@niho-experience/api-client";
import { createDirectCheckout, createPlatformCheckout, expireDirectCheckout, expirePlatformCheckout, ExperiencePaymentsHoldTooShortError, retrieveConnectedAccount, retrieveDirectCheckout, retrievePlatformAccount, retrievePlatformCheckout, type DirectCheckoutResult, type RetrievedDirectCheckout } from "@niho-experience/experience-payments";
import { GuestCheckoutError, StoreNotFoundError, type GuestBookingStart } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { checkoutIpDigest } from "@/lib/experience/checkout-ip-limit";
import { checkoutError, readGuestCheckout, storeCheckoutError, stripeReturnPath } from "@/lib/experience/guest-booking-http";
import { fromThisSite, publicEmpty, publicJson } from "@/lib/experience/public-http";
import { bookingRouteAllowedForSlug } from "@/lib/experience/site-publications";
import { guestBookingRepository } from "@/lib/experience/store-server";
import { platformAccountAcceptsCheckout } from "@/lib/experience/platform-checkout-readiness";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Where Stripe returns a guest who paid, and where a request-to-book guest receives the request receipt.
 * The approval path is local and allowlisted: public request submission never receives a Stripe URL.
 */
const RETURN_PATH = "/booking/return?type=instant";
const FREE_RETURN_PATH = "/booking/return?type=instant&payment=free";
const APPROVAL_RETURN_PATH = "/booking/return?type=managed-request";

/** The class name only: Stripe's and the database's messages may repeat what was sent (an address, a session). */
function logFailure(stage: "store" | "stripe", error: unknown): void {
  console.error("Experience guest checkout failed", { stage, error: error instanceof Error ? error.name : typeof error });
}

/**
 * 予約の開始 of an experience sold on this site (#285, docs/guest-booking.md), at NIHO's path with NIHO's
 * request, answers and statuses (docs/api-contract.md §6-§7): the store holds the seats and records the
 * guest, Stripe Checkout is created on the provider's account with NIHO's fee from the booking's snapshot,
 * and the page goes to `checkoutUrl` (201). Only this site's pages post here. The same clientRequestKey with
 * the same content returns the same booking and, through Stripe's idempotency key per booking, the same
 * Session. A failure after the hold leaves it in place (503, retryable): the retry reuses it, and an
 * abandoned hold expires by itself. Nothing the guest sent is logged.
 */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  if (!config.guestBookingEnabled) return publicEmpty(404);
  const { slug } = await params;
  if (slug.length < 1 || slug.length > 160) return publicEmpty(404);
  if (!fromThisSite(request)) return publicEmpty(403);
  try {
    if (!await bookingRouteAllowedForSlug(slug)) return publicEmpty(404);
  } catch (error) {
    logFailure("store", error);
    return checkoutError("CHECKOUT_UNAVAILABLE");
  }
  // The incident switch (#15) stops new bookings here as it hides the booking entrance.
  if (!config.bookingsEnabled) return checkoutError("UNAVAILABLE");
  const bookings = guestBookingRepository();
  const stripeKey = process.env.EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY;
  if (!bookings) return checkoutError("CHECKOUT_UNAVAILABLE");
  const parsed = await readGuestCheckout(request, { embedEnabled: config.embedEnabled });
  if (!parsed.ok) return parsed.response;
  const guestLanguage = request.headers.get("accept-language")?.split(",", 1)[0]?.trim().toLowerCase().split("-", 1)[0] === "ja" ? "JA" : "EN";
  const returnPath = `${guestLanguage === "JA" ? "/ja" : ""}${RETURN_PATH}`;
  const freeReturnPath = `${guestLanguage === "JA" ? "/ja" : ""}${FREE_RETURN_PATH}`;
  const approvalReturnPath = `${guestLanguage === "JA" ? "/ja" : ""}${APPROVAL_RETURN_PATH}`;
  // Trust only Cloudflare's overwritten source-IP header after the Cloud Run origin is restricted to its
  // authenticated edge path. Do not fall back to attacker-controlled X-Forwarded-For or a browser ID.
  const clientIpDigest = checkoutIpDigest(request, process.env.EXPERIENCE_CHECKOUT_IP_HMAC_KEY ?? "");
  if (!clientIpDigest) return checkoutError("CHECKOUT_UNAVAILABLE");

  let started: GuestBookingStart;
  try {
    started = await bookings.startGuestBooking({
      ...parsed.fields,
      slug,
      checkoutIpDigest: clientIpDigest,
      guestLanguage,
      currentConsentVersion: config.guestBookingConsentVersion,
      ...(config.legacyDirectProductHash ? { legacyDirectProductHash: config.legacyDirectProductHash } : {}),
      managedSalesEnabled: process.env.EXPERIENCE_MANAGED_SALES_ENABLED === "true"
        && Boolean(process.env.EXPERIENCE_STRIPE_PLATFORM_WEBHOOK_SECRET?.trim() && stripeKey?.trim()),
      // 代理受領 (#725): its own flag, independent of the 20% sale's. The same platform webhook and key carry it.
      agentSalesEnabled: config.hostAgentSalesEnabled
        && Boolean(process.env.EXPERIENCE_STRIPE_PLATFORM_WEBHOOK_SECRET?.trim() && stripeKey?.trim()),
      // NIHOサポート 15% (#507): its own gate. While it is on, the plans it replaces take no new booking (the store decides).
      nihoSupportSalesEnabled: config.nihoSupportSalesEnabled
        && Boolean(process.env.EXPERIENCE_STRIPE_PLATFORM_WEBHOOK_SECRET?.trim() && stripeKey?.trim()),
    });
  } catch (error) {
    if (error instanceof GuestCheckoutError) {
      if (error.code === "RATE_LIMITED") {
        console.info("Experience guest checkout rate limited", { reason: error.rateLimitReason ?? "booking-email-60m" });
      }
      return storeCheckoutError(error);
    }
    if (error instanceof StoreNotFoundError) return publicEmpty(404);
    logFailure("store", error);
    return checkoutError("CHECKOUT_UNAVAILABLE");
  }

  const siteOrigin = new URL(config.siteUrl).origin;
  // A repeated request of a booking already paid: NIHO answers with its booking page (PublicExperienceCheckoutResponse);
  // here that is the page Stripe returned the guest to. It names no booking and says only what to expect next.
  if (started.status === "CONFIRMED" || started.status === "PAYMENT_REVIEW") {
    return publicJson(201, { checkoutUrl: `${siteOrigin}${started.booking.pricingSnapshot.totalAmount === 0 ? freeReturnPath : returnPath}` } satisfies ExperienceCheckoutResponse);
  }
  // Expired or cancelled: these seats are gone. The page reads availability again and starts a new request.
  if (started.status !== "HOLD" || Date.parse(started.holdExpiresAt) <= Date.now()) return checkoutError("UNAVAILABLE");
  if (started.booking.sellerSnapshot.acceptanceMode === "APPROVAL") {
    return publicJson(201, { checkoutUrl: `${siteOrigin}${approvalReturnPath}` } satisfies ExperienceCheckoutResponse);
  }
  if (!stripeKey) return checkoutError("CHECKOUT_UNAVAILABLE");

  // A publication is durable, but a connected account can lose charge or payout capability at any time.
  // Check the exact recipient saved in this booking before opening a new (or returning an existing) Session.
  try {
    if (started.booking.sellerSnapshot.chargeMode === "PLATFORM") {
      const account = await retrievePlatformAccount({ expectedAccountId: started.booking.sellerSnapshot.stripeConnectAccountRef, platformStripeKey: stripeKey });
      if (!platformAccountAcceptsCheckout({
        account, seller: started.booking.sellerSnapshot, nihoSupportSalesEnabled: config.nihoSupportSalesEnabled,
        nihoSupportPlatformAccountId: config.nihoSupportPlatformAccountId, platformStripeKey: stripeKey,
      })) return checkoutError("UNAVAILABLE");
    } else {
      const account = await retrieveConnectedAccount({ accountId: started.booking.sellerSnapshot.stripeConnectAccountRef, platformStripeKey: stripeKey });
      if (account.kind === "unreachable") return checkoutError("CHECKOUT_UNAVAILABLE");
      if (account.kind !== "ready") return checkoutError("UNAVAILABLE");
    }
  } catch (error) {
    logFailure("stripe", error);
    return checkoutError("CHECKOUT_UNAVAILABLE");
  }

  // The same request again (back from Stripe, a second click): the Session made for this hold, even once the
  // hold is too short for a new one. Paid but not confirmed yet (the webhook is on its way): the return page.
  if (started.checkoutSessionRef !== null) {
    let previous: RetrievedDirectCheckout;
    try {
      previous = await (started.booking.sellerSnapshot.chargeMode === "PLATFORM" ? retrievePlatformCheckout : retrieveDirectCheckout)({ booking: started.booking, checkoutSessionId: started.checkoutSessionRef, platformStripeKey: stripeKey });
    } catch (error) {
      logFailure("stripe", error);
      return checkoutError("CHECKOUT_UNAVAILABLE");
    }
    if (previous.status === "open") return publicJson(201, { checkoutUrl: previous.checkoutUrl } satisfies ExperienceCheckoutResponse);
    if (previous.status === "complete") return publicJson(201, { checkoutUrl: `${siteOrigin}${returnPath}` } satisfies ExperienceCheckoutResponse);
    return checkoutError("UNAVAILABLE");
  }

  let session: DirectCheckoutResult;
  try {
    const createCheckout = started.booking.sellerSnapshot.chargeMode === "PLATFORM" ? createPlatformCheckout : createDirectCheckout;
    session = await createCheckout({
      booking: started.booking,
      returnOrigin: siteOrigin,
      returnPath: stripeReturnPath(returnPath, started.embedOrigin),
      // Back to the booking form, not the detail page (#884): the guest pays nothing, the seats stay held, and the form
      // reads this tab's saved booking and offers 支払いに戻る (the same request again, which returns the same Session).
      cancelPath: `${guestLanguage === "JA" ? "/ja" : ""}/experiences/${encodeURIComponent(slug)}/book?checkout=cancelled`,
      locale: guestLanguage === "JA" ? "ja" : "auto",
      ...(started.guestEmail === null ? {} : { customerEmail: started.guestEmail }),
      platformStripeKey: stripeKey,
    });
  } catch (error) {
    // A hold too close to its end for Stripe's 30-minute Session is as good as expired.
    if (error instanceof ExperiencePaymentsHoldTooShortError) return checkoutError("UNAVAILABLE");
    logFailure("stripe", error);
    return checkoutError("CHECKOUT_UNAVAILABLE");
  }
  try {
    if (config.nihoSupportSalesEnabled) await bookings.attachCheckoutSession(started.publicBookingId, session.checkoutSessionId, true);
    else await bookings.attachCheckoutSession(started.publicBookingId, session.checkoutSessionId);
  } catch (error) {
    try {
      const expire = started.booking.sellerSnapshot.chargeMode === "PLATFORM" ? expirePlatformCheckout : expireDirectCheckout;
      await expire({ booking: started.booking, checkoutSessionId: session.checkoutSessionId, platformStripeKey: stripeKey });
    } catch { /* The Session URL is never returned; Stripe/webhook reconciliation remains authoritative. */ }
    logFailure("store", error);
    return checkoutError("CHECKOUT_UNAVAILABLE");
  }
  return publicJson(201, { checkoutUrl: session.checkoutUrl } satisfies ExperienceCheckoutResponse);
}
