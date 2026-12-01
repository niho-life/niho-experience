import { describe, expect, it } from "vitest";
import { APPROVAL_PAYMENT_WINDOW_SECONDS, approvalPaymentWindowHours } from "@niho-experience/experience-domain";
import type { BookingConfirmationEmail, BookingLinkEmail, BookingMeetingGuideEmail } from "@niho-experience/experience-store";
import { bookingConfirmationEmail, bookingLinkEmail, bookingMeetingGuideEmail, bookingMessageEmail, bookingNoticeEmail, managedGuestBookingEmail, managedOperationsBookingEmail, questionReplyEmail, type RenderedMail } from "./templates";

/** The guest emails (#285 slice 5) with synthetic data only. */
const SITE = "https://experience.example";
const TOKEN = "sampleTokenAbcdefghijklmnopqrstuvwxyz0123456";

const reply = {
  siteUrl: SITE,
  guestName: "Sample Guest", guestLanguage: "EN" as const,
  hostName: "Sample Host",
  experienceTitle: "Synthetic tea ceremony",
  reply: "Yes, we have a vegetarian option.\nSee you soon!",
  replyToken: TOKEN,
  linkTtlDays: 14,
};

const confirmation: BookingConfirmationEmail = {
  publicBookingId: "0f8fad5b-d9cb-469f-a165-70867728950e",
  guestEmail: "guest@example.com",
  guestName: "Sample Guest", guestLanguage: "EN" as const,
  experienceTitle: "Synthetic tea ceremony",
  experienceSlug: "sample-tea",
  japaneseOnly: false,
  localDate: "2026-11-14",
  localStartTime: "10:00",
  timeZone: "Asia/Tokyo",
  startUtc: "2026-11-14T01:00:00.000Z",
  adultCount: 2,
  childCount: 1,
  totalAmount: 10_000,
  currency: "JPY",
  cancellationPolicy: "FREE_UNTIL_24H",
  cancellationWindowMinutesBeforeStart: 1_440,
  cancellationRefundBasisPoints: 10_000,
  hostDisplayName: "Sample Host",
};
const NOW = new Date("2026-11-01T00:00:00.000Z");

/** Every link in both parts. */
function links(mail: RenderedMail): string[] {
  return [...mail.text.matchAll(/https?:\/\/\S+/g), ...mail.html.matchAll(/href="([^"]*)"/g)].map((match) => match[1] ?? match[0]);
}

/** The lines of the text part that carry `value`. */
const linesWith = (mail: RenderedMail, value: string) => mail.text.split("\n").filter((line) => line.includes(value));

describe("questionReplyEmail", () => {
  it("names the host and the experience, quotes the reply and links to the reply page with the token in the fragment only", () => {
    const mail = questionReplyEmail(reply);
    expect(mail.subject).toBe("Sample Host replied to your question about Synthetic tea ceremony");
    expect(mail.text).toContain("Yes, we have a vegetarian option.\nSee you soon!");
    expect(mail.html).toContain("Yes, we have a vegetarian option.<br>See you soon!");
    expect(mail.text).toContain("use the button below. You can answer once with it, within 14 days.");
    expect(mail.text).not.toMatch(/NIHO support|reaches/);
    for (const part of [mail.subject, mail.text, mail.html]) {
      const at = [...part.matchAll(new RegExp(TOKEN, "g"))].map((match) => part.slice(0, match.index));
      expect(at.every((before) => before.endsWith(`${SITE}/questions/reply#t=`))).toBe(true);
    }
    expect(linesWith(mail, TOKEN)).toEqual([`${SITE}/questions/reply#t=${TOKEN}`]);
    expect(mail.html).toContain(`href="${SITE}/questions/reply#t=${TOKEN}"`);
    expect(links(mail).every((href) => href.startsWith(`${SITE}/`))).toBe(true);
  });

  it("puts the guest's name in the greeting only, and nothing remote or tracked in the HTML", () => {
    const mail = questionReplyEmail(reply);
    expect(linesWith(mail, "Sample Guest")).toEqual(["Hi Sample Guest,"]);
    expect(mail.subject).not.toContain("Sample Guest");
    expect(mail.html.match(/Sample Guest/g)).toHaveLength(1);
    expect(`${mail.text}${mail.html}`).not.toMatch(/@/);
    expect(mail.html).not.toMatch(/<img|<script|<link|<style|src=|url\(|@import/i);
    expect(mail.html).toMatch(/^<!doctype html>\n<html lang="en">/);
  });

  it("escapes what anyone wrote and keeps the subject on one line", () => {
    const mail = questionReplyEmail({
      ...reply,
      hostName: "Sample\r\nBcc: other@example.com",
      experienceTitle: "Tea <b>ceremony</b>",
      reply: "<script>alert(1)</script> & \"quotes\"",
      guestName: "Guest <img src=x>",
    });
    expect(mail.subject).toBe("Sample Bcc: other@example.com replied to your question about Tea <b>ceremony</b>");
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.html).not.toMatch(/<script|<img|<b>/);
    expect(mail.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot;");
    expect(mail.html).toContain("<title>Sample Bcc: other@example.com replied to your question about Tea &lt;b&gt;ceremony&lt;/b&gt;</title>");
  });

  it("keeps a token that is not URL-safe inside the fragment", () => {
    const mail = questionReplyEmail({ ...reply, replyToken: "a/b?c#d" });
    expect(linesWith(mail, "/questions/reply")).toEqual([`${SITE}/questions/reply#t=a%2Fb%3Fc%23d`]);
  });
});
describe("bookingConfirmationEmail", () => {
  it("says what was booked, for when, for whom and for how much, with the policy, the host and a link to the experience", () => {
    const mail = bookingConfirmationEmail(confirmation, { siteUrl: SITE, now: NOW });
    expect(mail.subject).toBe("Your booking is confirmed: Synthetic tea ceremony, Sat 14 Nov 2026 10:00 AM");
    expect(mail.text).toContain([
      "Experience: Synthetic tea ceremony",
      "Date: Saturday 14 November 2026",
      "Time: 10:00 AM Japan time",
      "Guests: 2 adults, 1 child",
      "Total paid: ¥10,000",
      "Host: Sample Host",
      `Booking reference: ${confirmation.publicBookingId}`,
    ].join("\n"));
    expect(mail.text).toContain("Free cancellation until Fri 13 Nov, 10:00 AM Japan time (1 day before the start). After that, the booking is non-refundable.");
    expect(mail.text).toContain("Sample Host will share the meeting details with you before the day.");
    expect(mail.text).toContain("Reply to this email and NIHO support will help.");
    expect(linesWith(mail, "https://")).toEqual([`${SITE}/experiences/sample-tea`]);
    expect(mail.html).toContain(`<a href="${SITE}/experiences/sample-tea"`);
    expect(links(mail).every((href) => href.startsWith(`${SITE}/`))).toBe(true);
    expect(mail.html).toContain('<th scope="row" style="padding:2px 16px 2px 0;text-align:left;vertical-align:top;font-weight:600">Total paid</th><td style="padding:2px 0">¥10,000</td>');
  });

  it("shows the booked seller and the actual provider separately for managed bookings", () => {
    const mail = bookingConfirmationEmail({
      ...confirmation,
      hostDisplayName: "Synthetic NIHO Seller",
      managedSeller: { displayName: "Synthetic NIHO Seller", providerDisplayName: "Sample Host" },
    }, { siteUrl: SITE, now: NOW });
    expect(mail.text).toContain("Seller: Synthetic NIHO Seller\nHost: Sample Host");
    expect(mail.text).toContain("NIHO support will share the meeting details");
  });

  it("uses the immutable support seller/provider and office contact without directing replies to the host", () => {
    const mail = bookingConfirmationEmail({
      ...confirmation,
      hostDisplayName: "Synthetic NIHO Seller",
      bookingIdentity: { sellerDisplayName: "Synthetic NIHO Seller", providerDisplayName: "Synthetic Actual Host", bookingContact: "NIHO_SUPPORT" },
    }, { siteUrl: SITE, now: NOW, bookingPageGrant: TOKEN });
    expect(mail.text).toContain("Seller: Synthetic NIHO Seller\nExperience host: Synthetic Actual Host\nBooking contact: NIHO support");
    // One window, named the same in the meeting details and the closing line; the page comes first (#885).
    expect(mail.text).toContain("Meeting details appear on your booking page once they are ready, and we email them 24 hours before the start (right away for a booking made closer than that). If they haven't reached you by the day before, ask NIHO support from your booking page.");
    expect(mail.text).toContain("Questions? Message NIHO support from your booking page, or reply to this email.");
    expect(mail.text).not.toContain("Synthetic Actual Host from your booking page");
    expect(mail.text).not.toContain("message Synthetic Actual Host there");
  });

  it("routes an independent booking to its public provider while replies still go to the office", () => {
    const mail = bookingConfirmationEmail({
      ...confirmation,
      bookingIdentity: { sellerDisplayName: "Synthetic Owner Seller", providerDisplayName: "Synthetic Actual Host", bookingContact: "PROVIDER" },
    }, { siteUrl: SITE, now: NOW, bookingPageGrant: TOKEN });
    expect(mail.text).toContain("Seller: Synthetic Owner Seller\nExperience host: Synthetic Actual Host\nBooking contact: Synthetic Actual Host");
    expect(mail.text).toContain("ask Synthetic Actual Host from your booking page.");
    expect(mail.text).toContain("Questions? Message Synthetic Actual Host from your booking page.");
    // A second window is not named: the email's own address is not offered as another way.
    expect(mail.text).not.toContain("Replying to this email reaches NIHO support");
    expect(mail.text).not.toContain("ask NIHO support from your booking page");
  });

  it("shows the host as the seller and who received the payment for agent sales (#725), not the 20% copy", () => {
    const agentSeller = { displayName: "Sample Host", receivingAgentName: "Synthetic NIHO Receiver KK" };
    const mail = bookingConfirmationEmail({ ...confirmation, agentSeller }, { siteUrl: SITE, now: NOW });
    expect(mail.text).toContain("Seller: Sample Host\nPayment received by: Synthetic NIHO Receiver KK (on behalf of Sample Host)");
    expect(mail.text).toContain("Payment received by: Synthetic NIHO Receiver KK (on behalf of Sample Host)");
    expect(mail.text).toContain("Sample Host will share the meeting details with you before the day.");
    expect(mail.text).not.toContain("NIHO support will share the meeting details");
    expect(bookingConfirmationEmail({ ...confirmation, totalAmount: 0, agentSeller }, { siteUrl: SITE, now: NOW }).text).not.toContain("Payment received by");
    expect(bookingConfirmationEmail(confirmation, { siteUrl: SITE, now: NOW }).text).not.toContain("Payment received by");
  });

  it("states each policy in plain words, and a deadline already passed as non-refundable", () => {
    const text = (overrides: Partial<BookingConfirmationEmail>, now = NOW) => bookingConfirmationEmail({ ...confirmation, ...overrides }, { siteUrl: SITE, now }).text;
    expect(text({ cancellationPolicy: "FREE_UNTIL_48H", cancellationWindowMinutesBeforeStart: 2_880, cancellationRefundBasisPoints: 10_000 })).toContain("Free cancellation until Thu 12 Nov, 10:00 AM Japan time (2 days before the start).");
    expect(text({ cancellationPolicy: "NONE", cancellationWindowMinutesBeforeStart: null, cancellationRefundBasisPoints: 0 })).toContain("This booking is non-refundable.");
    expect(text({}, new Date("2026-11-13T12:00:00.000Z"))).toContain("Free cancellation ended 1 day before the start. You can still ask to cancel from your booking page.");
    expect(text({ cancellationPolicy: null })).not.toMatch(/refund|cancellation/i);
    expect(text({ adultCount: 1, childCount: 0 })).toContain("Guests: 1 adult\n");
    expect(text({ adultCount: 0, childCount: 2 })).toContain("Guests: 2 children\n");
  });

  it("states a custom partial refund rule from the immutable booking terms", () => {
    const output = bookingConfirmationEmail({
      ...confirmation,
      cancellationWindowMinutesBeforeStart: 90,
      cancellationRefundBasisPoints: 3_750,
    }, { siteUrl: SITE, now: NOW }).text;
    expect(output).toContain("You can cancel for a 37.5% refund until Sat 14 Nov, 8:30 AM Japan time (90 minutes before the start).");
    expect(output).toContain("After that, you can ask to cancel from your booking page.");
  });

  it("puts the guest's name in the greeting only, never the address, the meeting point or anything remote", () => {
    const mail = bookingConfirmationEmail(confirmation, { siteUrl: SITE, now: NOW });
    expect(linesWith(mail, "Sample Guest")).toEqual(["Hi Sample Guest,"]);
    expect(mail.subject).not.toContain("Sample Guest");
    expect(mail.html.match(/Sample Guest/g)).toHaveLength(1);
    expect(`${mail.subject}${mail.text}${mail.html}`).not.toMatch(/@|guest@example\.com/);
    expect(mail.text).not.toMatch(/meeting point|address:/i);
    expect(mail.html).not.toMatch(/<img|<script|<link|<style|src=|url\(|@import/i);
  });

  it("escapes the stored titles and names and keeps a slug inside the path", () => {
    const mail = bookingConfirmationEmail({ ...confirmation, experienceTitle: "Tea\n<i>ceremony</i>", hostDisplayName: "Host & Co", experienceSlug: "../sample tea?x" }, { siteUrl: SITE, now: NOW });
    expect(mail.subject).toBe("Your booking is confirmed: Tea <i>ceremony</i>, Sat 14 Nov 2026 10:00 AM");
    expect(mail.html).not.toContain("<i>");
    expect(mail.html).toContain("Host &amp; Co");
    expect(linesWith(mail, "https://")).toEqual([`${SITE}/experiences/..%2Fsample%20tea%3Fx`]);
  });

  it("links a Japanese-only product to its /ja page, since it has no English page (#59)", () => {
    const mail = bookingConfirmationEmail({ ...confirmation, japaneseOnly: true }, { siteUrl: SITE, now: NOW });
    expect(linesWith(mail, "https://")).toEqual([`${SITE}/ja/experiences/sample-tea`]);
    expect(mail.html).toContain(`href="${SITE}/ja/experiences/sample-tea"`);
    expect(mail.html).not.toContain(`href="${SITE}/experiences/`);
  });
});

describe("the booking page links (#285 slice 6)", () => {
  const GRANT = "sampleGrantAbcdefghijklmnopqrstuvwxyz012345";
  const link: BookingLinkEmail = {
    publicBookingId: confirmation.publicBookingId, guestEmail: "guest@example.com", guestName: "Sample Guest", guestLanguage: "EN" as const,
    experienceTitle: "Synthetic tea ceremony", localDate: "2026-11-14", localStartTime: "10:00", timeZone: "Asia/Tokyo",
  };

  /** The grant appears only right after `/bookings/open#g=`: never in a path, a query or the subject. */
  function grantOnlyInFragment(mail: RenderedMail): void {
    expect(mail.subject).not.toContain(GRANT);
    for (const part of [mail.text, mail.html]) {
      const at = [...part.matchAll(new RegExp(GRANT, "g"))].map((match) => part.slice(0, match.index));
      expect(at.length).toBeGreaterThan(0);
      expect(at.every((before) => before.endsWith(`${SITE}/bookings/open#g=`))).toBe(true);
    }
    expect(linesWith(mail, GRANT)).toEqual([`${SITE}/bookings/open#g=${GRANT}`]);
    expect(mail.html).toContain(`<a href="${SITE}/bookings/open#g=${GRANT}" style="color:#2f5d2a">View your booking</a>`);
    expect(links(mail).every((href) => href.startsWith(`${SITE}/`))).toBe(true);
  }

  it("adds the booking page to the confirmation only with a grant, the grant in the fragment only", () => {
    const mail = bookingConfirmationEmail(confirmation, { siteUrl: SITE, now: NOW, bookingPageGrant: GRANT });
    grantOnlyInFragment(mail);
    expect(mail.text).toContain(`The link works once and opens the booking on one device, so please don't forward it. You can ask for a new link any time at ${SITE}/bookings\n`);
    expect(linesWith(mail, "https://").filter((line) => !line.startsWith("Your booking page is where"))).toEqual([`${SITE}/bookings/open#g=${GRANT}`, `${SITE}/experiences/sample-tea`]);
    for (const grant of [null, undefined]) {
      expect(bookingConfirmationEmail(confirmation, { siteUrl: SITE, now: NOW, bookingPageGrant: grant }).text).not.toContain("/bookings");
    }
  });

  it("emails the link Find your booking asked for: the booking it opens, the grant in the fragment, nothing else personal", () => {
    const mail = bookingLinkEmail(link, { siteUrl: SITE, bookingPageGrant: GRANT });
    expect(mail.subject).toBe("Your booking link: Synthetic tea ceremony, Sat 14 Nov 2026 10:00 AM");
    expect(mail.text).toContain([
      "Experience: Synthetic tea ceremony",
      "Date: Saturday 14 November 2026",
      "Time: 10:00 AM Japan time",
      `Booking reference: ${confirmation.publicBookingId}`,
    ].join("\n"));
    expect(mail.text).toContain("If you didn't ask for this, you can ignore this email.");
    grantOnlyInFragment(mail);
    expect(linesWith(mail, "Sample Guest")).toEqual(["Hi Sample Guest,"]);
    expect(`${mail.subject}${mail.text}${mail.html}`).not.toMatch(/guest@example\.com/);
    expect(mail.html).not.toMatch(/<img|<script|<link|<style|src=|url\(|@import/i);
  });

  it("emails a host message about a booking: the host's English, the booking, and the page with the grant in the fragment only (#285 slice 6b)", () => {
    const message = {
      ...link, hostDisplayName: "Sample <Host>", english: "Welcome!\nMeet at the <north> gate.", japanese: null,
    };
    const mail = bookingMessageEmail(message, { siteUrl: SITE, bookingPageGrant: GRANT });
    expect(mail.subject).toBe("Sample <Host> sent you a message about your booking: Synthetic tea ceremony, Sat 14 Nov 2026 10:00 AM");
    expect(mail.text).toContain("Welcome!\nMeet at the <north> gate.");
    expect(mail.html).toContain("Welcome!<br>Meet at the &lt;north&gt; gate.");
    expect(mail.html).not.toContain("<north>");
    expect(mail.text).toContain(`Booking reference: ${confirmation.publicBookingId}`);
    expect(mail.text).toContain("To answer Sample <Host>, open your booking and write to them there.");
    expect(mail.text).toContain("Replying to this email reaches NIHO support, not Sample <Host>.");
    grantOnlyInFragment(mail);
    expect(linesWith(mail, "Sample Guest")).toEqual(["Hi Sample Guest,"]);
    expect(`${mail.subject}${mail.text}${mail.html}`).not.toMatch(/guest@example\.com|questions\/reply/);
    expect(mail.html).not.toMatch(/<img|<script|<link|<style|src=|url\(|@import/i);
    // Without a grant (the page is off, or can no longer be opened): no link at all.
    const plain = bookingMessageEmail(message, { siteUrl: SITE, bookingPageGrant: null });
    expect(plain.text).not.toContain("/bookings");
    expect(plain.text).toContain("Replying to this email reaches NIHO support");
  });
});

describe("MANAGED_20 booking mail", () => {
  const managed = {
    publicBookingId: confirmation.publicBookingId, guestEmail: "managed@example.test", guestName: "Synthetic Guest",
    guestLanguage: "EN" as const, experienceTitle: "Synthetic managed walk", localDate: "2026-11-14",
    localStartTime: "10:00", timeZone: "Asia/Tokyo", holdExpiresAtUtc: "2026-11-01T01:00:00.000Z",
  };

  it("renders a verified payment URL only for payment-ready mail and uses captured Japanese", () => {
    const booking = { publicBookingId: managed.publicBookingId, sellerSnapshot: { chargeMode: "PLATFORM", salesPlan: "MANAGED_20" } } as never;
    const payment = managedGuestBookingEmail({ ...managed, kind: "PAYMENT_READY", checkoutSessionRef: "cs_test_synthetic", booking }, {
      checkoutUrl: "https://checkout.stripe.com/c/pay/synthetic", checkoutExpiresAtUtc: "2026-11-01T00:40:00.000Z",
    });
    expect(payment.text).toContain("Payment deadline: November 1, 2026 at 9:40 AM");
    expect(payment.text).toContain("https://checkout.stripe.com/c/pay/synthetic");
    expect(payment.html).toMatch(/^<!doctype html>\n<html lang="en">/);
    const japanese = managedGuestBookingEmail({ ...managed, guestLanguage: "JA", kind: "REQUEST_DECLINED" }, {});
    expect(japanese.subject).toContain("予約リクエストをお受けできませんでした");
    expect(japanese.text).toContain("お支払いは発生していません");
    expect(japanese.html).toMatch(/^<!doctype html>\n<html lang="ja">/);
  });

  it("tells the time to be answered by from the time to pay by, in both languages (#888)", () => {
    const booking = { publicBookingId: managed.publicBookingId, sellerSnapshot: { chargeMode: "PLATFORM", salesPlan: "MANAGED_20" } } as never;
    const pay = (patch: Record<string, unknown>, checkoutExpiresAtUtc: string) => managedGuestBookingEmail(
      { ...managed, kind: "PAYMENT_READY", checkoutSessionRef: "cs_test_synthetic", booking, ...patch } as never,
      { checkoutUrl: "https://checkout.stripe.com/c/pay/synthetic", checkoutExpiresAtUtc },
    );
    // The receipt: the places are held to the reply deadline; the length of the payment window is the one the domain defines, not a number of the mail's own.
    const hours = approvalPaymentWindowHours();
    expect(hours).toBe(APPROVAL_PAYMENT_WINDOW_SECONDS / 3_600);
    const received = managedGuestBookingEmail({ ...managed, kind: "REQUEST_RECEIVED" }, {});
    expect(received.text).toContain("Your places are held for this request until November 1, 2026 at 10:00 AM (Japan time). If it isn't approved by then, it ends and you aren't charged.");
    expect(received.text).toContain(`If it's approved, we'll email you a payment link and the time to pay by. You'll have ${hours} hours from the approval to pay (less if the experience starts soon).`);
    expect(received.text).not.toMatch(/payment deadline/i);
    const receivedJa = managedGuestBookingEmail({ ...managed, guestLanguage: "JA", kind: "REQUEST_RECEIVED" }, {});
    expect(receivedJa.text).toContain("まで、このリクエストのために確保しています。それまでに承認されなければ、リクエストは終了し、お支払いは発生しません。");
    expect(receivedJa.text).toContain(`承認されたときは、お支払いのリンクと、お支払いの期限をメールでお送りします。お支払いは、承認から${hours}時間以内にお願いします（体験の開始が近いときは、その分短くなります）。`);
    // The approval mail names one value: the deadline itself, Checkout's real end (a minute before the hold's).
    const approvedAt = "2026-11-01T00:00:00.000Z";
    const usual = pay({ approvedAtUtc: approvedAt }, "2026-11-01T23:59:00.000Z");
    expect(usual.text).toContain("Payment deadline: November 2, 2026 at 8:59 AM");
    expect(usual.text).not.toMatch(/24 hours|starts soon/);
    expect(pay({ guestLanguage: "JA", approvedAtUtc: approvedAt }, "2026-11-01T23:59:00.000Z").text).not.toMatch(/24時間|開始が近い/);
    // Shorter because the experience starts soon: it says so, and the time is the one above.
    const short = pay({ approvedAtUtc: approvedAt }, "2026-11-01T04:00:00.000Z");
    expect(short.text).toContain("Payment deadline: November 1, 2026 at 1:00 PM");
    expect(short.text).toContain("The experience starts soon, so this deadline is earlier than usual. Please pay by the time above.");
    const shortJa = pay({ guestLanguage: "JA", approvedAtUtc: approvedAt }, "2026-11-01T04:00:00.000Z");
    expect(shortJa.text).toContain("体験の開始が近いため、お支払いの期限は通常より短くなっています。上の時刻までにお支払いください。");
    // An approval from before this change carries no approval time: never a claim of "shorter".
    expect(pay({}, "2026-11-01T04:00:00.000Z").text).not.toContain("starts soon");
  });

  it("keeps provider mail free of guest identity and access/payment links", () => {
    const mail = managedOperationsBookingEmail({
      role: "PROVIDER", kind: "CONFIRMED", providerId: "provider-a", productId: "product-a",
      publicBookingId: managed.publicBookingId, experienceTitle: managed.experienceTitle, localDate: managed.localDate,
      localStartTime: managed.localStartTime, timeZone: managed.timeZone, adultCount: 1, childCount: 0,
    }, SITE);
    expect(mail.subject).toContain("[体験ホスト] 予約確定");
    expect(`${mail.subject}${mail.text}${mail.html}`).not.toMatch(/Synthetic Guest|managed@example\.test|https?:\/\/|支払いへ進む/);
  });
});

describe("the emails after booking: meeting details, one contact, an experience no longer listed (#885)", () => {
  const identity = (bookingContact: "NIHO_SUPPORT" | "PROVIDER") => ({ sellerDisplayName: "Synthetic Seller", providerDisplayName: "Synthetic Actual Host", bookingContact });
  const email = (patch: Partial<BookingConfirmationEmail>, grant: string | null = TOKEN) => bookingConfirmationEmail({ ...confirmation, ...patch }, { siteUrl: SITE, now: NOW, bookingPageGrant: grant });

  it("opens the contact with the booking page, where a booking is changed or cancelled, and names one window, the same everywhere", () => {
    const mail = email({ bookingIdentity: identity("PROVIDER") });
    const lines = mail.text.split("\n");
    const page = lines.findIndex((line) => line.startsWith("Your booking page is where you change or cancel your booking and find the meeting details."));
    const meeting = lines.findIndex((line) => line.startsWith("Meeting details appear on your booking page once they are ready"));
    const questions = lines.findIndex((line) => line.startsWith("Questions? Message Synthetic Actual Host from your booking page."));
    expect(page).toBeGreaterThan(-1);
    expect(page).toBeLessThan(meeting);
    expect(meeting).toBeLessThan(questions);
    expect(mail.text).not.toMatch(/NIHO support/);
    expect(mail.html).toContain("Your booking page is where you change or cancel your booking");
  });

  it("leaves out the page when there is no link: only the host sharing the details", () => {
    const mail = email({ bookingIdentity: identity("PROVIDER") }, null);
    expect(mail.text).not.toContain("from your booking page");
    expect(mail.text).toContain("Synthetic Actual Host will share the meeting details with you before the day.");
  });

  it("does not link to an experience that is no longer listed, and says where the booking is", () => {
    const ended = email({ experienceListed: false });
    expect(ended.text).toContain("This experience isn't taking new bookings. Your booking page has everything about your booking.");
    expect(ended.text).not.toContain("The experience page:");
    expect(ended.html).not.toContain("/experiences/sample-tea");
    expect(email({ experienceListed: false }, null).text).toContain("This experience isn't taking new bookings.");
    expect(email({ experienceListed: true }).text).toContain("The experience page:");
    expect(email({}).text).toContain("The experience page:");
  });

  it("words the cancellation terms for the email without pointing to a reply, and without naming a second window", () => {
    const partial = email({ cancellationWindowMinutesBeforeStart: 2_880, cancellationRefundBasisPoints: 5_000 });
    expect(partial.text).toContain("You can cancel for a 50% refund until");
    expect(partial.text).toContain("After that, you can ask to cancel from your booking page.");
    expect(partial.text).not.toContain("contact NIHO support");
  });
});

describe("the payment-under-review notice (#885)", () => {
  const facts = { publicBookingId: confirmation.publicBookingId, guestEmail: "guest@example.com", guestName: "Sample Guest", guestLanguage: "EN" as const, experienceTitle: "Synthetic tea ceremony", experienceSlug: "sample-tea", localDate: "2026-11-14", localStartTime: "10:00", timeZone: "Asia/Tokyo", hostDisplayName: "Sample Host" };
  const notice = { ...facts, kind: "PAYMENT_REVIEW" as const, totalAmount: 10_000, currency: "JPY" };

  it("tells an English guest: payment received, place being checked, a full refund if none, nothing to pay again", () => {
    const mail = bookingNoticeEmail(notice, { siteUrl: SITE, bookingPageGrant: TOKEN });
    expect(mail.subject).toBe("We received your payment: Synthetic tea ceremony, Sat 14 Nov 2026 10:00 AM");
    expect(mail.text).toContain("We've received your payment of ¥10,000. Your place isn't confirmed yet: we're checking whether there is still a place for you, and NIHO support will email you. If we can't give you a place, we'll refund the full amount. You don't need to pay again.");
    expect(mail.text).toContain(`${SITE}/bookings/open#g=${TOKEN}`);
    expect(mail.html).toContain("You don&#39;t need to pay again.");
    expect(mail.html).toContain("¥10,000");
    expect(bookingNoticeEmail(notice, { siteUrl: SITE }).text).not.toContain("/bookings/open");
  });

  it("tells a Japanese guest the same, in Japanese only", () => {
    const mail = bookingNoticeEmail({ ...notice, guestLanguage: "JA", guestName: "合成 花子", experienceTitle: "合成の茶道体験" }, { siteUrl: SITE, bookingPageGrant: TOKEN });
    expect(mail.subject).toContain("お支払いを受け取りました：合成の茶道体験");
    expect(mail.text).toContain("お支払い（10,000円）は受け取っています。ご予約はまだ確定していません。席の確認をしています。事務局からメールでご連絡します。席が取れなかった場合は、全額をお返しします。もう一度お支払いいただく必要はありません。");
    expect(mail.html).toContain("もう一度お支払いいただく必要はありません。");
    expect(`${mail.subject}\n${mail.text}`).not.toMatch(/\b(Hi|We've received|refund the full amount)\b/);
  });
});

describe("the payment-under-review notice and an independent sale; free bookings and the day-before email (#885)", () => {
  const facts = { publicBookingId: confirmation.publicBookingId, guestEmail: "guest@example.com", guestName: "Sample Guest", guestLanguage: "EN" as const, experienceTitle: "Synthetic tea ceremony", experienceSlug: "sample-tea", localDate: "2026-11-14", localStartTime: "10:00", timeZone: "Asia/Tokyo", hostDisplayName: "Sample Host" };
  const independent = { sellerDisplayName: "Synthetic Owner Seller", providerDisplayName: "Synthetic Actual Host", bookingContact: "PROVIDER" as const };

  it("promises no refund for an independent sale, in both languages, and keeps it for NIHO's", () => {
    const notice = { ...facts, kind: "PAYMENT_REVIEW" as const, totalAmount: 10_000, currency: "JPY", bookingIdentity: independent };
    const en = bookingNoticeEmail(notice, { siteUrl: SITE });
    expect(en.text).toContain("We've received your payment of ¥10,000. We're checking whether there is still a place for you. Please don't pay again. We'll email you the result.");
    expect(en.text).not.toMatch(/refund/i);
    const ja = bookingNoticeEmail({ ...notice, guestLanguage: "JA", guestName: "合成 花子" }, { siteUrl: SITE });
    expect(ja.text).toContain("お席をご用意できるか確認しています。もう一度お支払いにならないでください。結果はメールでお知らせします。");
    expect(ja.text).not.toContain("全額をお返し");
    expect(bookingNoticeEmail({ ...notice, bookingIdentity: { ...independent, bookingContact: "NIHO_SUPPORT" as const } }, { siteUrl: SITE }).text).toContain("we'll refund the full amount");
  });

  it("does not promise a day-before email in the confirmation of a free booking: no meeting-details snapshot is made for it", () => {
    const free = { ...confirmation, totalAmount: 0 };
    const en = bookingConfirmationEmail(free, { siteUrl: SITE, now: NOW, bookingPageGrant: TOKEN });
    expect(en.text).not.toContain("24 hours before");
    expect(en.text).toContain("will share the meeting details with you before the day.");
    const paid = bookingConfirmationEmail(confirmation, { siteUrl: SITE, now: NOW, bookingPageGrant: TOKEN });
    expect(paid.text).toContain("we email them 24 hours before the start");
    const ja = bookingConfirmationEmail({ ...free, guestLanguage: "JA", guestName: "合成 花子", experienceTitle: "合成の茶道体験" }, { siteUrl: SITE, now: NOW, bookingPageGrant: TOKEN });
    expect(ja.text).not.toContain("24時間前");
    expect(ja.text).toContain("から、開催前に集合場所などのご案内をお送りします。");
  });
});

describe("the day-before meeting guide in the guest's language (#887)", () => {
  const base: BookingMeetingGuideEmail = {
    publicBookingId: "0f8fad5b-d9cb-469f-a165-708677289501", guestEmail: "guest@example.com", guestName: "Sample Guest", guestLanguage: "EN",
    experienceTitle: "Synthetic walk", localDate: "2026-11-14", localStartTime: "10:00", timeZone: "Asia/Tokyo",
    collectionOverview: "Blue flag at the station", address: "1-2-3 Kamakura (east exit)", accessInstructions: "Walk east.", entranceInstructions: "", mapUrl: null,
    photoAssetId: "00000000-0000-4000-8000-000000000401", itemsToBring: ["Water bottle"], weatherPlan: "Move indoors.", inHostLanguage: false, addressJa: null,
  };
  const options = { siteUrl: SITE, bookingPageGrant: TOKEN, photo: new Uint8Array([1, 2, 3]) };

  it("an English email with an English set says nothing about a language, and puts the Japanese address beside the English one", () => {
    const mail = bookingMeetingGuideEmail({ ...base, addressJa: "鎌倉市1-2-3" }, options);
    expect(mail.text).toContain("Blue flag at the station");
    expect(mail.text).toContain("1-2-3 Kamakura (east exit)");
    expect(mail.text).toContain("Address in Japanese (for taxis and maps): 鎌倉市1-2-3");
    expect(mail.text).not.toContain("in the language your host wrote them in");
  });

  it("an English email made from the host's own words says so, once, and has no Japanese address beside it", () => {
    const mail = bookingMeetingGuideEmail({ ...base, collectionOverview: "青い旗の前", address: "鎌倉市1-2-3", accessInstructions: "東へ歩きます。", inHostLanguage: true, addressJa: null }, options);
    expect(mail.text.match(/These details are shown in the language your host wrote them in\./g)).toHaveLength(1);
    expect(mail.text).not.toContain("Address in Japanese");
    expect(mail.text).toContain("青い旗の前");
  });

  it("a Japanese email is the Japanese template, with no language note", () => {
    const mail = bookingMeetingGuideEmail({ ...base, guestLanguage: "JA", collectionOverview: "青い旗の前", address: "鎌倉市1-2-3" }, options);
    expect(mail.text).toContain("集合場所: 青い旗の前");
    expect(mail.text).not.toContain("in the language your host wrote them in");
    expect(mail.text).not.toContain("Address in Japanese");
  });
});

describe("the first emails of an approval sale say what the guest agreed to (#885)", () => {
  const managed = {
    publicBookingId: confirmation.publicBookingId, guestEmail: "managed@example.test", guestName: "Synthetic Guest",
    guestLanguage: "EN" as const, experienceTitle: "Synthetic managed walk", localDate: "2026-11-14",
    localStartTime: "10:00", timeZone: "Asia/Tokyo", holdExpiresAtUtc: "2026-11-01T01:00:00.000Z",
    adultCount: 2, childCount: 1, totalAmount: 10_000, currency: "JPY", startUtc: "2026-11-14T01:00:00.000Z",
    cancellationPolicy: "NONE" as const, cancellationWindowMinutesBeforeStart: 2_880, cancellationRefundBasisPoints: 5_000,
  };
  const booking = { publicBookingId: managed.publicBookingId, sellerSnapshot: { chargeMode: "PLATFORM", salesPlan: "MANAGED_20" } } as never;
  // The terms are written at the time of sending (13 days before the start here), never at the end of the hold.
  const NOW_OF_SENDING = new Date("2026-11-01T00:00:00.000Z");

  it("the receipt: the group, the total, the terms, the time the places are held to (not the time to pay), and how to withdraw", () => {
    const mail = managedGuestBookingEmail({ ...managed, kind: "REQUEST_RECEIVED" }, { now: NOW_OF_SENDING });
    expect(mail.text).toContain("Guests: 2 adults, 1 child");
    expect(mail.text).toContain("Total: ¥10,000");
    expect(mail.text).toContain("Cancellation: You can cancel for a 50% refund until");
    expect(mail.text).toContain("Your places are held for this request until November 1, 2026 at 10:00 AM (Japan time). If it isn't approved by then, it ends and you aren't charged. If it's approved, we'll email you a payment link and the time to pay by.");
    expect(mail.text).toContain("To withdraw your request, reply to this email.");
    // The reply time and the payment time are told apart: no "payment deadline" before an approval.
    expect(mail.text).not.toMatch(/payment deadline/i);
    expect(mail.html).toContain("2 adults, 1 child");
    expect(mail.html).toContain("¥10,000");
  });

  it("the payment email: the same facts and terms, the deadline to pay, and nothing charged until then", () => {
    const mail = managedGuestBookingEmail({ ...managed, kind: "PAYMENT_READY", checkoutSessionRef: "cs_test_synthetic", booking }, {
      checkoutUrl: "https://checkout.stripe.com/c/pay/synthetic", checkoutExpiresAtUtc: "2026-11-01T00:40:00.000Z", now: NOW_OF_SENDING,
    });
    expect(mail.text).toContain("Guests: 2 adults, 1 child");
    expect(mail.text).toContain("Total: ¥10,000");
    expect(mail.text).toContain("Cancellation: You can cancel for a 50% refund until");
    expect(mail.text).toContain("Payment deadline: November 1, 2026 at 9:40 AM");
    expect(mail.text).toContain("Nothing is charged until you pay. If you no longer want to book, or have a question, reply to this email.");
  });

  it("says the same in Japanese, in Japanese only", () => {
    const mail = managedGuestBookingEmail({ ...managed, guestLanguage: "JA", kind: "REQUEST_RECEIVED" }, { now: NOW_OF_SENDING });
    expect(mail.text).toContain("人数: 大人2名、子ども1名");
    expect(mail.text).toContain("合計: 10,000円");
    expect(mail.text).toContain("キャンセルの条件：");
    expect(mail.text).toContain("までのキャンセルは50%を返金します");
    expect(mail.text).toContain("まで、このリクエストのために確保しています。それまでに承認されなければ、リクエストは終了し、お支払いは発生しません。承認されたときは、お支払いのリンクと、お支払いの期限をメールでお送りします。");
    expect(mail.text).toContain("リクエストを取り下げるときは、このメールに返信してください。");
    expect(mail.text).not.toMatch(/Cancellation|Your places|withdraw/);
  });

  it("writes the terms at the time of sending, and points at no booking page that does not exist yet (before the approval)", () => {
    const free = { ...managed, cancellationWindowMinutesBeforeStart: 1_440, cancellationRefundBasisPoints: 10_000 };
    const start = Date.parse(free.startUtc);
    const hoursBefore = (hours: number) => new Date(start - hours * 3_600_000);
    // 30 hours before the start: the free window (24 hours) is still ahead, whatever the hold's end is.
    const open = managedGuestBookingEmail({ ...free, kind: "REQUEST_RECEIVED" }, { now: hoursBefore(30) });
    expect(open.text).toContain("Cancellation: Free cancellation until Fri 13 Nov, 10:00 AM Japan time (1 day before the start). After that, the booking is non-refundable.");
    expect(open.text).not.toContain("ended");
    // 10 hours before the start: it has ended, said without a page to open or a button below.
    const ended = managedGuestBookingEmail({ ...free, kind: "REQUEST_RECEIVED" }, { now: hoursBefore(10) });
    expect(ended.text).toContain("Cancellation: Free cancellation ended 1 day before the start.");
    expect(ended.text).not.toMatch(/booking page|below|until Fri/);
    // The same in the payment email, and for a partial refund nothing says where to ask.
    const pay = managedGuestBookingEmail({ ...managed, kind: "PAYMENT_READY", checkoutSessionRef: "cs_test_synthetic", booking }, {
      checkoutUrl: "https://checkout.stripe.com/c/pay/synthetic", checkoutExpiresAtUtc: "2026-11-01T00:40:00.000Z", now: hoursBefore(80),
    });
    expect(pay.text).toContain("Cancellation: You can cancel for a 50% refund until Thu 12 Nov, 10:00 AM Japan time (2 days before the start).");
    expect(pay.text).not.toMatch(/booking page|ask to cancel/);
    const japaneseOpen = managedGuestBookingEmail({ ...free, guestLanguage: "JA", kind: "REQUEST_RECEIVED" }, { now: hoursBefore(30) });
    expect(japaneseOpen.text).toContain("キャンセルの条件：11月13日(金) 10:00（日本時間）（開始の1日前）");
    expect(japaneseOpen.text).toContain("まで無料でキャンセルできます。それ以降は返金できません。");
    const japaneseEnded = managedGuestBookingEmail({ ...free, guestLanguage: "JA", kind: "REQUEST_RECEIVED" }, { now: hoursBefore(10) });
    expect(japaneseEnded.text).toContain("キャンセルの条件：無料キャンセルの受付は、開始の1日前に終了しました。");
    expect(japaneseEnded.text).not.toContain("予約ページ");
  });

  it("leaves the extra lines out when the request carries none of it", () => {
    const bare = { ...managed } as Record<string, unknown>;
    for (const key of ["adultCount", "childCount", "totalAmount", "currency", "startUtc", "cancellationPolicy", "cancellationWindowMinutesBeforeStart", "cancellationRefundBasisPoints"]) delete bare[key];
    const mail = managedGuestBookingEmail({ ...bare, kind: "REQUEST_RECEIVED" } as never, { now: NOW_OF_SENDING });
    expect(mail.text).not.toContain("Guests:");
    expect(mail.text).not.toContain("Cancellation:");
    expect(mail.text).toContain("Your places are held for this request until");
  });
});

describe("the cancellation notice: the refund's time, and another date after the host cancelled (#885)", () => {
  const facts = { publicBookingId: confirmation.publicBookingId, guestEmail: "guest@example.com", guestName: "Sample Guest", guestLanguage: "EN" as const, experienceTitle: "Synthetic tea ceremony", experienceSlug: "sample-tea", localDate: "2026-11-14", localStartTime: "10:00", timeZone: "Asia/Tokyo", hostDisplayName: "Sample Host" };
  const cancelled = (patch: Record<string, unknown> = {}) => ({ ...facts, kind: "CANCELLED" as const, cancelledBy: "HOST" as const, reason: "WEATHER", refundAmount: 10_000, totalAmount: 10_000, currency: "JPY", ...patch }) as never;

  it("says how long a refund takes to show, and leads to the other dates when the host cancelled", () => {
    const mail = bookingNoticeEmail(cancelled(), { siteUrl: SITE, bookingPageGrant: TOKEN });
    expect(mail.text).toContain("We've started a refund of ¥10,000 to the card you paid with. We'll email you again when it's done. Banks usually take 5–10 business days to show a refund on your statement.");
    expect(mail.text).toContain("Would another date suit you?");
    expect(mail.text).toContain(`${SITE}/experiences/sample-tea`);
    expect(mail.html).toContain("See other dates");
    // A Japanese-only experience has its page under /ja; a guest's own cancellation or a page that is gone gets no such link.
    expect(bookingNoticeEmail(cancelled({ japaneseOnly: true }), { siteUrl: SITE }).text).toContain(`${SITE}/ja/experiences/sample-tea`);
    expect(bookingNoticeEmail(cancelled({ cancelledBy: "GUEST" }), { siteUrl: SITE }).text).not.toContain("another date");
    expect(bookingNoticeEmail(cancelled({ experienceListed: false }), { siteUrl: SITE }).text).not.toContain("another date");
  });

  it("leads to other dates only while the experience is listed and takes bookings; otherwise to the list of experiences", () => {
    for (const patch of [{ experienceListed: false }, { experienceAcceptsBookings: false }]) {
      const mail = bookingNoticeEmail(cancelled(patch), { siteUrl: SITE });
      expect(mail.text).not.toContain("another date");
      expect(mail.text).not.toContain("See other dates");
      expect(mail.text).toContain("Would another experience suit you?");
      expect(mail.text).toContain(`${SITE}/experiences\n`);
      expect(mail.text).not.toContain("/experiences/sample-tea");
      expect(mail.html).toContain("Browse other experiences");
      expect(bookingNoticeEmail(cancelled({ ...patch, japaneseOnly: true }), { siteUrl: SITE }).text).toContain(`${SITE}/ja/experiences`);
    }
    expect(bookingNoticeEmail(cancelled({ experienceListed: true, experienceAcceptsBookings: true }), { siteUrl: SITE }).text).toContain("Would another date suit you?");
  });

  it("says the same in Japanese", () => {
    const mail = bookingNoticeEmail(cancelled({ guestLanguage: "JA", guestName: "合成 花子", experienceTitle: "合成の茶道体験" }), { siteUrl: SITE, bookingPageGrant: TOKEN });
    expect(mail.text).toContain("カード会社によっては、明細に反映されるまで5〜10営業日かかることがあります。");
    expect(mail.text).toContain("別の日はいかがでしょうか。");
    expect(mail.text).toContain(`${SITE}/ja/experiences/sample-tea`);
    expect(mail.html).toContain("ほかの日を見る");
    for (const patch of [{ experienceListed: false }, { experienceAcceptsBookings: false }]) {
      const closed = bookingNoticeEmail(cancelled({ guestLanguage: "JA", guestName: "合成 花子", experienceTitle: "合成の茶道体験", ...patch }), { siteUrl: SITE });
      expect(closed.text).not.toContain("別の日はいかがでしょうか。");
      expect(closed.text).toContain("ほかの体験はいかがでしょうか。");
      expect(closed.text).toContain(`${SITE}/ja/experiences`);
      expect(closed.text).not.toContain("/experiences/sample-tea");
      expect(closed.html).toContain("ほかの体験を見る");
    }
  });
});
