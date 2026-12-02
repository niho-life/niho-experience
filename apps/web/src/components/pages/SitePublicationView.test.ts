import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SitePublicExperience } from "@/lib/experience/site-publications";
import { SAMPLE_TERMS } from "@/lib/testing/guest-booking-fixtures";

/*
 * 描くだけの部品 `SitePublicationView`（#840）。props だけで描き、server-only の物を import しない（このファイルは server-only を差し替えない：
 * どこかで import されていれば、読み込みの時点で失敗する）。予約・リンク・計測などの部品は差し替えられ、`editTargets` を渡したときだけ編集の入口を描く。
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import { SITE_PUBLICATION_EDIT_TARGETS, SitePublicationView, type SitePublicationReads, type SitePublicationSettings } from "./SitePublicationView";

const settings: SitePublicationSettings = {
  siteUrl: "https://experience.example.test", bookingsEnabled: true, guestBookingEnabled: true, guestQuestionsEnabled: false, groupInquiryEnabled: true,
  peoplePagesEnabled: true, nihoWebOrigin: "https://niho.example.test", translationNotice: false,
};
const reads: SitePublicationReads = { reviews: null, nextDates: [], leadHours: null, relatedGuides: { guides: [], draftSlugs: [] }, relatedCards: [], classification: { category: "food", area: "kita", companions: [], occasions: [] } };
const item = {
  sellerDisclosure: null, hostBio: null, memberProfiles: [],
  publication: {
    slug: "view-sample", publicTitle: "View sample", sellerDisplayName: "Seller", bookingAvailable: true, providerPublicName: "Sample Host", providerKind: "PERSON",
    content: {
      lead: "A lead.", description: "A description.", facts: { language: "English" }, highlights: ["One"], included: ["Materials"], notIncluded: [],
      knowBeforeYouGo: ["Arrive on time."], notSuitableFor: [], timeline: [{ time: "10:00", title: "Start", text: "Begin.", photoIndex: null }], faq: [{ question: "Q?", answer: "A." }],
    },
    japanese: null, photos: [], providerPhoto: null, businessLogo: null, meetingOverview: "Meet at the gate.", meetingPointDisclosure: "AFTER_BOOKING", meetingPoint: null,
    publicMapPoint: null, publicMapArea: null, japaneseOnly: false, publishedAtUtc: "2026-11-01T00:00:00.000Z", currency: "JPY", unitAmount: 4000,
  },
  saleTerms: { title: SAMPLE_TERMS.title, currency: "JPY", sellerDisplayName: "Seller", offers: [SAMPLE_TERMS.offers[0]!], conditionsVersion: null },
} as unknown as SitePublicExperience;

const render = (props: Partial<Parameters<typeof SitePublicationView>[0]> = {}) => renderToStaticMarkup(createElement(SitePublicationView, { item, settings, ...reads, ...props }));

describe("SitePublicationView, drawn from props only (#840)", () => {
  it("draws the page with no edit entry and no server read", () => {
    const html = render();
    expect(html).toContain("View sample");
    expect(html).toContain("application/ld+json");
    expect(html).not.toContain("data-edit-target");
    expect(html).not.toContain("を編集");
  });

  it("draws 「◯◯を編集」 as real buttons, each before its part, only for the targets passed, in the page's order", () => {
    const targets = Object.fromEntries(SITE_PUBLICATION_EDIT_TARGETS.map((target) => [target, { label: `${target}を編集`, onEdit: () => undefined }]));
    const html = render({ editTargets: targets });
    // Every target whose part the page draws (photos is drawn as a part too; the rest have their section in this sample).
    for (const target of SITE_PUBLICATION_EDIT_TARGETS) expect(html, target).toContain(`<button type="button" data-edit-target="${target}"`);
    // Each part is wrapped with its entries over it (the part itself unchanged inside).
    expect(html).toMatch(/<div data-edit-part="title"[^>]*><h1 /);
    expect(html).toMatch(/<div data-edit-part="lead"[^>]*><p class="text-heading">A lead\.<\/p>/);
    expect(html).toMatch(/<div data-edit-part="faq"[^>]*><h2 id="faq-heading"/);
    expect(html).toMatch(/<div data-edit-part="price"[^>]*>[\s\S]*data-edit-target="price"[\s\S]*data-edit-target="party"[\s\S]*data-edit-target="cancellation"/);
    // Only what is passed.
    const one = render({ editTargets: { faq: { label: "よくある質問を編集", onEdit: () => undefined } } });
    expect(one.match(/data-edit-target=/g)).toHaveLength(1);
    expect(one).toContain(">よくある質問を編集</button>");
    expect(one.match(/data-edit-part=/g)).toHaveLength(1);
  });

  it("lets the parts that book, link and count be replaced; the public page's own are used when none are passed", () => {
    const Link = ({ href, children }: { href: string; children?: ReactNode }) => createElement("span", { "data-link": href }, children);
    const TrackView = () => createElement("i", { "data-tracked": "replaced" });
    const DatePicker = () => createElement("div", { "data-booking": "replaced" });
    const html = render({ parts: { Link, TrackView, DatePicker } as never });
    expect(html).toContain('data-link="/experiences"');
    expect(html).toContain('data-tracked="replaced"');
    expect(html).toContain('data-booking="replaced"');
    // The breadcrumb's link is the replaced one; the page's own link is drawn when nothing is passed.
    const own = (markup: string) => (markup.match(/<a class="text-ink hover:underline text-action" href="\/experiences">/g) ?? []).length;
    expect(own(html)).toBe(0);
    expect(own(render())).toBe(1);
  });
});
