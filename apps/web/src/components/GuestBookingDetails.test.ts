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
    expect(html).toContain("You can still ask to cancel below. NIHO support will look at your request and reply by email.");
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

describe("the booking page in the mock's order (#885, guest-airy-v1 8)", () => {
  const open = (booking: GuestBookingView) => renderToStaticMarkup(createElement(GuestBookingDetails, { booking, now: NOW, conversation: { open: true, messages: [] } as never })).replace(/<!-- -->/g, "").replace(/&#x27;/g, "'");
  const at = (html: string, text: string) => html.indexOf(text);

  it("puts where to meet first, then who to reach, the messages, changing and cancelling, and the receipt last", () => {
    for (const booking of [view({ localDate: "2026-12-20" }), view({ localDate: "2026-12-20", guestLanguage: "JA" })]) {
      const html = open(booking);
      const ja = booking.guestLanguage === "JA";
      const order = (ja ? ["集合場所のご案内", "会えないときは", "ホストとのメッセージ", "キャンセル", "お申込みの内容", "この端末について"] : ["Meeting details", "Can't find us?", "Messages with your host", "Cancel", "Receipt and details", "This device"]).map((title) => at(html, title));
      expect(order.every((position) => position > 0), JSON.stringify(order)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    }
  });

  it("says the day, the hours and the group on one line under the title, in the pre-booking way", () => {
    expect(open(view())).toContain("Sun 20 Dec, 10:00 AM – 12:00 PM Japan time · 2 guests");
    expect(open(view({ adultCount: 1, childCount: 0 }))).toContain("· 1 guest<");
    expect(open(view({ guestLanguage: "JA" }))).toContain("10:00–12:00（日本時間） · 2名");
  });

  it("names only the ways that exist to reach someone: the conversation (while it takes messages) and NIHO's email, with the booking's number and nothing else", () => {
    const html = open(view());
    expect(html).toContain("Message Sample Host");
    expect(html).toContain('href="#booking-messages"');
    expect(html).toContain("If Sample Host doesn't answer");
    expect(html).toContain('href="mailto:info@niho.life?subject=NIHO%20Travel&amp;body=Booking%20reference%3A%2000000000-0000-4000-8000-000000000885%0D%0A%0D%0A"');
    expect(html).not.toMatch(/tel:|電話|phone/i);
    // Closed messages: no row that opens a conversation that is not there.
    const closed = renderToStaticMarkup(createElement(GuestBookingDetails, { booking: view(), now: NOW, conversation: { open: false, messages: [] } as never }));
    expect(closed).not.toContain("Opens your conversation");
    // The office's own booking: one team, so the email is "also", not a fallback.
    const office = open(view({ bookingContact: "NIHO_SUPPORT", sellerDisplayName: "Synthetic Seller" } as never));
    expect(office).toContain("You can also write by email");
    expect(office).not.toContain("doesn't answer");
    // An independent sale's window is its seller's: NIHO is not shown as a second one (the message row stays while the conversation is open).
    const independent = open(view({ bookingContact: "INDEPENDENT", sellerDisplayName: "Synthetic Seller" } as never));
    expect(independent).toContain("Can't find us?");
    expect(independent).toContain("Opens your conversation on this page");
    expect(independent).not.toContain("Email NIHO");
    expect(independent).not.toContain("mailto:");
    const independentJa = open(view({ bookingContact: "INDEPENDENT", sellerDisplayName: "Synthetic Seller", guestLanguage: "JA" } as never));
    expect(independentJa).toContain("会えないときは");
    expect(independentJa).not.toContain("NIHOにメール");
    // With the conversation closed it has no row at all, so no empty section either.
    expect(render(view({ bookingContact: "INDEPENDENT", sellerDisplayName: "Synthetic Seller" } as never))).not.toContain("Can't find us?");
    // Not offered once the experience is over, or when the booking is not confirmed.
    expect(open(view({ experienceEnded: true }))).not.toContain("Can't find us?");
    expect(open(view({ status: "CANCELLED", freeCancellationOpen: false }))).not.toContain("Can't find us?");
  });

  it("puts the terms in words once, with the cancel button, not above the receipt", () => {
    const html = open(view());
    expect(html.match(/Free cancellation until/g)).toHaveLength(1);
    expect(at(html, "Free cancellation until")).toBeGreaterThan(at(html, "Messages with your host"));
    expect(at(html, "Free cancellation until")).toBeLessThan(at(html, "Receipt and details"));
  });
});

describe("cancelling: the refund's time and a way on after the host cancels (#885)", () => {
  const cancelled = (patch: Partial<GuestBookingView> = {}) => view({ status: "CANCELLED", freeCancellationOpen: false, cancelledAtUtc: "2026-12-05T00:00:00.000Z", cancelledBy: "HOST", cancellationReason: "WEATHER", ...patch });

  it("says when a refund shows on the statement while it is on its way, and once it is done", () => {
    const processing = render(cancelled({ cancelledBy: "GUEST", refunds: [{ status: "PROCESSING", amount: 10_000, currency: "JPY", refundedAtUtc: null }] }));
    expect(processing).toContain("A refund of ¥10,000 is on its way to the card you paid with. We'll email you when it's done. Banks usually take 5–10 business days to show a refund on your statement.");
    const ja = render(cancelled({ cancelledBy: "GUEST", guestLanguage: "JA", refunds: [{ status: "PROCESSING", amount: 10_000, currency: "JPY", refundedAtUtc: null }] }));
    expect(ja).toContain("手続き中です。完了したらメールでお知らせします。カード会社によっては、明細に反映されるまで5〜10営業日かかることがあります。");
  });

  it("after the host cancelled, leads to the experience's other dates, in both languages, and not when the guest cancelled or the page is gone", () => {
    expect(render(cancelled())).toContain("See other dates");
    expect(render(cancelled())).toContain('href="/experiences/synthetic-tea"');
    expect(render(cancelled({ guestLanguage: "JA" }))).toContain("ほかの日を見る");
    expect(render(cancelled({ guestLanguage: "JA" }))).toContain('href="/ja/experiences/synthetic-tea"');
    expect(render(cancelled({ cancelledBy: "GUEST" }))).not.toContain("See other dates");
    expect(render(cancelled({ experienceListed: false }))).not.toContain("See other dates");
  });

  it("offers other dates only while the experience is listed and takes bookings; otherwise the list of experiences, in both languages", () => {
    for (const patch of [{ experienceListed: false }, { experienceAcceptsBookings: false }, { experienceListed: false, experienceAcceptsBookings: false }] as Partial<GuestBookingView>[]) {
      const html = render(cancelled(patch));
      expect(html).not.toContain("See other dates");
      // (The receipt's own "See the experience" link stays; what is checked is the cancelled notice's way on.)
      expect(html.slice(0, html.indexOf('id="booking-messages"'))).not.toContain('href="/experiences/synthetic-tea"');
      expect(html).toContain("Browse other experiences");
      expect(html).toContain('href="/experiences"');
      const ja = render(cancelled({ ...patch, guestLanguage: "JA" }));
      expect(ja).not.toContain("ほかの日を見る");
      expect(ja).toContain("ほかの体験を見る");
      expect(ja).toContain('href="/ja/experiences"');
    }
    const open = render(cancelled({ experienceListed: true, experienceAcceptsBookings: true }));
    expect(open).toContain("See other dates");
    expect(open).not.toContain("Browse other experiences");
  });
});

describe("a confirmed booking always shows the terms it was made on, and points only at what is there (#885)", () => {
  const renderWith = (booking: GuestBookingView, independentRequestsToHost = false) => renderToStaticMarkup(createElement(GuestBookingDetails, { booking, now: NOW, independentRequestsToHost })).replace(/<!-- -->/g, "").replace(/&#x27;/g, "'");
  // The deadline (2026-12-19 10:00 Japan) is ahead of NOW, but the database says the window is closed: the case of every state after it.
  const closed = (patch: Partial<GuestBookingView> = {}) => view({ freeCancellationOpen: false, ...patch });
  const request = (status: "OPEN" | "DECLINED") => ({ status, requestedAtUtc: "2026-12-12T00:00:00.000Z", declineMessage: null, ...(status === "DECLINED" ? { declinedAtUtc: "2026-12-13T00:00:00.000Z" } : {}) }) as never;

  it("while the guest's request to cancel is open, after it was declined, once the experience has ended and when the host answers (independent sale)", () => {
    const states: [string, GuestBookingView, boolean][] = [
      ["an open request", closed({ cancellationRequest: request("OPEN") }), false],
      ["a declined request", closed({ cancellationRequest: request("DECLINED") }), false],
      ["an ended experience", closed({ experienceEnded: true }), false],
      ["an independent sale after its deadline", closed({ bookingContact: "INDEPENDENT" } as never), true],
    ];
    for (const [name, booking, independent] of states) {
      const html = renderWith(booking, independent);
      expect(html, name).toContain("Free cancellation ended 1 day before the start.");
      // No button is below, so nothing says "below" or "your booking page" for asking: no promise of what is not there (#898).
      const section = html.slice(html.indexOf('id="booking-changes"'), html.indexOf("booking-receipt"));
      expect(section, name).not.toMatch(/ask to cancel below|from your booking page|button/i);
      const ja = renderWith({ ...booking, guestLanguage: "JA" } as GuestBookingView, independent);
      expect(ja, name).toContain("無料キャンセルの受付は、開始の1日前に終了しました。");
      const jaSection = ja.slice(ja.indexOf('id="booking-changes"'), ja.indexOf("booking-receipt"));
      expect(jaSection, name).not.toMatch(/下の「キャンセルを依頼する」|下のボタン|予約ページから/);
    }
  });

  it("a partial-refund rule keeps its rate in those states too, without a closing line that points nowhere", () => {
    const html = renderWith(custom(5_000, { freeCancellationOpen: false, cancellationRequest: request("OPEN") }));
    expect(html).toContain("50% cancellation refund ended 2 days before the start.");
    expect(html).not.toMatch(/After that, you can ask to cancel|ask to cancel below/);
    const ja = renderWith(custom(5_000, { freeCancellationOpen: false, cancellationRequest: request("OPEN"), guestLanguage: "JA" }));
    expect(ja).toContain("50%返金のキャンセルの受付は、開始の2日前に終了しました。");
    expect(ja).not.toMatch(/それ以降は、下のボタン|下の「キャンセルを依頼する」/);
  });

  it("still points at its button where there is one (the deadline passed and the guest may ask)", () => {
    const html = renderWith(closed({ freeCancellationUntilUtc: "2026-12-05T01:00:00.000Z" }));
    expect(html).toContain("You can still ask to cancel below.");
    expect(html).toContain("Ask to cancel");
  });

  it("not on a cancelled booking or one whose place is being checked (it has no terms yet or any more)", () => {
    expect(renderWith(view({ status: "CANCELLED", freeCancellationOpen: false, cancelledAtUtc: "2026-12-05T00:00:00.000Z", cancelledBy: "GUEST" }))).not.toContain("Free cancellation");
    expect(renderWith(view({ status: "PAYMENT_REVIEW", freeCancellationOpen: false }))).not.toContain("Free cancellation");
  });
});
