import { beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_TERMS } from "@/lib/testing/guest-booking-fixtures";

const state = vi.hoisted(() => ({
  config: { experiencePublicationsEnabled: true, guestBookingEnabled: true, guestBookingConsentVersion: "consent-synthetic-v1", siteUrl: "https://experience.example.test", nihoSupportSalesEnabled: false },
  publications: { getPublicBySlug: vi.fn(), listPublic: vi.fn() },
  bookings: { publicBookingTerms: vi.fn() },
  disclosures: { getPublicBySlug: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ get config() { return state.config; } }));
vi.mock("./store-server", () => ({
  experiencePublicationRepository: () => state.publications,
  guestBookingRepository: () => state.bookings,
  providerSellerDisclosureRepository: () => state.disclosures,
}));

import { getPublicationDetail, listPublicationSummaries } from "./publication-site";

const publication = {
  slug: "synthetic-dinner",
  publicTitle: "Synthetic dinner",
  content: {
    lead: "A synthetic lead.", description: "A synthetic description.", facts: { language: "Japanese and English" },
    highlights: ["A synthetic highlight."], included: ["Materials"], notIncluded: [], knowBeforeYouGo: ["Synthetic guidance."],
    notSuitableFor: [], timeline: [{ time: "18:00", title: "Welcome", text: "Meet the host.", photoIndex: 0 }],
  },
  currency: "JPY",
  unitAmount: 30000,
  sellerDisplayName: "Panasonic",
  providerPublicName: "Synthetic Actual Host",
  providerKind: "PERSON" as const,
  meetingOverview: "At the synthetic station.",
  meetingPointDisclosure: "AFTER_BOOKING" as const,
  meetingPoint: null,
  photos: [{ src: "/api/public/experience-media/synthetic-photo", alt: "Synthetic meal", altJa: "合成料理", publicCredit: null }],
  providerPhoto: { src: "/api/public/experience-media/synthetic-host", alt: "Synthetic provider", altJa: "合成提供者" },
  businessLogo: { src: "/api/public/experience-media/synthetic-logo", alt: "Synthetic business logo", altJa: "合成事業者ロゴ" },
  japanese: {
    title: "合成ディナー", lead: "合成の紹介です。", description: "合成の説明です。", language: "日本語と英語",
    highlights: ["合成の特徴"], included: ["材料"], notIncluded: [], knowBeforeYouGo: ["合成の注意"], notSuitableFor: [],
    timeline: [{ time: "18:00", title: "歓迎", text: "提供者と会います。", photoIndex: 0 }],
  },
  publishedAtUtc: "2026-11-04T00:00:00.000Z",
};

describe("Experience public site DTO", () => {
  beforeEach(() => {
    state.config = { experiencePublicationsEnabled: true, guestBookingEnabled: true, guestBookingConsentVersion: "consent-synthetic-v1", siteUrl: "https://experience.example.test", nihoSupportSalesEnabled: false };
    state.publications.getPublicBySlug.mockReset().mockResolvedValue(publication);
    state.publications.listPublic.mockReset().mockResolvedValue([publication]);
    state.bookings.publicBookingTerms.mockReset().mockResolvedValue({ ...SAMPLE_TERMS, sellerDisplayName: "Panasonic" });
    state.disclosures.getPublicBySlug.mockReset().mockResolvedValue({
      method: "NATIVE", sellerKind: "PERSON", sellerDisplayName: "Panasonic", representativeName: null,
      publicAddress: "Synthetic public address", publicPhone: "046-000-0000", publicEmail: "seller@example.test",
    });
  });

  it("serves the publication's seller, localized manuscript, timeline, and photo alts without private IDs", async () => {
    const customTerms = {
      ...SAMPLE_TERMS,
      sellerDisplayName: "Panasonic",
      offers: SAMPLE_TERMS.offers.map((offer, index) => index === 0 ? {
        ...offer,
        cancellationPolicy: { code: "CUSTOM" as const, freeCancellationHoursBefore: null },
        cancellationTerms: { cancellationWindowMinutesBeforeStart: 90, refundBasisPoints: 3750 },
      } : offer),
    };
    state.bookings.publicBookingTerms.mockResolvedValue(customTerms);
    const english = await getPublicationDetail(publication.slug, "en");
    const japanese = await getPublicationDetail(publication.slug, "ja");
    expect(english).toMatchObject({
      canonicalUrl: "https://experience.example.test/experiences/synthetic-dinner",
      seller: { displayName: "Panasonic", legalNoticeUrl: "https://experience.example.test/experiences/synthetic-dinner/seller" },
      provider: { kind: "INDIVIDUAL", name: "Synthetic Actual Host", logo: null },
      booking: { legalDocuments: [{ kind: "COMMERCIAL_TRANSACTIONS", url: "https://experience.example.test/experiences/synthetic-dinner/seller" }] },
      hosts: [{ displayName: "Synthetic Actual Host", avatar: { alt: "Synthetic provider" } }],
      photos: [{ alt: "Synthetic meal" }], timeline: [{ title: "Welcome", photoIndex: 0 }],
    });
    expect(japanese).toMatchObject({
      canonicalUrl: "https://experience.example.test/ja/experiences/synthetic-dinner",
      title: "合成ディナー", photos: [{ alt: "合成料理" }], provider: { logo: null },
      timeline: [{ title: "歓迎", photoIndex: 0 }],
      offers: expect.arrayContaining([expect.objectContaining({
        saleCancellation: { policyCode: "CUSTOM", cancellationWindowMinutesBeforeStart: 90, refundBasisPoints: 3750 },
      })]),
    });
    expect(JSON.stringify({ english, japanese })).not.toMatch(/providerId|stripeConnectAccountRef|sellerNihoAccountRef/);
  });

  it("keeps the legal seller while cards and detail identify the actual provider", async () => {
    const detail = await getPublicationDetail(publication.slug, "en");
    expect(detail).toMatchObject({
      provider: { name: "Synthetic Actual Host" },
      hosts: [{ displayName: "Synthetic Actual Host", avatar: { alt: "Synthetic provider" } }],
      seller: { displayName: "Panasonic" },
    });
    expect(await listPublicationSummaries("kamakura", "en")).toMatchObject([
      { provider: { name: "Synthetic Actual Host", kind: "INDIVIDUAL" } },
    ]);
  });

  it("names a host without a public profile by its registered name, not the legal seller name (#691)", async () => {
    state.publications.getPublicBySlug.mockResolvedValueOnce({ ...publication, providerPublicName: null, providerKind: null, providerPhoto: null, businessLogo: null, providerRegisteredName: "Synthetic Registered Host" });
    const detail = await getPublicationDetail(publication.slug, "en");
    expect(detail).toMatchObject({
      provider: { name: "Synthetic Registered Host" },
      hosts: [{ displayName: "Synthetic Registered Host" }],
      seller: { displayName: "Panasonic" },
    });
  });

  it("preserves existing host identity and media for legacy publications", async () => {
    state.publications.getPublicBySlug.mockResolvedValueOnce({ ...publication, providerPublicName: null, providerKind: null });
    const detail = await getPublicationDetail(publication.slug, "en");
    expect(detail).toMatchObject({
      provider: { name: "Panasonic", kind: "INDIVIDUAL", logo: { alt: "Synthetic business logo" } },
      hosts: [{ displayName: "Panasonic", avatar: { alt: "Synthetic provider" } }],
      seller: { displayName: "Panasonic" },
    });
  });

  it("lists only published summaries and exposes Japanese copy only after its source is confirmed", async () => {
    expect(await listPublicationSummaries("kamakura", "ja")).toMatchObject([{ slug: publication.slug, title: "合成ディナー", contentLanguage: "JA" }]);
    state.publications.listPublic.mockResolvedValueOnce([{ ...publication, japanese: null }]);
    expect(await listPublicationSummaries("kamakura", "ja")).toEqual([]);
  });

  // 日本語を原文にした商品（#59）：日本語の一覧・詳細にだけ出る。
  it("serves a Japanese-only publication in Japanese and never in English", async () => {
    const japaneseOnly = { ...publication, slug: "ja-first", publicTitle: "合成ディナー", content: { ...publication.content, lead: "", description: "", highlights: [], timeline: [] }, japaneseOnly: true };
    state.publications.getPublicBySlug.mockResolvedValue(japaneseOnly);
    state.publications.listPublic.mockResolvedValue([japaneseOnly, { ...publication, japaneseOnly: false }]);
    expect(await getPublicationDetail("ja-first", "en")).toBeNull();
    const detail = await getPublicationDetail("ja-first", "ja");
    expect(detail?.title).toBe("合成ディナー");
    expect(detail?.lead).toBe("合成の紹介です。");
    expect((await listPublicationSummaries("kamakura", "en")).map((item) => item.slug)).toEqual(["synthetic-dinner"]);
    expect((await listPublicationSummaries("kamakura", "ja")).map((item) => item.slug)).toEqual(["ja-first", "synthetic-dinner"]);
  });

  it("omits a sale whose participation conditions cannot be shown for consent", async () => {
    state.bookings.publicBookingTerms.mockResolvedValue({ ...SAMPLE_TERMS, conditionsVersion: "c0".repeat(32) });
    expect(await listPublicationSummaries("kamakura", "ja")).toEqual([]);
    expect(await getPublicationDetail(publication.slug, "ja")).toMatchObject({ booking: { checkoutAvailable: false }, offers: [] });
  });

  it("points a native disclosure at this site's seller page (keeping /ja for Japanese) and fails closed on a sale-term seller mismatch", async () => {
    state.disclosures.getPublicBySlug.mockResolvedValue({ method: "NATIVE", sellerKind: "BUSINESS", sellerDisplayName: "Panasonic", representativeName: "Rep", publicAddress: "Addr", publicPhone: "0300000000", publicEmail: "a@example.test" });
    const sellerUrl = `${state.config.siteUrl}/experiences/${publication.slug}/seller`;
    expect(await getPublicationDetail(publication.slug, "en")).toMatchObject({
      seller: { legalNoticeUrl: sellerUrl },
      booking: { legalDocuments: [{ kind: "COMMERCIAL_TRANSACTIONS", url: sellerUrl }] },
    });
    expect(await getPublicationDetail(publication.slug, "ja")).toMatchObject({
      seller: { legalNoticeUrl: `${state.config.siteUrl}/ja/experiences/${publication.slug}/seller` },
    });
    state.bookings.publicBookingTerms.mockResolvedValue({ ...SAMPLE_TERMS, sellerDisplayName: "Different Seller" });
    expect(await getPublicationDetail(publication.slug, "en")).toMatchObject({ seller: { legalNoticeUrl: "" }, booking: { legalDocuments: [] } });
  });

  it("uses the immutable NIHO-support disclosure and applies the same two-plan gate as checkout", async () => {
    state.config.nihoSupportSalesEnabled = true;
    state.bookings.publicBookingTerms.mockResolvedValue({
      ...SAMPLE_TERMS,
      sellerDisplayName: "Synthetic NIHO Seller",
      sellerDisclosureUrl: "https://seller.example.test/niho-support",
      bookingContact: "NIHO_SUPPORT",
      salesPlan: "NIHO_SUPPORT_15",
    });
    expect(await getPublicationDetail(publication.slug, "en")).toMatchObject({
      seller: { displayName: "Synthetic NIHO Seller", legalNoticeUrl: "https://seller.example.test/niho-support" },
      booking: { legalDocuments: [{ kind: "COMMERCIAL_TRANSACTIONS", url: "https://seller.example.test/niho-support" }] },
      provider: { name: "Synthetic Actual Host" },
    });
    state.bookings.publicBookingTerms.mockResolvedValue({ ...SAMPLE_TERMS, salesPlan: "MANAGED_20" });
    expect(await getPublicationDetail(publication.slug, "en")).toMatchObject({ booking: { checkoutAvailable: false }, offers: [] });
    expect(await listPublicationSummaries("kamakura", "en")).toEqual([]);
  });
});

it("does not read a publication or sale when public publication is disabled", async () => {
  vi.clearAllMocks();
  state.config.experiencePublicationsEnabled = false;
  expect(await getPublicationDetail(publication.slug)).toBeNull();
  expect(await listPublicationSummaries("kamakura")).toEqual([]);
  expect(state.publications.getPublicBySlug).not.toHaveBeenCalled();
  expect(state.publications.listPublic).not.toHaveBeenCalled();
  expect(state.bookings.publicBookingTerms).not.toHaveBeenCalled();
});
