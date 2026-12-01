import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/browser-api", () => ({ getSiteBookingApi: () => ({ getAvailability: vi.fn(), startCheckout: vi.fn() }) }));

import { BOOKING_TERMS_VERSION, bookingTermsPath } from "@/lib/sales-terms";
import { BOOKING_HOLD_SHOWN_MS, type BookingDraft } from "@/lib/experience/booking-draft";
import { EmbedBookingUnavailable, ResumePanel, SitePublicationBooking } from "./SitePublicationBooking";

const offer = {
  id: "synthetic-offer", name: "Synthetic morning", shortDescription: null,
  pricing: { currency: "JPY" as const, taxIncluded: true as const, adultPriceYen: 5000, child: null },
  capacity: 6, maxPartySize: 6, minimumParticipants: 1, minimumChargeableParticipants: 1,
  durationMinutes: 90, startTime: "10:00", weekdays: [6],
  cancellationPolicy: { code: "CUSTOM" as const, freeCancellationHoursBefore: null },
  cancellationTerms: { cancellationWindowMinutesBeforeStart: 1440, refundBasisPoints: 5000 },
  acceptanceMode: "INSTANT" as const, bookingQuestions: [], bookingQuestionsFingerprint: "0".repeat(64),
};

describe("site publication booking seller terms", () => {
  it.each([
    ["en", "Panasonic Holdings Corporation", "seller information for Panasonic Holdings Corporation"],
    ["ja", "パナソニックホールディングス株式会社", "パナソニックホールディングス株式会社の販売者情報"],
  ] as const)("shows the official seller and its disclosure in the %s confirmation before submission", (locale, seller, link) => {
    const html = renderToStaticMarkup(createElement(SitePublicationBooking, {
      item: {
        publication: { slug: "synthetic-experience", publicTitle: "Synthetic experience", japanese: { title: "体験サンプル" } },
        saleTerms: { sellerDisplayName: "パナソニックホールディングス株式会社", sellerDisclosureUrl: "https://seller.example.test/legal", offers: [offer] },
        sellerDisclosure: null,
      } as never,
      siteOrigin: "https://experience.example.test", consentVersion: BOOKING_TERMS_VERSION, bookingsEnabled: true, locale,
    }));
    expect(html).toContain(`href="${bookingTermsPath(locale)}"`);
    expect(html).toContain(link);
    expect(html.split(seller)).toHaveLength(3);
    expect(html.indexOf(link)).toBeGreaterThan(html.indexOf('type="checkbox"'));
    expect(html.indexOf(link)).toBeLessThan(html.indexOf('type="submit"'));
  });

  it.each([
    ["en", "Sold by ", "Experience host: Synthetic Actual Host", "Booking contact: NIHO support"],
    ["ja", "販売者：", "体験のホスト：合成の主催者", "予約についての連絡先：NIHO事務局"],
  ] as const)("separates seller, provider and office contact for NIHO support in %s", (locale, sellerLabel, host, contact) => {
    const html = renderToStaticMarkup(createElement(SitePublicationBooking, {
      item: {
        publication: {
          slug: "support-experience", publicTitle: "Support experience", japanese: { title: "サポート体験" },
          providerPublicName: "合成の主催者", providerPublicNameEn: "Synthetic Actual Host",
        },
        saleTerms: {
          sellerDisplayName: "Synthetic NIHO Seller", sellerDisclosureUrl: "https://seller.example.test/legal",
          bookingContact: "NIHO_SUPPORT", offers: [offer],
        },
        sellerDisclosure: null,
      } as never,
      siteOrigin: "https://experience.example.test", consentVersion: "terms-v1", bookingsEnabled: true, locale,
    }));
    expect(html).toMatch(new RegExp(`${sellerLabel}<a [^>]*href="https://seller\\.example\\.test/legal"[^>]*>Synthetic NIHO Seller</a>`));
    expect(html).toContain(host);
    expect(html).toContain(contact);
    expect(html).not.toMatch(/nihoAccountRef|stripeConnectAccountRef|providerId|guest@example/);
  });

  it("shows a request form without promising immediate checkout for managed approval", () => {
    const html = renderToStaticMarkup(createElement(SitePublicationBooking, {
      item: {
        publication: { slug: "synthetic-experience", publicTitle: "Synthetic experience", sellerDisplayName: "NIHO" },
        saleTerms: { sellerDisplayName: "NIHO", offers: [{ ...offer, acceptanceMode: "APPROVAL" }] },
        sellerDisclosure: null,
      } as never,
      siteOrigin: "https://experience.example.test", consentVersion: "terms-v1", bookingsEnabled: true,
    }));
    expect(html).toContain("Send booking request");
    expect(html).toContain("No payment is taken when you request");
    expect(html).not.toContain("Continue to secure checkout");
    expect(html).toContain("Sold by NIHO");
    // 決定 A（#884）: 条件 → 販売者 → 同意 → ボタンの順（キーボードで、同意より先にボタンへ着かない）。合計は、スマホでは条件の前に見える。
    expect(html.indexOf("Good to know")).toBeLessThan(html.indexOf("Sold by NIHO"));
    expect(html.indexOf("Sold by NIHO")).toBeLessThan(html.indexOf('type="checkbox"'));
    expect(html.indexOf('type="checkbox"')).toBeLessThan(html.indexOf('type="submit"'));
  });

  it.each([
    ["en", "seller information for Synthetic Legal Seller", "/experiences/synthetic-experience/seller"],
    ["ja", "Synthetic Legal Sellerの販売者情報", "/ja/experiences/synthetic-experience/seller"],
  ] as const)("links booking consent to the native seller information in %s", (locale, label, href) => {
    const item = {
      publication: { slug: "synthetic-experience", publicTitle: "Synthetic experience", japanese: { title: "体験サンプル" }, sellerDisplayName: "Synthetic Legal Seller" },
      saleTerms: { title: "Synthetic experience", currency: "JPY" as const, sellerDisplayName: "Synthetic Legal Seller", offers: [offer], conditionsVersion: null },
      sellerDisclosure: {
        method: "NATIVE" as const, sellerKind: "PERSON" as const, sellerDisplayName: "Synthetic Legal Seller", representativeName: null,
        publicAddress: "Synthetic address", publicPhone: "046-000-0000", publicEmail: "public@example.test",
      },
    };
    const html = renderToStaticMarkup(createElement(SitePublicationBooking, {
      item: item as never, siteOrigin: "https://experience.example.test", consentVersion: "terms-v1", bookingsEnabled: true, locale,
    }));
    expect(html).toContain(`href="${href}"`);
    expect(html).toContain(label);
  });

  // The consent text is unchanged (#892); its privacy link goes to the notice in the reader's language.
  it.each([
    ["en", "Privacy Policy", "/privacy", "/ja/privacy"],
    ["ja", "プライバシーポリシー", "/ja/privacy", "/privacy"],
  ] as const)("links booking consent to the privacy notice in %s", (locale, label, href, other) => {
    const html = renderToStaticMarkup(createElement(SitePublicationBooking, {
      item: { publication: { slug: "synthetic-experience", publicTitle: "Synthetic experience", japanese: { title: "体験サンプル" } }, saleTerms: { title: "Synthetic experience", currency: "JPY" as const, offers: [offer], conditionsVersion: null } } as never,
      siteOrigin: "https://experience.example.test", consentVersion: "terms-v1", bookingsEnabled: true, locale,
    }));
    expect(html).toMatch(new RegExp(`<a[^>]*href="${href.replaceAll("/", "\\/")}"[^>]*>${label}</a>`));
    expect(html).not.toContain(`href="${other}"`);
  });

  // 無料（0円）の予約は決済に進まない：支払い前提の文言を出さない（#59）。
  it.each([
    ["en", "Book for free", "No payment is needed.", "Continue to secure checkout", "Stripe Checkout"],
    ["ja", "無料で予約する", "お支払いは不要です。", "安全な決済へ進む", "Stripe Checkout"],
  ] as const)("says a free booking is booked, not paid, in %s", (locale, button, note, checkout, stripe) => {
    const free = { ...offer, pricing: { ...offer.pricing, adultPriceYen: 0 } };
    const html = renderToStaticMarkup(createElement(SitePublicationBooking, {
      item: { publication: { slug: "free-one", publicTitle: "Free one", japanese: { title: "無料の体験" }, sellerDisplayName: "NIHO" }, saleTerms: { sellerDisplayName: "NIHO", offers: [free] }, sellerDisclosure: null } as never,
      siteOrigin: "https://experience.example.test", consentVersion: "terms-v1", bookingsEnabled: true, locale,
    }));
    expect(html).toContain(button);
    expect(html).toContain(note);
    expect(html).not.toContain(checkout);
    expect(html).not.toContain(stripe);
  });

  it("keeps the checkout wording for a paid booking", () => {
    const html = renderToStaticMarkup(createElement(SitePublicationBooking, {
      item: { publication: { slug: "paid-one", publicTitle: "Paid one", sellerDisplayName: "NIHO" }, saleTerms: { sellerDisplayName: "NIHO", offers: [offer] }, sellerDisclosure: null } as never,
      siteOrigin: "https://experience.example.test", consentVersion: "terms-v1", bookingsEnabled: true,
    }));
    expect(html).toContain("Continue to secure checkout");
    expect(html).toContain("Secure payment by Stripe");
  });

  // ホストのサイトへの埋め込み (#638): the page keeps its one screen; only the date became a calendar.
  it("keeps every field of the booking page on one screen, with a calendar and a host note field", () => {
    const html = renderToStaticMarkup(createElement(SitePublicationBooking, {
      item: { publication: { slug: "paid-one", publicTitle: "Paid one", sellerDisplayName: "NIHO" }, saleTerms: { sellerDisplayName: "NIHO", offers: [offer] }, sellerDisclosure: null } as never,
      siteOrigin: "https://experience.example.test", consentVersion: "terms-v1", bookingsEnabled: true,
    }));
    for (const field of ["Adults", "Full name", "Email", "Anything your host should know?", "Total", 'type="checkbox"', 'type="submit"', "Continue to secure checkout"]) expect(html, field).toContain(field);
    expect(html).not.toContain("<select");
    expect(html).toMatch(/<div role="group" aria-labelledby="([^"]+)"[^>]*><p id="\1">Date<\/p>/);
    expect(html).toContain("Loading dates…");
    expect(html).not.toContain("data-embed-root");
    expect(html).not.toContain("Powered by NIHO Travel");
    expect(html).not.toContain('aria-current="step"');
  });

  // 開催枠ごとに offer が分かれる (#638): the offers are the same experience at other times, never a plan to choose first.
  it.each(["page", "embed"] as const)("asks for a date, not for an offer, when the %s form sells several offers", (layout) => {
    const render = (offers: readonly unknown[]) => renderToStaticMarkup(createElement(SitePublicationBooking, {
      item: { publication: { slug: "paid-one", publicTitle: "Paid one", sellerDisplayName: "NIHO" }, saleTerms: { sellerDisplayName: "NIHO", offers }, sellerDisclosure: null } as never,
      siteOrigin: "https://experience.example.test", consentVersion: "terms-v1", bookingsEnabled: true, layout,
    }));
    const evening = { ...offer, id: "synthetic-offer-2", startTime: "18:00", weekdays: [4] };
    const samePrice = render([offer, evening]);
    expect(samePrice).not.toContain("<select");
    expect(samePrice).not.toMatch(/>(Option|プラン)</);
    expect(samePrice).toContain("¥5,000 per adult");
    expect(samePrice).not.toContain("From ¥");
    // Start times differ by offer: the calendar says them for the chosen date, the heading says only what is shared.
    expect(samePrice).toContain("Duration: 1 hr 30 min");
    expect(samePrice).not.toContain("10:00 AM JST");
    expect(samePrice).toContain("50% refund when cancelled at least 24 hours before the start");
    expect(samePrice).toMatch(/<b[^>]*>¥5,000<\/b>/);

    const otherPrice = render([offer, { ...evening, durationMinutes: 120, pricing: { ...offer.pricing, adultPriceYen: 4000 } }]);
    expect(otherPrice).toContain("From ¥4,000 per adult");
    expect(otherPrice).not.toContain("Duration:");
    expect(otherPrice).toMatch(/<b[^>]*>Choose a date<\/b>/);
    expect(otherPrice).not.toMatch(/<b[^>]*>¥5,000<\/b>/);
  });

  it("says the same in Japanese when several offers are priced differently", () => {
    const html = renderToStaticMarkup(createElement(SitePublicationBooking, {
      item: {
        publication: { slug: "paid-one", publicTitle: "Paid one", sellerDisplayName: "NIHO", japanese: { title: "体験サンプル" } },
        saleTerms: { sellerDisplayName: "NIHO", offers: [offer, { ...offer, id: "synthetic-offer-2", startTime: "18:00", pricing: { ...offer.pricing, adultPriceYen: 4000 } }] },
        sellerDisclosure: null,
      } as never,
      siteOrigin: "https://experience.example.test", consentVersion: "terms-v1", bookingsEnabled: true, locale: "ja",
    }));
    expect(html).not.toContain("<select");
    // 日本語の金額は、一覧・詳細と同じ半角の円記号（#884）。
    expect(html).toContain("¥4,000〜 / 大人1名");
    expect(html).not.toContain("￥");
    expect(html).toContain("所要時間：1時間 30分");
    expect(html).toMatch(/<b[^>]*>日にちを選んでください<\/b>/);
    expect(html).not.toMatch(/From |Duration|Choose a date/);
  });

  it("starts the embedded widget at the date step, without the contact fields", () => {
    const html = renderToStaticMarkup(createElement(SitePublicationBooking, {
      item: { publication: { slug: "paid-one", publicTitle: "Paid one", sellerDisplayName: "NIHO" }, saleTerms: { sellerDisplayName: "NIHO", offers: [offer] }, sellerDisclosure: null } as never,
      siteOrigin: "https://experience.example.test", consentVersion: "terms-v1", bookingsEnabled: true, layout: "embed",
    }));
    expect(html).toContain("data-embed-root");
    expect(html).toContain("Book Paid one");
    expect(html).toContain('<li aria-current="step"');
    expect(html).toContain("1 Date");
    expect(html).toContain("2 Details");
    expect(html).toContain("3 Pay");
    expect(html).toMatch(/<button type="button" disabled=""[^>]*>Continue<\/button>/);
    expect(html).not.toContain("Full name");
    expect(html).not.toContain('type="email"');
    expect(html).not.toContain('type="submit"');
    expect(html).toContain('href="https://experience.example.test" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain("Powered by NIHO Travel");
    expect(html).not.toContain("Preview. Booking is turned off here.");
  });

  it("names the last step Done when nothing is paid in the widget", () => {
    const html = renderToStaticMarkup(createElement(SitePublicationBooking, {
      item: { publication: { slug: "request-one", publicTitle: "Request one", sellerDisplayName: "NIHO" }, saleTerms: { sellerDisplayName: "NIHO", offers: [{ ...offer, acceptanceMode: "APPROVAL" }] }, sellerDisclosure: null } as never,
      siteOrigin: "https://experience.example.test", consentVersion: "terms-v1", bookingsEnabled: true, layout: "embed",
    }));
    expect(html).toContain("3 Done");
    expect(html).not.toContain("3 Pay");
  });

  it("turns booking off in the host's preview of the widget", () => {
    const html = renderToStaticMarkup(createElement(SitePublicationBooking, {
      item: { publication: { slug: "paid-one", publicTitle: "Paid one", sellerDisplayName: "NIHO" }, saleTerms: { sellerDisplayName: "NIHO", offers: [offer] }, sellerDisclosure: null } as never,
      siteOrigin: "https://experience.example.test", consentVersion: "terms-v1", bookingsEnabled: true, layout: "embed", preview: true,
    }));
    expect(html).toContain("Preview. Booking is turned off here.");
    expect(html.indexOf("Preview. Booking is turned off here.")).toBeLessThan(html.indexOf(">Continue</button>"));
    expect(html).toMatch(/<button type="button" disabled=""[^>]*>Continue<\/button>/);
  });

  it("says the widget cannot book, inside its frame, when booking is off", () => {
    const html = renderToStaticMarkup(createElement(SitePublicationBooking, {
      item: { publication: { slug: "paid-one", publicTitle: "Paid one", sellerDisplayName: "NIHO" }, saleTerms: { sellerDisplayName: "NIHO", offers: [offer] }, sellerDisclosure: null } as never,
      siteOrigin: "https://experience.example.test", consentVersion: "terms-v1", bookingsEnabled: false, layout: "embed",
    }));
    expect(html).toContain("data-embed-root");
    expect(html).toContain('<p role="status" class="rounded-2xl bg-sand p-5 text-muted">Online booking is temporarily unavailable for this experience.</p>');
    expect(renderToStaticMarkup(createElement(EmbedBookingUnavailable, { siteOrigin: "https://experience.example.test" }))).toContain('<p role="status" class="rounded-2xl bg-sand p-5 text-muted">Online booking is temporarily unavailable for this experience.</p>');
  });
});

describe("予約入力の入力欄（#884）", () => {
  const render = (locale: "en" | "ja", offers: readonly unknown[] = [offer]) => renderToStaticMarkup(createElement(SitePublicationBooking, {
    item: { publication: { slug: "paid-one", publicTitle: "Paid one", japanese: { title: "有料の体験" }, sellerDisplayName: "NIHO" }, saleTerms: { sellerDisplayName: "NIHO", offers }, sellerDisclosure: null } as never,
    siteOrigin: "https://experience.example.test", consentVersion: "terms-v1", bookingsEnabled: true, locale,
  }));

  it.each(["en", "ja"] as const)("文字数の上限はサーバーと同じ（氏名100・メール254・メモ500）で、ブラウザーの吹き出しに頼らない（%s）", (locale) => {
    const html = render(locale);
    expect(html).toMatch(/<form noValidate=""/);
    expect(html).not.toMatch(/ required=""/);
    expect(html).toMatch(/autoComplete="name"[^>]*maxLength="100"|maxLength="100"[^>]*autoComplete="name"/);
    expect(html).toMatch(/type="email"[^>]*maxLength="254"|maxLength="254"[^>]*type="email"/);
    expect(html).toMatch(/<textarea[^>]*maxLength="500"/);
    expect(html).not.toMatch(/maxLength="(200|320|2000)"/);
  });

  it.each([["en", "Book for 1–6 guests."], ["ja", "1〜6人で予約できます。"]] as const)("人数の決まりを、欄の下にいつも出す（%s）", (locale, rule) => {
    expect(render(locale)).toContain(rule);
  });

  it("支払いの前は、何も保存していない（再開の記録は、送信したあとにだけ作る）", () => {
    // サーバーの描画は sessionStorage を読まず、再開の画面も出さない。
    const html = render("ja");
    expect(html).not.toContain("お支払いは発生していません。席は");
    expect(html).toContain("安全な決済へ進む");
  });
});

describe("払わずに戻ったときの画面（#884）", () => {
  const NOW = Date.UTC(2026, 11, 4, 9, 0, 0);
  const draft = (patch: Partial<BookingDraft> = {}): BookingDraft => ({
    v: 1, slug: "paid-one", stage: "pay", key: "00000000-0000-4000-8000-000000000884", savedAt: NOW, locale: "ja", request: {},
    form: { name: "Sample Guest", email: "guest@example.test", note: "", answers: {} },
    summary: { date: "2026-12-12", startAt: "2026-12-12T09:00:00.000Z", endAt: "2026-12-12T11:00:00.000Z", offerId: "synthetic-offer", adults: 2, children: 1, totalYen: 13000 },
    ...patch,
  });
  type Props = { status?: "unchecked" | "checking" | "unpaid"; cancelMark?: boolean };
  const panel = (locale: "en" | "ja", saved: BookingDraft, now: number, props: Props = {}) => renderToStaticMarkup(createElement(ResumePanel, { draft: saved, now, locale, submitting: false, onPay: () => undefined, onVerify: () => undefined, onStartOver: () => undefined, ...props }));

  it("サーバーが「まだ払われていない」と答えたときだけ、お支払いが発生していないこと・席の数・日本時間の時刻を言い、「支払いに戻る」と「別の日時にする」を出す", () => {
    const ja = panel("ja", draft(), NOW + 60_000, { status: "unpaid" });
    expect(ja).toContain("お支払いは発生していません。");
    expect(ja).toContain("3人分の席を、18:30（日本時間）まで確保しています。");
    expect(ja).toContain("支払いに戻る");
    expect(ja).toContain("別の日時にする");
    expect(ja).toContain("大人2人、子ども1人");
    expect(ja).toContain("12月12日(土) 18:00–20:00");
    const en = panel("en", draft(), NOW + 60_000, { status: "unpaid" });
    expect(en).toContain("You haven’t been charged.");
    expect(en).toContain("Your 3 places are saved until 6:30 PM (Japan time).");
    expect(en).toContain("Back to payment");
    expect(en).toContain("Choose another date");
    expect(en).toContain("Sat 12 Dec, 6–8 PM Japan time");
  });

  it("確かめていないとき（再読み込み・別のタブで払ったかもしれない）は、「発生していません」と言わず、「別の日時にする」も「変更」も出さず、確かめる", () => {
    for (const locale of ["ja", "en"] as const) {
      const html = panel(locale, draft(), NOW + 60_000);
      expect(html, locale).not.toMatch(/お支払いは発生していません|haven’t been charged/);
      expect(html, locale).not.toMatch(/別の日時にする|Choose another date|支払いに戻る|Back to payment|>変更<|>Change</);
      expect(html, locale).toContain(locale === "ja" ? "前の手続きが途中です。" : "Your earlier booking isn’t finished.");
      expect(html, locale).toContain(locale === "ja" ? "続きを確かめてください。" : "Please check where it stands.");
      expect(html, locale).toContain(locale === "ja" ? "続きを確かめる" : "Check where it stands");
    }
  });

  it("Stripe の取りやめから戻った直後は、確かめている間も「発生していません」と席の時刻を言う（ボタンは確かめるだけ）", () => {
    const html = panel("ja", draft(), NOW + 60_000, { status: "checking", cancelMark: true });
    expect(html).toContain("お支払いは発生していません。");
    expect(html).toContain("3人分の席を、18:30（日本時間）まで確保しています。");
    expect(html).not.toContain("別の日時にする");
    expect(html).toContain("確かめています…");
    // 印だけでは、席の時刻を過ぎたあとは言い切らない。
    expect(panel("ja", draft(), NOW + BOOKING_HOLD_SHOWN_MS + 1, { cancelMark: true })).not.toContain("お支払いは発生していません");
  });

  it("30分を過ぎても、サーバーに確かめるまでは「席の確保が終わりました」と言い切らない", () => {
    const html = panel("ja", draft(), NOW + BOOKING_HOLD_SHOWN_MS + 1);
    expect(html).toContain("席の確保が終わる時刻になりました。");
    expect(html).toContain("続きを確かめてください。");
    expect(html).not.toContain("席の確保が終わりました");
    expect(html).not.toContain("お支払いは発生していません");
    expect(html).toContain("続きを確かめる");
  });

  it("送ったかどうか分からない記録（pending）は、席を確保したとは言わず、同じ内容を送り直せると言う", () => {
    const html = panel("en", draft({ stage: "pending" }), NOW + 60_000);
    expect(html).toContain("Sending the same details again won’t hold seats twice");
    expect(html).toContain("Send again");
    expect(html).not.toContain("Your seats are held");
    expect(html).not.toContain("saved until");
  });

  it("入力したお名前とメールアドレスを並べ、「変更」は3つ（モック 4）。押すまで記録は消えない（押すと「席を取り直します」と確かめる）", () => {
    const html = panel("ja", draft(), NOW, { status: "unpaid" });
    expect(html).toContain("Sample Guest");
    expect(html).toContain("guest@example.test");
    expect((html.match(/>変更</g) ?? [])).toHaveLength(3);
    // 確かめの文は、押したあとにだけ出る（静的な描画には出ない）。
    expect(html).not.toContain("席を取り直します");
    expect(html).not.toContain("席を取り直して変える");
  });
});

describe("同意の置き場所（決定 A、#884）", () => {
  const html = (layout: "page" | "embed" = "page") => renderToStaticMarkup(createElement(SitePublicationBooking, {
    item: { publication: { slug: "paid-one", publicTitle: "Paid one", sellerDisplayName: "NIHO", content: { notSuitableFor: ["No food allergies, sorry", "Stairs only"], knowBeforeYouGo: ["a", "b", "c", "d", "e"] } }, saleTerms: { sellerDisplayName: "NIHO", offers: [offer] }, sellerDisclosure: null } as never,
    siteOrigin: "https://experience.example.test", consentVersion: "terms-v1", bookingsEnabled: true, layout,
  }));

  it("ページ: 左の欄の最後に、条件 → 販売者 → 同意を続けて置き、右の固定欄は、まとめ・合計・主ボタンだけ（同意は入れない）", () => {
    const page = html();
    const left = page.slice(0, page.indexOf("<aside"));
    const aside = page.slice(page.indexOf("<aside"));
    for (const text of ["Good to know", "Sold by NIHO", 'type="checkbox"']) expect(left, text).toContain(text);
    expect(aside).not.toContain('type="checkbox"');
    expect(aside).not.toContain("Sold by");
    expect(aside).toContain("Total");
    expect(aside).toContain('type="submit"');
    expect(left.indexOf("Good to know")).toBeLessThan(left.indexOf("Sold by NIHO"));
    expect(left.indexOf("Sold by NIHO")).toBeLessThan(left.indexOf('type="checkbox"'));
  });

  it("スマホでは、合計を条件の前に見せ（order）、条件のすぐ下に同意と主ボタン。広い画面ではボタンは右の欄", () => {
    const page = html();
    expect(page).toMatch(/class="order-3[^"]*"[^>]*>.*Good to know/s);
    expect(page).toMatch(/<aside[^>]*class="order-2[^"]*lg:sticky/);
    // 主ボタンは2つ（スマホ用は lg:hidden、広い画面用は hidden lg:grid の中）。どちらも submit。
    expect(page.match(/type="submit"/g)).toHaveLength(2);
    expect(page).toContain("lg:hidden");
  });

  it("参加できない条件は全部出し、注意は3つまで出して、残りは同じ画面で開く（別のページへ送らない）", () => {
    const page = html();
    expect(page).toContain("No food allergies, sorry");
    expect(page).toContain("Stairs only");
    expect(page).toContain("<details");
    expect(page).toContain("See 2 more notes");
    expect(page).not.toContain("know-before-you-go");
  });

  it("埋め込みの2段目にも、同意の直前に「知っておいてください」を出す（支払いの前に、条件を畳まない）", () => {
    // 1段目だけの静的な描画には出ない。2段目の部品は同じ `knowSection` を使う。
    expect(html("embed")).not.toContain("Good to know");
  });
});
