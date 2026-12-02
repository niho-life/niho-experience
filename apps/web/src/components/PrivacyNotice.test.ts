import { createElement, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** The privacy notice, in English at /privacy (#285) and in Japanese at /ja/privacy (#892). Synthetic settings only. */
const SITE = "https://experience.example";
const baseConfig = () => ({
  siteUrl: SITE, privacyPolicyUrl: "", groupInquiryEnabled: false, nihoSupportSalesEnabled: false, travelerAccountsEnabled: false,
  personMessagesEnabled: false, japaneseSiteEnabled: false, peoplePagesEnabled: false, hostConsoleEnabled: false, hostSelfRegistrationEnabled: false,
  hostTeamInvitationsEnabled: false, resourceGoogleEnabled: false, googleBusySyncEnabled: false, googleBookingEventsEnabled: false,
  hostNotificationSettingsEnabled: false, translationEnabled: false, hostArticleLinksEnabled: false, nihoWriterEnabled: false,
});
const state = vi.hoisted(() => ({ config: {} as Record<string, unknown>, ga4MeasurementId: null as string | null, reviewsOpen: false }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ get config() { return state.config; } }));
vi.mock("@/lib/public-site-analytics", () => ({ getPublicSiteAnalyticsSettings: async () => ({ ga4MeasurementId: state.ga4MeasurementId, searchConsoleVerification: null }) }));
vi.mock("@/lib/experience/guest-review-http", () => ({ reviewWritingEnabled: () => state.reviewsOpen }));
// The hreflang rules themselves are tested in locale-metadata.test.ts; here the pages only have to ask for the right pair.
vi.mock("@/lib/locale-metadata", () => ({
  englishAlternates: async (path: string, indexable: boolean) => ({ canonical: `https://experience.example${path}`, asked: { path, indexable } }),
  japaneseSiteOwnedAlternates: async (path: string) => ({ canonical: `https://experience.example${path}`, asked: { path } }),
}));

import JapanesePrivacyPage, { generateMetadata as japaneseMetadata } from "@/app/(ja)/ja/privacy/page";
import PrivacyPage, { generateMetadata } from "@/app/(site)/privacy/page";
import { PrivacyNotice, type PrivacySettings } from "./PrivacyNotice";

const POLICY = "https://policy.example/legal/privacy";
const HOST_ALL = { registration: true, team: true, calendar: true, push: true, translation: true, writers: true, leaving: true } as const;
/** Every optional feature on. */
const ALL: Partial<PrivacySettings> = { analytics: true, trafficCounts: true, inquiry: true, twoSalesPlans: true, reviews: true, travelerAccounts: true, people: true, host: HOST_ALL };

const html = (locale: "en" | "ja", settings: Partial<PrivacySettings> = {}) => renderToStaticMarkup(createElement(PrivacyNotice, { policyUrl: "", locale, ...settings }));
// Block ends become a space; inline tags vanish, so 「<b>ホスト：</b>お名前」 reads as the page does.
const text = (markup: string) => markup.replace(/<\/(?:p|li|h[1-6]|div|section|ol|ul|nav)>/g, " ").replace(/<[^>]+>/g, "").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ");
const headings = (markup: string) => [...markup.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map((match) => match[1]);
const sectionIds = (markup: string) => [...markup.matchAll(/<section aria-labelledby="(privacy-[a-z]+)"/g)].map((match) => match[1]);
const tocIds = (markup: string) => [...(/<nav[\s\S]*?<\/nav>/.exec(markup)?.[0] ?? "").matchAll(/href="#(privacy-[a-z]+)"/g)].map((match) => match[1]);

beforeEach(() => {
  state.config = baseConfig();
  state.ga4MeasurementId = null;
  state.reviewsOpen = false;
});

describe("the notice, one component for both languages (#658, #892)", () => {
  it("has the same sections in the same order in English and Japanese, whatever is switched on", () => {
    const cases: Partial<PrivacySettings>[] = [
      {}, ALL,
      { analytics: true }, { trafficCounts: true }, { analytics: true, trafficCounts: true }, { inquiry: true }, { twoSalesPlans: true }, { reviews: true }, { travelerAccounts: true }, { people: true },
      { host: { ...HOST_ALL, writers: false } }, { host: { registration: false, team: false, calendar: false, push: false, translation: false, writers: false, leaving: false } },
      { host: { registration: false, team: false, calendar: false, push: false, translation: false, writers: true, leaving: false } },
    ];
    for (const settings of cases) {
      const en = html("en", settings);
      const ja = html("ja", settings);
      expect(sectionIds(ja)).toEqual(sectionIds(en));
      expect(headings(ja)).toHaveLength(headings(en).length);
      expect(tocIds(en)).toEqual(sectionIds(en));
      expect(tocIds(ja)).toEqual(sectionIds(ja));
    }
  });

  it("has one headed section for each thing a traveler wants to know, in both languages", () => {
    const en = html("en");
    expect(en).toMatch(/<h1[^>]*>Privacy<\/h1>/);
    expect(headings(en)).toEqual(["What we keep", "If you booked through a partner site", "Why we use it", "Who sees or handles it", "Sending details to other countries", "How long we keep it", "Cookies", "Questions or requests"]);
    const ja = html("ja");
    expect(ja).toMatch(/<h1[^>]*>プライバシー<\/h1>/);
    expect(headings(ja)).toEqual(["集めるもの", "パートナーサイトから予約したとき", "使い道", "だれが見る・扱うか", "外国への提供", "保存する期間", "クッキー", "質問・請求の窓口"]);
    expect(sectionIds(en)).toHaveLength(8);
    expect(sectionIds(ja)).toHaveLength(8);
  });

  it("starts with a table of contents that jumps to every section", () => {
    for (const locale of ["en", "ja"] as const) {
      const markup = html(locale, ALL);
      const toc = /<nav[^>]*aria-label="([^"]+)"/.exec(markup);
      expect(toc?.[1]).toBe(locale === "ja" ? "このページの内容" : "On this page");
      // Before the first section, so a reader sees it without scrolling past anything.
      expect(markup.indexOf("<nav")).toBeLessThan(markup.indexOf("<section"));
      expect(tocIds(markup)).toEqual(sectionIds(markup));
      // Each link's text is the section's own heading.
      const links = [...(/<nav[\s\S]*?<\/nav>/.exec(markup)?.[0] ?? "").matchAll(/<a href="#privacy-[a-z]+"[^>]*>([^<]+)<\/a>/g)].map((match) => match[1]);
      expect(links).toEqual(headings(markup));
    }
  });

  it("leaves no placeholder in what is published: no 要確認, no brackets for the owner, no “[To confirm]”", () => {
    for (const locale of ["en", "ja"] as const) {
      for (const settings of [{}, ALL] as Partial<PrivacySettings>[]) {
        const words = text(html(locale, { ...settings, policyUrl: POLICY }));
        expect(words).not.toMatch(/要確認|〔|〕|\[(?:to confirm|tbd|todo)|\(to confirm\)|\bTBD\b|\bTODO\b|\bXXX\b/i);
      }
    }
  });

  it("names no legal article, country system or server location, and no postal code (owner decision 2026-12-02)", () => {
    for (const locale of ["en", "ja"] as const) {
      const words = text(html(locale, ALL));
      expect(words).not.toMatch(/28条|第三者提供|委託|個人情報保護法|asia-northeast1|〒|\b24[78]-?\d{4}\b/);
    }
  });
});

describe("the Japanese notice says what the code does (#892)", () => {
  it("lists what is kept, with the phone number as optional and the four campaign tags and the Do Not Track exception", () => {
    const words = text(html("ja"));
    expect(words).toContain("お名前、メールアドレス、電話番号（入力したときだけ）、ホストへのメモ、申込時の質問への答え、予約の内容（日にち・人数・金額）、表示していた言語、同意した規約の版、ホストとのメッセージ");
    expect(words).toContain("utm_source・utm_medium・utm_campaign・utm_content");
    expect(words).toContain("ブラウザーの「トラッキングしない」設定がオンのときは、保存しません");
    expect(words).toContain("そのサイトのアドレス（見ていたページのアドレスではありません）を保存します");
    expect(words).toContain("質問の種類（子ども・食事・行き方・言葉・そのほか）");
  });

  it("calls the partner sites 'some partner sites', names none, and says who sees the details", () => {
    const words = text(html("ja"));
    expect(words).toContain("一部のパートナーサイトは、予約の情報を私たちに送ります");
    expect(words).toContain("お名前、人数、メールアドレス、電話番号、言語、メモ、予約番号を受け取ります");
    expect(words).toContain("ホストのオーナーと、担当のスタッフは、メールアドレス、電話番号、メモも見ます");
    for (const name of ["Airbnb", "GetYourGuide", "Viator", "Jalan", "じゃらん"]) expect(words).not.toContain(name);
    expect(text(html("en"))).not.toMatch(/Airbnb|GetYourGuide|Viator|Jalan/);
    expect(text(html("en"))).toContain("Some of our partner sites send us your booking");
  });

  it("says who sees or handles it: the host, Stripe, the mail provider, Anthropic, the office, Mapbox, YouTube", () => {
    const words = text(html("ja", { reviews: true, inquiry: true }));
    expect(words).toContain("ホスト：お名前、人数、言語、メモ、答え、メッセージを見ます。メールアドレスは見ません。電話番号を入力したときは、その日のホストの画面にだけ出ます");
    expect(words).toContain("カード番号は Stripe のページで入力するため、こちらには届きません");
    expect(words).toContain("Stripe には、メールアドレス、体験名、金額、予約番号を渡します（お名前は渡しません）");
    // The mail provider is not named; the kinds of mail are.
    expect(words).toContain("メールの送信事業者：");
    expect(words).not.toContain("Google Workspace");
    expect(words).toContain("予約ページのリンク、ホストの返信の知らせ、取消・返金の知らせ、前日の集合場所の案内、レビューのお願い、問い合わせを受け付けたお知らせ");
    expect(words).toContain("英語で書かれたあなたのメッセージの文章を、ホストのために日本語へ翻訳する目的で受け取ります");
    expect(words).toContain("ホストが頼んだときは、レビューの文章も翻訳のために受け取ります");
    expect(words).toContain("お名前、メールアドレス、予約の内容は送りません");
    expect(words).toContain("NIHO の事務局：助けが必要なときや、お支払い・返金・取消の確認が要るときに、予約を開きます");
    expect(words).toContain("体験のページに地図が出るとき、あなたのブラウザーが Mapbox に直接つながります");
    expect(words).toContain("動画の再生ボタンを押したときだけ、あなたのブラウザーが YouTube（プライバシー強化モード）に要求を送ります");
    expect(words).toContain("このサイトは Cloudflare を通して届き、Google Cloud で動いています");
  });

  it("leaves the review request and the inquiry receipt out of the mail kinds while those features are off", () => {
    const words = text(html("ja"));
    expect(words).toContain("予約ページのリンク、ホストの返信の知らせ、取消・返金の知らせ、前日の集合場所の案内です");
    expect(words).not.toContain("レビューのお願い");
    expect(words).not.toContain("翻訳のために受け取ります。お名前");
    expect(text(html("en"))).toContain("the link to your booking page, notices of the host’s replies, notices of cancellations and refunds and the meeting-place guide the day before");
  });

  it("says in one sentence that details go to companies abroad, with no article, country system or server location", () => {
    expect(text(html("ja"))).toContain("Stripe・Anthropic・Google・Mapbox など、アメリカ合衆国などの外国の事業者に、上に書いた情報を渡します");
    expect(text(html("en"))).toContain("We pass the details described above to companies in other countries, such as the United States, including Stripe, Anthropic, Google and Mapbox.");
  });

  it("states the periods the code uses: a year after the experience, not two", () => {
    const words = text(html("ja", { inquiry: true, reviews: true, travelerAccounts: true }));
    expect(words).toContain("ホストとのメッセージは、体験の1年後に消します。取り消した予約は、取消の1年後に消します");
    expect(words).toContain("予約の日にち・人数・金額は、お名前などを付けずに残します");
    expect(words).toContain("支払いの確認、返金、取消の相談が続いているときは、終わるまで残します");
    expect(words).toContain("予約前の質問は、最後のメッセージの1年後に消します");
    expect(words).toContain("パートナーサイトから受け取った情報は、体験の1年後（取り消した予約は、取消の1年後）に消します");
    expect(words).not.toMatch(/2年|二年|730|two years/);
    expect(text(html("en", { ...ALL, trafficCounts: false }))).not.toMatch(/2 years|two years|730/);
    // The one two-year period is the daily counts of our own visit counts (#945): numbers with nothing about a person (said twice: in the
    // visit counts and in how long we keep it).
    expect(text(html("en", ALL)).match(/two years/g)).toEqual(["two years", "two years"]);
    expect(text(html("en", ALL))).toContain("The daily counts, which hold nothing about a person, are kept for two years.");
    expect(text(html("en", ALL))).toContain("the daily counts are kept for two years");
  });

  it("says how inquiries are really deleted: a year after done, by hand, once a month", () => {
    const ja = text(html("ja", { inquiry: true }));
    expect(ja).toContain("問い合わせは、対応が終わった（「完了」にした）1年後に消します。事務局が月に1回、手で確かめて消します。ご本人からの削除のお願いには、すぐ手で消します");
    const en = text(html("en", { inquiry: true }));
    expect(en).toContain("An inquiry is deleted one year after we mark it done. The office checks once a month and deletes them by hand; if you ask us to delete yours, we do it right away.");
    // The receipt goes to the office too, and the entry and three campaign tags are kept.
    expect(en).toContain("the same email goes to the NIHO office");
    expect(ja).toContain("同じ内容は、事務局にも届きます");
    expect(ja).toContain("utm_source・utm_medium・utm_campaign）が付いていたときは");
    expect(html("en")).not.toContain("privacy-inquiry");
    expect(html("ja")).not.toContain("privacy-inquiry");
  });

  it("describes the booking-page cookie, and says the Japanese pages set no analytics cookie", () => {
    const words = text(html("ja"));
    expect(words).toContain("予約ページは、予約ごとに1つ、必須のクッキーを使います");
    expect(words).toContain("メールのリンクを開いたあとに付き、その予約だけを開いたままにします");
    expect(words).toContain("（HttpOnly）");
    expect(words).toContain("最長で体験の30日後まで続き");
    expect(words).toContain("日本語のページ（/ja）では、アクセス計測のクッキーを使いません");
    expect(text(html("en"))).toContain("one strictly necessary cookie for each booking");
    expect(text(html("en"))).toContain("It is set after you open the link in your booking email");
  });

  it("points a question about a booking to the booking email or the help page, in the reader's language", () => {
    expect(html("ja")).toMatch(/<a[^>]*href="\/ja\/help"[^>]*>予約のヘルプ<\/a>/);
    expect(text(html("ja"))).toContain("予約についてなら、予約のメールに返信するか、予約のヘルプからもご連絡いただけます");
    expect(html("en")).toMatch(/<a[^>]*href="\/help"[^>]*>Booking help<\/a>/);
    expect(text(html("en"))).toContain("About a booking, you can also reply to any booking email");
  });
});

describe("the business and the contact (owner decision 2026-12-02, #892)", () => {
  const contact = (markup: string) => /<section aria-labelledby="privacy-contact"[\s\S]*?<\/section>/.exec(markup)?.[0] ?? "";
  /** The position of each phrase in the text: ascending means the phrases come in that order. */
  const positions = (words: string, phrases: string[]) => phrases.map((phrase) => words.indexOf(phrase));
  const ascending = (numbers: number[]) => numbers.every((value, index) => value >= 0 && (index === 0 || value > numbers[index - 1]!));

  it("names the business, its address, the person in charge and the contact, in the same order in both languages", () => {
    const ja = text(contact(html("ja")));
    expect(ja).toContain("個人情報を取り扱う事業者：NIHO株式会社");
    expect(ja).toContain("所在地：神奈川県鎌倉市御成町11-12 2F");
    expect(ja).toContain("責任者：高浜拓也");
    expect(ja).toContain("窓口：info@niho.life（情報についての質問、訂正・削除・開示のお願い）");
    expect(ascending(positions(ja, ["個人情報を取り扱う事業者", "所在地", "責任者", "窓口：", "予約についてなら"]))).toBe(true);
    const en = text(contact(html("en")));
    expect(en).toContain("Business that handles your details: NIHO株式会社");
    expect(en).toContain("Address: 2F, 11-12 Onarimachi, Kamakura, Kanagawa, Japan");
    expect(en).toContain("Person in charge: Takuya Takahama");
    expect(en).toContain("Contact: info@niho.life (questions about your details, and requests to correct, delete or disclose them)");
    // The same four lines in the same order, ahead of the line about a booking.
    expect(ascending(positions(en, ["Business that handles", "Address:", "Person in charge:", "Contact:", "About a booking"]))).toBe(true);
  });

  it("keeps the company's name Japanese on the English page (lang=ja), with no English name", () => {
    expect(contact(html("en"))).toMatch(/<span lang="ja"[^>]*>NIHO株式会社<\/span>/);
    expect(text(html("en", ALL))).not.toMatch(/NIHO (?:Inc|Co|Corporation|Ltd|K\.K)/i);
    expect(contact(html("ja"))).not.toContain('lang="ja"');
    expect(contact(html("ja"))).toContain("NIHO株式会社</span>");
  });

  it("links the contact address as mailto, here and in every other 'contact us'", () => {
    for (const locale of ["en", "ja"] as const) {
      const markup = html(locale, ALL);
      expect(contact(markup)).toMatch(/<a[^>]*href="mailto:info@niho\.life"[^>]*>info@niho\.life<\/a>/);
      // The review, account, host questions and writer lines all name the same address (a host deletes in the host screens, #942).
      expect([...markup.matchAll(/href="mailto:([^"]+)"/g)].map((match) => match[1])).toEqual(Array(5).fill("info@niho.life"));
      expect(markup).not.toMatch(/href="mailto:(?!info@niho\.life")/);
    }
    expect(text(html("ja", { travelerAccounts: true }))).toContain("消したいときは、このページの最後の窓口（info@niho.life）へご連絡ください");
    expect(text(html("en", { travelerAccounts: true }))).toContain("contact us at the address at the end of this page (info@niho.life)");
    expect(text(html("ja", { reviews: true }))).toContain("お願いは、このページの最後の窓口（info@niho.life）へどうぞ");
    expect(text(html("ja", { host: HOST_ALL }))).toContain("お願いは、このページの最後の窓口（info@niho.life）へご連絡ください");
    expect(text(html("ja", { host: HOST_ALL }))).not.toContain("下の窓口");
    expect(text(html("en", { host: HOST_ALL }))).not.toContain("as described below");
  });
});

describe("the English notice, as the code does it", () => {
  it("says what is kept, who handles it, and for how long", () => {
    const words = text(html("en"));
    expect(words).toContain("your name, your email address, your phone number if you give one, your note to the host, your answers to the booking questions");
    expect(words).toContain("utm_source, utm_medium, utm_campaign and utm_content");
    expect(words).toContain("unless your browser sends a Do Not Track signal");
    expect(words).toContain("If you booked from a booking form on a host’s own website, we keep that website’s address (not the page you were on).");
    expect(words).toContain("the kind of question (children, food, getting there, language or other)");
    expect(words).toContain("The host never sees your email address.");
    expect(words).toContain("phone number, if you gave one, appears only on the host’s page for your date");
    expect(words).toContain("we never see them");
    expect(words).toContain("We pass Stripe your email address, the experience name, the amount and the booking number (not your name)");
    expect(words).toContain("Our email provider");
    expect(words).toContain("When translation is used");
    expect(words).toContain("Anthropic");
    expect(words).toContain("written in English, to translate them into Japanese for the host");
    expect(words).toContain("not your name, email address or booking details");
    expect(words).toContain("deleted one year after the experience");
    expect(words).toContain("For a cancelled booking, that is one year after the cancellation");
    expect(words).toContain("a payment review, a refund or a cancellation request is still open, we keep them until it is settled");
    expect(words).toContain("Questions you ask before booking are deleted one year after the last message");
    expect(words).toContain("(HttpOnly)");
    expect(words).toContain("30 days after the experience");
  });

  it("explains default visit counts, the data sent, and how to turn them off (#70), only while the GA4 tag can load", () => {
    expect(text(html("en"))).not.toContain("Google Analytics");
    expect(html("en")).not.toContain("privacy-analytics");
    const markup = html("en", { analytics: true });
    const words = text(markup);
    expect(words).toContain("We use Google Analytics (Google LLC) by default to count visits to selected public pages.");
    expect(words).toContain("public page path, permitted campaign tags, a general page title, the origin of the site you came from, a pseudonymous browser identifier and session details from the first-party analytics cookie, and browser and device details");
    expect(words).toContain("standard events such as first_visit and session_start for visit and session counts");
    expect(words).toContain("Google receives the IP address used to make the connection and says it does not log or store IP addresses");
    expect(words).toContain("We do not send your name, email address, messages, booking details or payment information");
    expect(words).toContain("You can turn analytics off using the setting below; after you do, the tag is disabled and no analytics is sent");
    expect(words).toContain("do not configure custom booking or funnel events");
    expect(words).toContain("Google Signals, User-ID and ad personalization are off");
    expect(words).toContain("Google’s user-level and event-level data retention is set to 2 months");
    expect(words).toContain("Turn analytics off");
    expect(words).toContain("Do Not Track");
    expect(words).toContain("It expires after 60 days");
    expect(words).toContain("this browser for up to 180 days");
    expect(words).toContain("does not affect booking");
    expect(headings(markup)).toEqual(["What we keep", "If you booked through a partner site", "Why we use it", "Who sees or handles it", "Sending details to other countries", "How long we keep it", "Cookies", "Visit counts", "Questions or requests"]);
  });

  it("links NIHO's privacy policy only when it is configured, in a new tab without a referrer", () => {
    expect(html("en")).not.toContain("NIHO privacy policy");
    expect(html("en")).not.toContain(POLICY);
    const markup = html("en", { policyUrl: POLICY });
    expect(markup).toMatch(new RegExp(`<a[^>]*href="${POLICY.replaceAll("/", "\\/")}"[^>]*>NIHO privacy policy</a>`));
    expect(markup).toMatch(/target="_blank"/);
    expect(markup).toMatch(/rel="noopener noreferrer"/);
    expect(html("ja", { policyUrl: POLICY })).toMatch(new RegExp(`<a[^>]*href="${POLICY.replaceAll("/", "\\/")}"[^>]*>NIHO のプライバシーポリシー</a>`));
    expect(html("ja")).not.toContain(POLICY);
  });

  it("keeps the two sales plans wording, and passes a phone number to the host only if it was given", () => {
    const words = text(html("en", { twoSalesPlans: true }));
    expect(words).toContain("For NIHO Support bookings, the NIHO Travel support team handles booking messages, changes and refunds.");
    expect(words).toContain("and your phone number if you gave one");
    expect(words).toContain("To run your booking, send booking emails, help the host prepare for your visit, and let your booking contact reply to you.");
    expect(words).toContain("(to NIHO’s account for NIHO Support bookings)");
    expect(text(html("ja", { twoSalesPlans: true }))).toContain("NIHO サポートの予約では、予約のメッセージ・変更・返金を NIHO Travel のサポートが担当します");
  });
});

describe("visit counts: the Japanese pages load no analytics (#892)", () => {
  it("says so, and points to the English page for the English pages' Google Analytics and its off switch", () => {
    const markup = html("ja", { analytics: true });
    const words = text(markup);
    expect(headings(markup)).toContain("アクセスの計測");
    expect(words).toContain("日本語のページ（/ja）では、Google アナリティクスを使いません");
    expect(words).toContain("英語のページでは、一部の公開ページの訪問数を数えるために Google アナリティクスを使っています");
    expect(markup).toMatch(/<a[^>]*href="\/privacy#privacy-analytics"[^>]*>英語の Privacy ページ<\/a>/);
    // The Japanese page itself has no switch and none of the English page's detail.
    expect(words).not.toContain("Turn analytics off");
    expect(words).not.toContain("Google LLC");
  });

  it("adds no visit-count section in Japanese while the GA4 tag cannot load and our own counts are off", () => {
    expect(headings(html("ja"))).not.toContain("アクセスの計測");
    expect(html("ja")).not.toContain("privacy-analytics");
  });
});

describe("visit counts: NIHO Travel's own cookie-less counts, the same in both languages (#945)", () => {
  it("describes what is counted, what is never kept, the tab-only mark, DNT/GPC, two days and two years, in Japanese", () => {
    const markup = html("ja", { trafficCounts: true });
    const words = text(markup);
    expect(headings(markup)).toContain("アクセスの計測");
    for (const fact of [
      "ページを開いた、日程を開いた、日付を選んだ（その日・空きがあるか・人数）、支払いへ進んだ",
      "体験の一覧で日付を選んだときは、絞り込みにかけた体験ごとに（表示されなかったものも）、その日と空きがあるか（人数を選んでいれば人数も）を数えます",
      "クッキーは使いません",
      "IP アドレス、ページの URL、検索した言葉、お名前やメールアドレスは残しません",
      "ブラウザーのタブの中だけで使う 使い捨ての印（sessionStorage の乱数）",
      "印も消すので、日ごとの数から人をたどることはできません",
      "2日以内に日ごとの数にまとめて消します。日ごとの数（人の情報を持たない数）は、2年残します",
      "Do Not Track・Global Privacy Control",
      "2日以内に日ごとの数",
      "日ごとの数を2年残します",
      "自分の体験の数だけです",
      "予約のあとのページ（予約ページ・返信のページ）",
    ]) expect(words.replace(/\s+/g, " "), fact).toContain(fact.replace(/\s+/g, " "));
    // Google アナリティクスが読み込まれない設定では、その話はしない
    expect(words).not.toContain("Google アナリティクス");
  });

  it("describes the same in English", () => {
    const words = text(html("en", { trafficCounts: true })).replace(/\s+/g, " ");
    for (const fact of [
      "a page being opened, the dates being opened, a date being chosen",
      "When you choose a date on our experience list, we count that date for each experience the filter was applied to (including those not shown), with whether it has places (and the party size, if you chose one)",
      "This uses no cookies",
      "We don’t keep your IP address, page addresses, search terms, name or email address",
      "a random mark for this tab only (in session storage)",
      "the marks are deleted too, so the daily counts can’t be traced back to anyone",
      "If your browser sends Do Not Track or Global Privacy Control, nothing is counted",
      "Within two days the counted events are folded into daily counts",
      "the daily counts are kept for two years",
      "Each host sees only the counts for their own experiences",
    ]) expect(words, fact).toContain(fact);
    expect(words).not.toContain("Google Analytics");
  });

  it("puts Google Analytics after it, as a separate thing, while the tag can load", () => {
    expect(text(html("en", { trafficCounts: true, analytics: true }))).toContain("Separately, we use Google Analytics (Google LLC)");
    expect(text(html("en", { analytics: true }))).toContain("We use Google Analytics (Google LLC)");
    expect(text(html("ja", { trafficCounts: true, analytics: true }))).toContain("英語のページでは、これとは別に、一部の公開ページの訪問数を数えるために Google アナリティクスを使っています");
  });
});

describe("features that are switched on only (#892)", () => {
  it("describes reviews, an account, a person's message and the inquiry form only while each is open", () => {
    for (const [locale, titles] of [["en", ["If you send us an inquiry", "If you write a review", "If you log in with an account"]], ["ja", ["問い合わせを送るとき", "レビューを書くとき", "アカウントでログインしたとき"]]] as const) {
      expect(headings(html(locale))).toEqual(expect.not.arrayContaining([...titles]));
      expect(headings(html(locale, { inquiry: true, reviews: true, travelerAccounts: true }))).toEqual(expect.arrayContaining([...titles]));
    }
    expect(text(html("ja"))).not.toContain("このサイトで紹介している人にメッセージを送るとき");
    expect(text(html("ja", { people: true }))).toContain("このサイトで紹介している人にメッセージを送るとき：お名前、メールアドレス、メッセージ");
    expect(text(html("en", { people: true }))).toContain("When you write to a person introduced on this site: your name, your email address and your message");
  });

  it("says what a review keeps and publishes, and that it cannot be edited yet", () => {
    const ja = text(html("ja", { reviews: true }));
    expect(ja).toContain("星の数、感想、選んだ「よかった点」、あなたが入力した表示名、入力したときは出身地（任意）を保存します。送ったとたんに、その体験のページに公開されます");
    expect(ja).toContain("ホストへの非公開のメモ（任意）は、公開しません。ホストだけが読みます");
    expect(ja).toContain("メールアドレス・電話番号・予約のお名前は、レビューに載りません");
    expect(ja).toContain("いまは、送ったレビューを自分で直したり消したりはできません");
    expect(ja).toContain("レビューは、自動では消えません");
    const en = text(html("en", { reviews: true }));
    expect(en).toContain("It is published on the experience’s page as soon as you send it.");
    expect(en).toContain("Reviews are not deleted automatically.");
    expect(en).toContain("For now you can’t edit or delete a review yourself.");
  });

  it("says that an account keeps only its identifier, and for how long a login lasts", () => {
    const ja = text(html("ja", { travelerAccounts: true }));
    expect(ja).toContain("NIHO アカウントの識別番号と、ログインした日時を保存します。NIHO から、お名前やメールアドレスは受け取りません");
    expect(ja).toContain("使わないまま14日（最長30日）で切れます");
    expect(ja).toContain("ログインを保つための必須のクッキーがもう1つ付きます");
    expect(text(html("en", { travelerAccounts: true }))).toContain("We do not receive your name or email address from NIHO.");
  });
});

describe("the host and writer sections (#892)", () => {
  it("are left out while the host screens are off, and come last before the contact in both languages", () => {
    expect(sectionIds(html("ja"))).not.toContain("privacy-hosts");
    expect(sectionIds(html("en"))).not.toContain("privacy-writers");
    for (const locale of ["en", "ja"] as const) {
      const ids = sectionIds(html(locale, ALL));
      expect(ids.slice(-3)).toEqual(["privacy-hosts", "privacy-writers", "privacy-contact"]);
    }
    expect(text(html("ja", { host: HOST_ALL }))).toContain("ホストとして登録した方、記事を書く方の情報は、ページの後半にあります");
    expect(text(html("en", { host: HOST_ALL }))).toContain("What we keep about people who register as hosts or write articles is further down.");
    expect(text(html("ja"))).not.toContain("後半");
  });

  it("say what is kept about a host, who sees it, who handles it, and what is deleted when", () => {
    const markup = html("ja", { host: HOST_ALL });
    const words = text(markup);
    expect(headings(markup)).toContain("ホストとして登録した方の情報");
    expect(words).toContain("ホストの種別（個人／団体・お店）、掲載名（日本語・英語）、連絡用のメールアドレス、同意した規約の版と日時");
    expect(words).toContain("NIHO アカウントの識別番号と、ログインした日時");
    expect(words).toContain("ログインしている間：画面に出す名前と写真を NIHO から受け取り、ログインの記録に付けて持ちます。表示のためだけに使い、公開しません");
    expect(words).toContain("口座の登録（本人確認と銀行口座の入力）は Stripe の画面で行い、こちらには口座番号を保存しません");
    expect(words).toContain("Stripe のアカウントの番号、状態、同意した日時");
    expect(words).toContain("通知のメールアドレス、通知の設定、プッシュ通知を受ける端末の情報");
    expect(words).toContain("招待したメールアドレス。受け取られたとき、取り消したとき、期限が来たときに消します");
    expect(words).toContain("更新用のトークンは暗号化して保存");
    expect(words).toContain("お客様の名前や連絡先は書きません");
    expect(words).toContain("NIHO の事務局：ホストの一覧、登録の内容、連絡用のメールアドレスを見ます");
    expect(words).toContain("所在地・電話番号・メールアドレスは、体験のページの販売者情報に、書いたとおり載ります");
    expect(words).toContain("FCM・Mozilla・Apple・Windows");
    // やめたいとき (#942): closing and deleting are in the host screens; what goes, what stays and for how long.
    expect(words).toContain("ホストを閉じるか、アカウントを消すまで、そのまま保存します。どちらも、ホストの画面の「やめたいとき」からできます");
    expect(words).toContain("ホストを閉じると（オーナー）：体験のページと予約の受付を止め");
    expect(words).toContain("販売者の表示の代表者・住所・電話・メールは、写しを残してから消します");
    expect(words).toContain("アカウントを消すと：NIHO アカウントとの結び付けを外し（NIHO の識別番号は、外した結び付けと監査の記録に残ります）、メールアドレス、ログイン、通知とプッシュの宛先、すべてのホストでのあなたのプロフィール（名前・紹介・写真）を消して");
    // What closing takes off the site is not deleted until its person deletes their account; what keeps a name says so.
    expect(words).toContain("メンバーのプロフィールの名前と紹介は、その人がアカウントを消すときに消します");
    expect(words).toContain("掲載名、規約・販売条件・受取口座の同意の記録（取り消したものは、取り消しの印を付けて）");
    expect(words).toContain("販売者の表示の写し、予約の記録の販売者名、記事の公開版、旅行者からあなたあてのメッセージの記録には、そのときの名前・連絡先が残ります。そのほかの記録は、名前や連絡先を付けずに ID だけで残ります");
    expect(words).not.toContain("名前や連絡先は付けずに、アカウントの番号だけで残ります");
    expect(words).toContain("少なくとも7年保存します");
    expect(words).toContain("閉じたあとに届いた返金や異議申立ては、NIHO が扱います");
    expect(words).toContain("アカウントを消すと（ホストの画面の「やめたいとき」から）、あなたの記事は公開を止め、著者の名前・肩書き・紹介を消します");
    expect(words).not.toContain("まだ決まっていません");
    expect(words).toContain("ログインの記録は、使わなければ14日、最長30日で切れます");
    expect(words).toContain("メールアドレスの確認の依頼は、使ったあと24時間で消えます");
    expect(words).toContain("訂正・削除・開示のお願いは、このページの最後の窓口（info@niho.life）へご連絡ください。ホストの画面の「NIHOに問い合わせ」からも連絡できます");
    expect(words).toContain("ホストを閉じることと、アカウントを消すことは、ホストの画面の「やめたいとき」から、ご自身でできます。画面に入れないときは、窓口へご連絡ください");
    // The same in English, and without the host screens' leaving the office is still the way.
    const en = text(html("en", { host: HOST_ALL }));
    expect(en).toContain("until you close your host or delete your account");
    expect(en).toContain("kept for at least 7 years");
    expect(en).toContain("You can close your host or delete your account yourself in the host screens");
    const office = text(html("ja", { host: { ...HOST_ALL, leaving: false } }));
    expect(office).toContain("自動で消す仕組みはありません。消したいときは、このページの最後の窓口");
    expect(office).not.toContain("やめたいとき");
  });

  it("describe a feature only while it is on", () => {
    const off = { registration: false, team: false, calendar: false, push: false, translation: false, writers: false, leaving: false } as const;
    const words = text(html("ja", { host: off }));
    for (const gone of ["登録のとき：", "招待したメールアドレス", "Google カレンダーをつなぐとき", "プッシュ通知を受ける端末の情報", "FCM", "紹介文やメンバーのプロフィールの日本語を英語の案にするとき", "メンバーの招待のメールアドレスは"]) expect(words).not.toContain(gone);
    expect(words).toContain("NIHO アカウントでログインするとき");
    expect(words).not.toContain("登録のときだけ：");
    expect(text(html("ja", { host: { ...off, registration: true } }))).toContain("登録のときだけ：NIHO アカウントの名前とメールアドレスも受け取り、掲載名と連絡用メールアドレスの初めの値に使います");
    expect(text(html("ja", { host: { ...off, translation: true } }))).toContain("Anthropic：ホストの紹介文やメンバーのプロフィールの日本語を英語の案にするとき");
    expect(text(html("en", { host: { ...off, calendar: true } }))).toContain("If you connect Google Calendar");
    expect(text(html("en", { host: off }))).not.toContain("Google Calendar");
  });

  it("say what a writer's author profile publishes, and what is not kept", () => {
    const ja = text(html("ja", { host: HOST_ALL }));
    expect(ja).toContain("記事を書く方の情報");
    expect(ja).toContain("「著者」の名前・肩書き・紹介は、あなたが入力したものが、記事のページに公開されます");
    expect(ja).toContain("入力されたメールアドレスは NIHO に渡され、こちらでは保存しません");
    expect(ja).toContain("公開した版の記録は残ります");
    expect(text(html("en", { host: HOST_ALL }))).toContain("the email address they enter is passed to NIHO and is not kept here");
    expect(sectionIds(html("ja", { host: { ...HOST_ALL, writers: false } }))).not.toContain("privacy-writers");
  });
});

describe("the /privacy and /ja/privacy pages", () => {
  it("render the notice in their language with the configured policy link, and without it while the setting is empty", async () => {
    const page = await PrivacyPage();
    expect(isValidElement(page)).toBe(true);
    expect(renderToStaticMarkup(page)).not.toContain("NIHO privacy policy");
    state.config = { ...state.config, privacyPolicyUrl: POLICY };
    expect(renderToStaticMarkup(await PrivacyPage())).toContain(`href="${POLICY}"`);
    const ja = renderToStaticMarkup(await JapanesePrivacyPage());
    expect(ja).toMatch(/<h1[^>]*>プライバシー<\/h1>/);
    expect(ja).toContain(`href="${POLICY}"`);
  });

  it("describe the visit counts only while the GA4 tag can load (#70) or our own counts are on (#945)", async () => {
    expect(renderToStaticMarkup(await PrivacyPage())).not.toContain("Google Analytics");
    expect(renderToStaticMarkup(await JapanesePrivacyPage())).not.toContain("アクセスの計測");
    state.config = { ...state.config, travelerMetricsEnabled: true };
    expect(renderToStaticMarkup(await PrivacyPage())).toContain("This uses no cookies");
    expect(renderToStaticMarkup(await JapanesePrivacyPage())).toContain("アクセスの計測");
    state.config = { ...state.config, travelerMetricsEnabled: false };
    state.ga4MeasurementId = "G-TEST123456";
    expect(renderToStaticMarkup(await PrivacyPage())).toContain("Google Analytics");
    expect(renderToStaticMarkup(await JapanesePrivacyPage())).toContain("アクセスの計測");
  });

  it("read each feature's setting, so both languages show the same set (#892)", async () => {
    state.config = {
      ...state.config, groupInquiryEnabled: true, nihoSupportSalesEnabled: true, travelerAccountsEnabled: true, personMessagesEnabled: true, japaneseSiteEnabled: true, peoplePagesEnabled: true,
      hostConsoleEnabled: true, hostSelfRegistrationEnabled: true, hostTeamInvitationsEnabled: true, googleBusySyncEnabled: true, hostNotificationSettingsEnabled: true, translationEnabled: true, nihoWriterEnabled: true,
    };
    state.reviewsOpen = true;
    state.ga4MeasurementId = "G-TEST123456";
    const en = renderToStaticMarkup(await PrivacyPage());
    const ja = renderToStaticMarkup(await JapanesePrivacyPage());
    expect(sectionIds(en)).toEqual(["privacy-keep", "privacy-partners", "privacy-inquiry", "privacy-reviews", "privacy-account", "privacy-why", "privacy-who", "privacy-abroad", "privacy-time", "privacy-cookies", "privacy-analytics", "privacy-hosts", "privacy-writers", "privacy-contact"]);
    expect(sectionIds(ja)).toEqual(sectionIds(en));
    // A person's message needs the Japanese site, the people pages and its own setting.
    expect(text(ja)).toContain("このサイトで紹介している人にメッセージを送るとき");
    state.config = { ...state.config, peoplePagesEnabled: false };
    expect(text(renderToStaticMarkup(await JapanesePrivacyPage()))).not.toContain("このサイトで紹介している人にメッセージを送るとき");
    // Only a calendar setting turns the calendar on.
    state.config = { ...state.config, googleBusySyncEnabled: false };
    expect(text(renderToStaticMarkup(await JapanesePrivacyPage()))).not.toContain("Google カレンダーをつなぐとき");
    state.config = { ...state.config, googleBookingEventsEnabled: true };
    expect(text(renderToStaticMarkup(await JapanesePrivacyPage()))).toContain("Google カレンダーをつなぐとき");
  });

  it("are titled in their language, canonical on this site, paired with each other, and set no robots of their own (the layout adds noindex while search publishing is off)", async () => {
    const english = await generateMetadata();
    expect(english.title).toBe("Privacy");
    expect(english.alternates).toMatchObject({ canonical: "https://experience.example/privacy", asked: { path: "/privacy", indexable: true } });
    expect(english.robots).toBeUndefined();
    expect(english.description).toEqual(expect.any(String));
    const japanese = await japaneseMetadata();
    expect(japanese.title).toBe("プライバシー");
    expect(japanese.alternates).toMatchObject({ canonical: "https://experience.example/ja/privacy", asked: { path: "/ja/privacy" } });
    expect(japanese.robots).toBeUndefined();
    expect(japanese.description).toEqual(expect.any(String));
  });
});
