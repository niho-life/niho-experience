import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { approvalPaymentWindowHours } from "@niho-experience/experience-domain";
import { BookingReturn } from "@/components/BookingReturn";
import { bookingReturnBackLabel, bookingReturnCopy, readReturnType } from "./booking-return-copy";

describe("booking return copy (#638)", () => {
  it.each([
    ["managed-request", false, "NIHO will review your request", "Submitting a request does not require a card"],
    ["instant", true, "Check your email for your free booking", "No payment is due."],
    ["instant", false, "Check your email for your booking", "once your payment goes through"],
  ] as const)("says what follows a %s booking (free: %s)", (type, free, heading, lead) => {
    const copy = bookingReturnCopy(type, free, "en");
    expect(copy.heading).toBe(heading);
    expect(copy.lead).toContain(lead);
  });

  it.each([
    ["managed-request", false, "お申込みを受け付けました", "まだ予約は確定していません。"],
    ["instant", true, "無料のご予約の確認メールをご確認ください", "お支払いは不要です。"],
    ["instant", false, "ご予約の確認メールをご確認ください", "お支払いが完了すると"],
  ] as const)("says the same in Japanese for %s (free: %s)", (type, free, heading, lead) => {
    const copy = bookingReturnCopy(type, free, "ja");
    expect(copy.heading).toBe(heading);
    expect(copy.lead).toContain(lead);
  });

  it("says the time to pay is the window the domain defines from the approval, not a time on the request or a number of its own (#888)", () => {
    const hours = approvalPaymentWindowHours();
    expect(bookingReturnCopy("managed-request", false, "en").lead).toContain(`you’ll have ${hours} hours from the approval to pay`);
    expect(bookingReturnCopy("managed-request", false, "ja").lead).toContain(`お支払いは、承認から${hours}時間以内にお願いします。`);
    const page = (locale: "en" | "ja") => renderToStaticMarkup(createElement(BookingReturn, { type: "managed-request", showReview: false, locale })).replace(/<!-- -->/g, "");
    expect(page("en")).toContain(`pay with the payment link within ${hours} hours of the approval`);
    expect(page("ja")).toContain(`承認から${hours}時間以内にお支払いリンクからお支払いください`);
  });

  it("is the return page's own heading and lead", () => {
    for (const locale of ["en", "ja"] as const) {
      for (const [type, freeBooking] of [["instant", false], ["instant", true], ["managed-request", false], ["approval", false], [null, false]] as const) {
        const copy = bookingReturnCopy(type, freeBooking, locale);
        const html = renderToStaticMarkup(createElement(BookingReturn, { type, freeBooking, showReview: false, locale }));
        expect(html).toContain(`<h1 class="mt-1 text-title">${copy.heading}</h1>`);
        expect(html).toContain(copy.lead);
      }
    }
  });

  it("reads only the fixed words", () => {
    expect(readReturnType("instant")).toBe("instant");
    expect(readReturnType("managed-request")).toBe("managed-request");
    expect(readReturnType("anything")).toBeNull();
    expect(readReturnType(null)).toBeNull();
  });
});

describe("the return page's link back to the host's site (#638)", () => {
  const backTo = { href: "https://host-site.example.test", host: "host-site.example.test" };

  it("adds one link to the host's origin beside the other actions, in English and Japanese", () => {
    expect(bookingReturnBackLabel("host-site.example.test", "en")).toBe("Back to host-site.example.test");
    expect(bookingReturnBackLabel("host-site.example.test", "ja")).toBe("host-site.example.test に戻る");
    const en = renderToStaticMarkup(createElement(BookingReturn, { type: "instant", showReview: false, backTo }));
    expect(en).toMatch(/Browse experiences<\/a><a href="https:\/\/host-site\.example\.test" rel="noopener noreferrer" class="[^"]+">Back to host-site\.example\.test<\/a><\/div><\/div>$/);
    const ja = renderToStaticMarkup(createElement(BookingReturn, { type: "instant", showReview: false, locale: "ja", backTo }));
    expect(ja).toMatch(/体験を探す<\/a><a href="https:\/\/host-site\.example\.test" rel="noopener noreferrer" class="[^"]+">host-site\.example\.test に戻る<\/a><\/div><\/div>$/);
  });

  it("renders the page exactly as before without one: the same markup less the one link", () => {
    for (const locale of ["en", "ja"] as const) {
      for (const [type, freeBooking] of [["instant", false], ["instant", true], ["managed-request", false], [null, false]] as const) {
        const without = renderToStaticMarkup(createElement(BookingReturn, { type, freeBooking, showReview: false, locale }));
        const withLink = renderToStaticMarkup(createElement(BookingReturn, { type, freeBooking, showReview: false, locale, backTo }));
        const links = withLink.match(/<a href="https:\/\/host-site\.example\.test" rel="noopener noreferrer"[^>]*>[^<]*<\/a>/g) ?? [];
        expect(links).toHaveLength(1);
        expect(withLink.replace(links[0]!, "")).toBe(without);
        expect(without).not.toContain("host-site");
      }
    }
  });
});
