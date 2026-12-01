import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GuestBookingView } from "@niho-experience/experience-store";
import { GuestBookingDetails } from "./GuestBookingDetails";

vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/link", () => ({ default: ({ href, children, className, ...rest }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className, ...rest }, children as string) }));

/** The guest's booking page for synthetic bookings: 2 adults, ¥20,000, starting 2026-12-20 10:00 in Japan. */
const NOW = new Date("2026-12-10T00:00:00.000Z");
const START = "2026-12-20T01:00:00.000Z";
const view = (patch: Partial<GuestBookingView> = {}): GuestBookingView => ({
  publicBookingId: "00000000-0000-4000-8000-000000000885", status: "CONFIRMED", experienceTitle: "Synthetic tea ceremony", experienceSlug: "synthetic-tea",
  localDate: "2026-12-20", localStartTime: "10:00", timeZone: "Asia/Tokyo", startUtc: START, endUtc: "2026-12-20T03:00:00.000Z", adultCount: 2, childCount: 0,
  totalAmount: 20_000, currency: "JPY", cancellationPolicy: "FREE_UNTIL_24H", cancellationRefundBasisPoints: 10_000, freeCancellationUntilUtc: "2026-12-19T01:00:00.000Z",
  hostDisplayName: "Sample Host", guestName: "Sample Guest", guestLanguage: "EN", bookedAtUtc: "2026-12-01T00:00:00.000Z", cancelledAtUtc: null, cancelledBy: null,
  cancellationReason: null, freeCancellationOpen: true, experienceEnded: false, refunds: [], cancellationRequest: null, meetingGuide: null, ...patch,
}) as GuestBookingView;
const render = (booking: GuestBookingView) => renderToStaticMarkup(createElement(GuestBookingDetails, { booking, now: NOW })).replace(/<!-- -->/g, "").replace(/&#x27;/g, "'");
/** The owner's own terms (期限と返金割合): the policy code reads NONE, and the window and rate are the terms. */
const custom = (basisPoints: number, patch: Partial<GuestBookingView> = {}) => view({ cancellationPolicy: "NONE", cancellationRefundBasisPoints: basisPoints, freeCancellationUntilUtc: "2026-12-18T01:00:00.000Z", ...patch });

describe("cancelling on the booking page says what the terms give, once (#885)", () => {
  it("a 50% rule says 50% = ¥10,000 and offers the cancellation that returns it, never 'non-refundable' or 'in full'", () => {
    const html = render(custom(5_000));
    expect(html).toContain("You can cancel for a 50% refund until");
    expect(html).toContain("We'll refund ¥10,000 (50%) to the card you paid with. The other ¥10,000 isn't refunded.");
    expect(html).toContain("Cancel and get a 50% refund");
    expect(html).not.toContain("non-refundable");
    expect(html).not.toContain("in full");
    expect(html).not.toContain("for free");
    expect(html).not.toContain("Ask to cancel");
  });

  it("says the same in Japanese from the same facts", () => {
    const html = render(custom(5_000, { guestLanguage: "JA" }));
    expect(html).toContain("までのキャンセルは50%を返金します");
    expect(html).toContain("お支払いのカードへ10,000円（50%）を返金します。残りの10,000円は返金されません。");
    expect(html).toContain("キャンセルして50%の返金を受ける");
    expect(html).not.toContain("返金できません");
    expect(html).not.toContain("全額返金");
  });

  it("a rule with no refund before its deadline cancels without one, and says so", () => {
    const html = render(custom(0));
    expect(html).toContain("You may cancel without a refund until");
    expect(html).toContain("This cancellation isn't refunded.");
    expect(html).toContain("Cancel without a refund");
    expect(html).not.toContain("non-refundable");
    expect(render(custom(0, { guestLanguage: "JA" }))).toContain("返金なしでキャンセルする");
  });

  it("a full-refund rule is as before: free until the deadline, refunded in full", () => {
    const html = render(view());
    expect(html).toContain("Free cancellation until");
    expect(html).toContain("We'll refund ¥20,000 in full to the card you paid with.");
    expect(html).toContain("Cancel and get a full refund");
    const ja = render(view({ guestLanguage: "JA" }));
    expect(ja).toContain("まで無料でキャンセルできます");
    expect(ja).toContain("お支払いのカードへ20,000円を全額返金します。");
  });

  it("after the deadline of the owner's terms it is not called non-refundable: the deadline has passed, and the guest may ask", () => {
    const html = render(custom(5_000, { freeCancellationOpen: false, freeCancellationUntilUtc: "2026-12-05T01:00:00.000Z" }));
    expect(html).toContain("50% cancellation refund ended");
    expect(html).toContain("The cancellation deadline has passed.");
    expect(html).toContain("Ask to cancel");
    expect(html).not.toContain("non-refundable");
    expect(html).not.toContain("Reply to this email");
  });

  it("a booking with no free window at all is non-refundable, and the guest may still ask", () => {
    const html = render(view({ cancellationPolicy: "NONE", cancellationRefundBasisPoints: 0, freeCancellationUntilUtc: null, freeCancellationOpen: false }));
    expect(html).toContain("This booking is non-refundable.");
    expect(html).toContain("Ask to cancel");
  });
});

describe("the booking page before the day (#885)", () => {
  const GUIDE = { collectionOverview: "Meet at the station", address: "1-1 Synthetic Street", accessInstructions: "", entranceInstructions: "", mapUrl: null, photoAssetId: null, itemsToBring: [], weatherPlan: "", isDayOf: false, photoUrl: null };

  it("says one thing of the meeting details: they are here once confirmed and emailed 24 hours before; and when none are on file, the host sends them by the day before", () => {
    const withGuide = render(view({ meetingGuide: GUIDE as never }));
    expect(withGuide).toContain("Meet at the station");
    expect(withGuide).toContain("We also email these 24 hours before the start (right away for a booking made closer than that).");
    expect(withGuide).not.toContain("by the day before");
    const without = render(view());
    expect(without).toContain("Your host will send the meeting details by the day before. If they haven't arrived, ask Sample Host in the messages below.");
    const ja = render(view({ guestLanguage: "JA" }));
    expect(ja).toContain("集合場所のご案内は、ホストから前日までに届きます。届かないときは、下のメッセージからSample Hostにお問い合わせください。");
    expect(render(view({ guestLanguage: "JA", meetingGuide: GUIDE as never }))).toContain("開始の24時間前に、メールでもお送りします（直前のご予約は、すぐお送りします）。");
    // Nothing is promised of a booking that is over or no longer confirmed.
    expect(render(view({ experienceEnded: true }))).not.toContain("by the day before");
    expect(render(view({ status: "CANCELLED", freeCancellationOpen: false }))).not.toContain("by the day before");
  });

  it("names one contact, the booking's, in the meeting details and in the messages", () => {
    const office = render(view({ bookingContact: "NIHO_SUPPORT", sellerDisplayName: "Synthetic Seller" } as never));
    expect(office).toContain("NIHO support will send the meeting details by the day before. If they haven't arrived, ask NIHO support in the messages below.");
    expect(office).toContain("Messages with NIHO support");
  });

  it("offers the day's quick replies on the day whether or not a meeting guide is on file, and not on another day", () => {
    // The box where they are offered opens while the booking takes messages.
    const open = (booking: GuestBookingView) => renderToStaticMarkup(createElement(GuestBookingDetails, { booking, now: NOW, conversation: { open: true, messages: [] } as never })).replace(/<!-- -->/g, "").replace(/&#x27;/g, "'");
    const html = open(view({ localDate: "2026-12-10" }));
    expect(html).toContain("I'm running late");
    expect(html).toContain("I can't find the meeting point");
    expect(open(view({ localDate: "2026-12-11" }))).not.toContain("running late");
    expect(open(view({ localDate: "2026-12-10", guestLanguage: "JA" }))).toContain("遅れそうです");
    // A booking that is not confirmed never offers them.
    expect(open(view({ localDate: "2026-12-10", status: "CANCELLED", freeCancellationOpen: false }))).not.toContain("running late");
  });

  it("does not link to an experience that is no longer listed, and says where the booking is", () => {
    const listed = render(view());
    expect(listed).toContain("See the experience");
    const ended = render(view({ experienceListed: false }));
    expect(ended).not.toContain("See the experience");
    expect(ended).not.toContain("/experiences/synthetic-tea");
    expect(ended).toContain("This experience isn't taking new bookings. You can see everything about your booking on this page.");
    expect(render(view({ experienceListed: false, guestLanguage: "JA" }))).toContain("この体験は、新しいご予約を受け付けていません。ご予約の内容は、このページでご確認いただけます。");
  });
});

describe("a payment whose place is being checked (#885)", () => {
  const review = (patch: Partial<GuestBookingView> = {}) => view({ status: "PAYMENT_REVIEW", freeCancellationOpen: false, ...patch });

  it("says the money is received, the place is being checked, nothing is to be paid again, and the full refund if no place can be given", () => {
    const en = render(review());
    expect(en).toContain("Your payment is received. We're checking whether there is still a place for you, and NIHO support will email you. If we can't give you a place, we'll refund the full amount. You don't need to pay again.");
    expect(en).toContain("Your place isn't confirmed yet");
    expect(en).not.toContain("Cancel and get");
    expect(en).not.toContain("Ask to cancel");
    // The terms are not offered while no cancelling is possible.
    expect(en).not.toContain("You can cancel for a 50% refund");
    const ja = render(review({ guestLanguage: "JA" }));
    expect(ja).toContain("お支払いは受け取っています。席が確保できているかを確認しています。NIHO事務局からメールでご連絡します。席が取れなかった場合は、全額をお返しします。もう一度お支払いいただく必要はありません。");
    expect(ja).toContain("ご予約はまだ確定していません");
  });
});

describe("a payment under review for an independent sale (#885)", () => {
  it("promises no refund NIHO cannot make: only that nobody should pay again and the result comes by email", () => {
    const independent = render(view({ status: "PAYMENT_REVIEW", freeCancellationOpen: false, bookingContact: "INDEPENDENT", sellerDisplayName: "Synthetic Owner Seller" } as never));
    expect(independent).toContain("Your payment is received. We're checking whether there is still a place for you. Please don't pay again. We'll email you the result.");
    expect(independent).not.toMatch(/refund/i);
    expect(independent).toContain("We'll email you the result.");
    const ja = render(view({ status: "PAYMENT_REVIEW", freeCancellationOpen: false, guestLanguage: "JA", bookingContact: "INDEPENDENT", sellerDisplayName: "合成の販売者" } as never));
    expect(ja).toContain("お支払いは受け取っています。お席をご用意できるか確認しています。もう一度お支払いにならないでください。結果はメールでお知らせします。");
    expect(ja).not.toContain("返金");
    // A booking NIHO sells keeps its words, with the full refund.
    expect(render(view({ status: "PAYMENT_REVIEW", freeCancellationOpen: false, bookingContact: "NIHO_SUPPORT", sellerDisplayName: "Synthetic Seller" } as never))).toContain("we'll refund the full amount");
  });
});
