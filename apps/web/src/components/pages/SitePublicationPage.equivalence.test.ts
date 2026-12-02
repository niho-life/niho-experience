import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { JourneyReviews, Occurrence } from "@niho-experience/api-client";
import type { PublicMemberProfile } from "@niho-experience/experience-store";
import type { SitePublicExperience } from "@/lib/experience/site-publications";
import { SAMPLE_TERMS } from "@/lib/testing/guest-booking-fixtures";

/*
 * 公開ページの描画を、合成の体験の形ごとに固定する（#840 1本目）。公開ページの見た目を、読み取りと「描くだけの部品」に
 * 分けても、HTML（JSON-LD を含む）とメタ情報（canonical・hreflang・robots）が一字も変わらないことを確かめる。
 * 固定した結果は __snapshots__/site-publication/ にある。切り出しの前のコードで作り、切り出しのあとも同じであること。
 * 子の部品は本物のまま描く（読み取りだけを合成の値に差し替える）。日付は固定する。
 */

const state = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  classification: null as { category: string | null; area: string | null; companions: string[]; occasions: string[] } | null,
  nextDates: [] as unknown[],
  leadHours: null as number | null,
  related: [] as unknown[],
  reviews: null as JourneyReviews | null,
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/experiences/sample", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/config", () => ({ get config() { return state.config; } }));
vi.mock("@/lib/journey", () => ({ getLiveReviews: vi.fn(async () => state.reviews) }));
vi.mock("@/lib/guest-booking-source", () => ({ siteNextDates: vi.fn(async () => state.nextDates), siteBookingLeadHours: vi.fn(async () => state.leadHours) }));
vi.mock("@/lib/guide-registry", () => ({ guidesAboutExperience: vi.fn(async () => ({ guides: [], draftSlugs: [] })) }));
vi.mock("@/lib/experience/site-related", () => ({ relatedSiteExperienceCards: vi.fn(async () => state.related) }));
vi.mock("@/lib/experience-categories-server", () => ({ loadClassificationOf: vi.fn(async () => state.classification) }));

import { sitePublicationCard } from "@/lib/experience/site-card-model";
import { SitePublicationPage, sitePublicationMetadata } from "./SitePublicationPage";

const CONFIG = {
  siteUrl: "https://experience.example.test", indexingAllowed: true, japaneseSiteEnabled: true, bookingsEnabled: true, guestBookingEnabled: true,
  groupInquiryEnabled: true, peoplePagesEnabled: true, guestQuestionsEnabled: false, nihoWebOrigin: "https://niho.example.test",
};
const japanese = {
  title: "合成の体験", lead: "地元の人と囲む、合成の紹介。", description: "合成の説明。\n二行目。", language: "日本語・英語",
  highlights: [], included: ["材料"], notIncluded: ["交通費"], knowBeforeYouGo: [], notSuitableFor: [], timeline: [], faq: [],
};
const offer = (over: Record<string, unknown> = {}) => ({ ...SAMPLE_TERMS.offers[0]!, ...over });
const photo = (n: number) => ({ src: `/api/public/experience-media/00000000-0000-4000-8000-00000000000${n}`, alt: `Synthetic photo ${n}`, altJa: `合成の写真${n}`, publicCredit: null });
const member = (over: Partial<PublicMemberProfile> = {}): PublicMemberProfile => ({
  slug: "suga", name: "菅 倫明", text: { role: "空手指導者", area: "鎌倉", quote: "大丈夫。", intro: "円覚寺で教えています。" },
  photo: { src: "/p/suga.jpg", alt: "菅の写真", credit: null }, ...over,
});
const seller = { method: "NATIVE", sellerKind: "BUSINESS", sellerDisplayName: "Synthetic Seller KK", representativeName: "Rep", publicAddress: "Addr", publicPhone: "0300000000", publicEmail: "a@example.test" };

type Shape = {
  english?: Record<string, unknown>; ja?: Record<string, unknown> | null; publication?: Record<string, unknown>;
  offers?: unknown[]; saleTerms?: Record<string, unknown> | null; members?: PublicMemberProfile[]; seller?: boolean; hostBio?: { en: string | null; ja: string | null } | null;
};
const item = (over: Shape = {}): SitePublicExperience => ({
  sellerDisclosure: over.seller ? seller : null,
  hostBio: over.hostBio ?? null,
  memberProfiles: over.members ?? [],
  publication: {
    slug: "detail-sample", publicTitle: "Detail sample", sellerDisplayName: "Synthetic Seller KK", bookingAvailable: true, providerPublicName: "Sample Host", providerKind: "PERSON",
    content: { lead: "A synthetic lead.", description: "A synthetic description.\nSecond line.", facts: { language: "English, Japanese" }, highlights: [], included: ["Materials"], notIncluded: ["Transport"], knowBeforeYouGo: [], notSuitableFor: [], timeline: [], faq: [], ...over.english },
    japanese: over.ja === null ? null : { ...japanese, ...over.ja },
    photos: [], providerPhoto: null, businessLogo: null, meetingOverview: "Meet at the gate.", meetingPointDisclosure: "AFTER_BOOKING", meetingPoint: null,
    publicMapPoint: null, publicMapArea: null,
    japaneseOnly: false, publishedAtUtc: "2026-11-01T00:00:00.000Z", currency: "JPY", unitAmount: 4000, ...over.publication,
  },
  saleTerms: over.saleTerms === null ? null : { title: SAMPLE_TERMS.title, currency: SAMPLE_TERMS.currency, sellerDisplayName: "Synthetic Seller KK", offers: over.offers ?? [offer()], conditionsVersion: SAMPLE_TERMS.conditionsVersion, ...over.saleTerms },
}) as unknown as SitePublicExperience;

const review = (index: number) => ({
  id: `review-${index}`, rating: (index === 0 ? 5 : 4) as 4 | 5, body: `Public review ${index + 1}.`, tags: ["Great host"], displayName: `Guest ${index + 1}`,
  originLabel: "United Kingdom", publishedAt: `2026-11-0${index + 1}T01:02:03.000Z`, fromBooking: true as const, reply: index === 0 ? { hostName: "Synthetic Host", body: "Thank you." } : null,
});
const reviews = (count: number): JourneyReviews => ({ status: "ok", summary: { count, average: 4.7, tags: [{ label: "Great host", count }] }, items: Array.from({ length: Math.min(count, 3) }, (_, index) => review(index)) });
const next = (date: string): Occurrence => ({ offerId: "sample-am", date, startAt: `${date}T01:00:00.000Z`, endAt: `${date}T02:30:00.000Z`, bookingClosesAt: `${date}T00:00:00.000Z`, seatsLeft: 4, bookable: true, reason: null });

const RICH: Shape = {
  english: {
    highlights: ["Cook with local residents", "Share one long table"], included: ["Dinner", "Drinks"], notIncluded: ["Transport"],
    knowBeforeYouGo: ["Please arrive on time.", "Wear clothes you can cook in.", "Tell us about allergies.", "Bring a bag.", "Photos are allowed.", "Shoes off indoors."],
    notSuitableFor: ["Children under 3"],
    timeline: [{ time: "18:00", title: "Welcome", text: "Meet the hosts.", photoIndex: 1 }, { time: null, title: "Cook", text: "Make four dishes.", photoIndex: null }],
    faq: [{ question: "Is it vegetarian?", answer: "Tell us when you book." }, { question: "Can I come alone?", answer: "Yes." }],
  },
  ja: {
    highlights: ["地元の人と料理する", "長いテーブルを囲む"], knowBeforeYouGo: ["時間どおりにお越しください。", "動きやすい服で。"], notSuitableFor: ["3歳未満のお子さま"],
    timeline: [{ time: "18:00", title: "ようこそ", text: "ホストと会います。", photoIndex: 1 }], faq: [{ question: "ベジタリアンでも？", answer: "予約のときに教えてください。" }],
  },
  publication: {
    providerKind: "BUSINESS", providerPublicName: "Synthetic Kitchen", photos: [photo(1), photo(2), photo(3)],
    providerPhoto: { src: "/api/public/experience-provider-media/00000000-0000-4000-8000-000000000009", alt: "Synthetic host", altJa: "合成のホスト", publicCredit: null },
    meetingPointDisclosure: "PUBLIC", meetingPoint: { name: "Synthetic Hall", exteriorPhotoIndex: 2 }, publicMapPoint: { lat: 35.3, lng: 139.5 },
    meetingOverview: "5-minute walk from Kamakura Station",
  },
  members: [member(), member({ slug: "aoi", name: "葵", photo: { src: "/p/aoi.jpg", alt: "葵の写真", credit: null } })],
  seller: true,
  hostBio: { en: "We cook together every weekend.", ja: "週末ごとに、一緒に料理しています。" },
};

/** 体験の形と、その環境。日英それぞれで描く（日本語だけの商品は日本語だけ）。 */
const CASES: ReadonlyArray<{ name: string; shape: Shape; locales: readonly ("en" | "ja")[]; setup?: () => void; cancelled?: boolean }> = [
  { name: "basic", shape: {}, locales: ["en", "ja"], setup: () => { state.nextDates = [next("2026-11-20"), next("2026-11-21")]; state.leadHours = 24; } },
  {
    name: "rich", shape: RICH, locales: ["en", "ja"],
    setup: () => { state.reviews = reviews(5); state.nextDates = [next("2026-11-20")]; state.leadHours = 12; state.related = [sitePublicationCard(item({ publication: { slug: "other-sample", publicTitle: "Other sample" } }))]; },
  },
  { name: "no-photos-no-faq-no-members", shape: { english: { faq: [] }, publication: { providerKind: "PERSON" } }, locales: ["en", "ja"] },
  { name: "not-open-yet", shape: { publication: { bookingAvailable: false, sellerDisplayName: null }, saleTerms: null }, locales: ["en", "ja"] },
  { name: "not-open-no-inquiry", shape: { publication: { bookingAvailable: false, sellerDisplayName: null }, saleTerms: null }, locales: ["en"], setup: () => { state.config = { ...CONFIG, groupInquiryEnabled: false }; } },
  {
    name: "approval-private-niho-support", locales: ["en", "ja"],
    shape: { offers: [offer({ acceptanceMode: "APPROVAL", minimumChargeableParticipants: 4, minimumParticipants: 4, maxPartySize: 6, capacity: 6 })], saleTerms: { bookingContact: "NIHO_SUPPORT" } },
    setup: () => { state.config = { ...CONFIG, guestQuestionsEnabled: true }; state.nextDates = [next("2026-11-22")]; },
  },
  { name: "independent-provider-contact", shape: { saleTerms: { bookingContact: "PROVIDER" }, seller: true }, locales: ["en", "ja"], setup: () => { state.config = { ...CONFIG, guestQuestionsEnabled: true }; } },
  { name: "free", shape: { offers: [offer({ pricing: { currency: "JPY", taxIncluded: true, adultPriceYen: 0, child: null } })], publication: { unitAmount: 0 } }, locales: ["en", "ja"] },
  { name: "bookings-off", shape: {}, locales: ["en"], setup: () => { state.config = { ...CONFIG, bookingsEnabled: false }; } },
  { name: "japanese-only", shape: { publication: { japaneseOnly: true, publicTitle: "合成の体験" } }, locales: ["ja"] },
  { name: "english-only", shape: { ja: null }, locales: ["en"] },
  { name: "cancelled-checkout", shape: {}, locales: ["en", "ja"], cancelled: true },
];

/** 差分が読めるように、タグの切れ目で改行する（中身は変えない）。 */
const readable = (html: string) => html.replace(/></g, ">\n<");

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-10T03:00:00.000Z")); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => {
  vi.clearAllMocks();
  state.config = { ...CONFIG };
  state.classification = { category: "food", area: "kita", companions: [], occasions: [] };
  state.nextDates = [];
  state.leadHours = null;
  state.related = [];
  state.reviews = null;
});

describe("the public experience page renders exactly as before, shape by shape (#840)", () => {
  for (const entry of CASES) {
    for (const locale of entry.locales) {
      it(`${entry.name} (${locale})`, async () => {
        entry.setup?.();
        const value = item(entry.shape);
        const html = renderToStaticMarkup(await SitePublicationPage({ item: value, locale, cancelled: entry.cancelled ?? false }));
        await expect(readable(html)).toMatchFileSnapshot(`./__snapshots__/site-publication/${entry.name}.${locale}.html`);
        await expect(JSON.stringify(sitePublicationMetadata(value, locale), null, 2)).toMatchFileSnapshot(`./__snapshots__/site-publication/${entry.name}.${locale}.meta.json`);
      });
    }
  }
});
