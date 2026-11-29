import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  config: { apiMode: "http" as "http" | "mock", experiencePublicationsEnabled: true, guestBookingEnabled: true, nihoSupportSalesEnabled: false },
  publications: {
    getPublicBySlug: vi.fn(),
    claimsSlug: vi.fn(),
    listPublic: vi.fn(),
    listClaimedSlugs: vi.fn(),
  },
  bookings: { publicBookingTerms: vi.fn() },
  disclosures: { getPublicBySlug: vi.fn() },
  members: { listPublicForExperiences: vi.fn() },
  hostBios: { getPublicBySlug: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: mocks.config }));
vi.mock("@/lib/experience/store-server", () => ({
  experiencePublicationRepository: () => mocks.publications,
  guestBookingRepository: () => mocks.bookings,
  providerSellerDisclosureRepository: () => mocks.disclosures,
  providerHostBioRepository: () => mocks.hostBios,
  memberProfileRepository: () => mocks.members,
}));

import { getSitePublicExperience, bookingRouteAllowedForSlug, listSitePublicExperiences, projectSitePublicSaleTerms } from "./site-publications";
import { siteSellerInformationHref } from "./site-seller-information";

const publication = {
  slug: "local-seller-experience",
  publicTitle: "A local experience",
  content: { lead: "Synthetic lead", description: "Synthetic description", facts: { language: "English" }, highlights: [], included: [], notIncluded: [], knowBeforeYouGo: [], notSuitableFor: [], timeline: [] },
  currency: "JPY",
  unitAmount: 4_000,
  sellerDisplayName: "Synthetic seller",
  bookingAvailable: true,
  meetingOverview: null,
  meetingPointDisclosure: "AFTER_BOOKING",
  meetingPoint: null,
  photos: [],
  publishedAtUtc: "2026-11-04T00:00:00.000Z",
};
const terms = {
  providerId: "internal-provider",
  productId: "internal-product",
  title: "A local experience",
  currency: "JPY",
  sellerDisplayName: "Synthetic seller",
  offers: [{ id: "offer-one", cancellationPolicy: { code: "CUSTOM", freeCancellationHoursBefore: null }, minimumChargeableParticipants: 2 }],
  conditionsVersion: null,
};

describe("Experience site publication selection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(mocks.config, { apiMode: "http", experiencePublicationsEnabled: true, guestBookingEnabled: true, nihoSupportSalesEnabled: false });
    mocks.publications.getPublicBySlug.mockResolvedValue(publication);
    mocks.publications.claimsSlug.mockResolvedValue(false);
    mocks.publications.listPublic.mockResolvedValue([publication]);
    mocks.publications.listClaimedSlugs.mockResolvedValue([publication.slug, "stopped-experience"]);
    mocks.bookings.publicBookingTerms.mockResolvedValue(terms);
    mocks.disclosures.getPublicBySlug.mockResolvedValue({ method: "NATIVE", sellerKind: "BUSINESS", sellerDisplayName: "Synthetic seller", representativeName: "Rep", publicAddress: "Addr", publicPhone: "0300000000", publicEmail: "a@example.test" });
    mocks.members.listPublicForExperiences.mockResolvedValue(new Map());
    mocks.hostBios.getPublicBySlug.mockResolvedValue({ ja: "合成の紹介文", en: "Synthetic bio" });
  });

  it("projects native sale terms without Experience IDs and keeps stopped slugs reserved", async () => {
    const published = await getSitePublicExperience(publication.slug);
    expect(published).toEqual({ kind: "published", item: {
      publication,
      saleTerms: expect.objectContaining({ sellerDisplayName: "Synthetic seller", offers: terms.offers }),
      sellerDisclosure: { method: "NATIVE", sellerKind: "BUSINESS", sellerDisplayName: "Synthetic seller", representativeName: "Rep", publicAddress: "Addr", publicPhone: "0300000000", publicEmail: "a@example.test" },
      hostBio: { ja: "合成の紹介文", en: "Synthetic bio" },
      memberProfiles: [],
    } });
    expect(mocks.hostBios.getPublicBySlug).toHaveBeenCalledWith(publication.slug);
    expect(published?.kind === "published" ? published.item.saleTerms : null).not.toHaveProperty("providerId");
    expect(published?.kind === "published" ? published.item.saleTerms : null).not.toHaveProperty("productId");

    mocks.publications.getPublicBySlug.mockResolvedValue(null);
    mocks.publications.claimsSlug.mockResolvedValue(true);
    expect(await getSitePublicExperience("stopped-experience")).toEqual({ kind: "reserved" });
    expect(mocks.bookings.publicBookingTerms).toHaveBeenCalledTimes(1);
  });

  it("closes legacy sale terms across the page and booking routes in two-plan mode without exposing the internal plan", async () => {
    mocks.config.nihoSupportSalesEnabled = true;
    const saleTerms = { ...terms, currency: "JPY" as const, offers: [] };
    expect(projectSitePublicSaleTerms({ ...saleTerms, salesPlan: "MANAGED_20" })).toBeNull();
    expect(projectSitePublicSaleTerms({ ...saleTerms, salesPlan: "SUPPORTED_15" })).toBeNull();
    expect(projectSitePublicSaleTerms(saleTerms)).toBeNull();
    for (const salesPlan of ["INDEPENDENT_10", "NIHO_SUPPORT_15"] as const) {
      const bookingContact = salesPlan === "NIHO_SUPPORT_15" ? "NIHO_SUPPORT" as const : "PROVIDER" as const;
      const projected = projectSitePublicSaleTerms({ ...saleTerms, salesPlan, bookingContact });
      expect(projected).not.toBeNull();
      expect(projected).not.toHaveProperty("salesPlan");
      expect(projected).toHaveProperty("bookingContact", bookingContact);
      expect(JSON.stringify(projected)).not.toMatch(/internal-provider|internal-product|nihoAccountRef|stripeConnectAccountRef|guestEmail/);
    }
    mocks.bookings.publicBookingTerms.mockResolvedValueOnce({ ...saleTerms, salesPlan: "MANAGED_20" });
    expect(await bookingRouteAllowedForSlug(publication.slug)).toBe(false);
  });

  it("keeps only the configured old 10% sale and its consent version in two-plan mode", async () => {
    Object.assign(mocks.config, { nihoSupportSalesEnabled: true, legacyDirectProductHash: createHash("sha256").update(JSON.stringify([terms.providerId, terms.productId])).digest("hex") });
    try {
      const sale = { ...terms, currency: "JPY" as const, offers: [], legacyDirect10: true as const };
      expect(projectSitePublicSaleTerms(sale)).toMatchObject({ consentVersion: "2026-10-01" });
      expect(projectSitePublicSaleTerms(sale)).not.toHaveProperty("legacyDirect10");
      expect(projectSitePublicSaleTerms({ ...sale, providerId: "another-provider" })).toBeNull();
      expect(projectSitePublicSaleTerms({ ...sale, productId: "another-product" })).toBeNull();
      expect(projectSitePublicSaleTerms({ ...terms, currency: "JPY", offers: [] })).toBeNull();
      mocks.bookings.publicBookingTerms.mockResolvedValue(sale);
      expect(await bookingRouteAllowedForSlug(publication.slug)).toBe(true);
      mocks.publications.getPublicBySlug.mockResolvedValue({ ...publication, bookingAvailable: false });
      expect(await bookingRouteAllowedForSlug(publication.slug)).toBe(false);
    } finally {
      Object.assign(mocks.config, { legacyDirectProductHash: undefined });
    }
  });

  it("reads the selected member profiles in the requested language", async () => {
    const profiles = [{ slug: null, name: "合成の案内役", text: { intro: "Synthetic introduction." } }];
    mocks.members.listPublicForExperiences.mockResolvedValue(new Map([[publication.slug, profiles]]));
    expect(await getSitePublicExperience(publication.slug, "en")).toMatchObject({ item: { memberProfiles: profiles } });
    expect(mocks.members.listPublicForExperiences).toHaveBeenCalledWith([publication.slug], "en");
    mocks.members.listPublicForExperiences.mockRejectedValueOnce(new Error("profile store down"));
    expect(await getSitePublicExperience(publication.slug, "en")).toMatchObject({ item: { memberProfiles: [] } });
  });

  it("shows the page without a host bio when the bio read fails", async () => {
    mocks.hostBios.getPublicBySlug.mockRejectedValueOnce(new Error("bio store down"));
    const published = await getSitePublicExperience(publication.slug);
    expect(published?.kind).toBe("published");
    expect(published?.kind === "published" ? published.item.hostBio : undefined).toBeNull();
  });

  it("does not read host bios for catalog cards", async () => {
    const result = await listSitePublicExperiences();
    expect(result.experiences[0]?.hostBio).toBeNull();
    expect(mocks.hostBios.getPublicBySlug).not.toHaveBeenCalled();
  });

  it("reads locale-matched member profiles into both public catalogs", async () => {
    const englishProfiles = [{ slug: null, name: "合成の案内役", text: { role: "Guide", area: "Kamakura", quote: null, intro: "A synthetic guide." }, photo: { src: "/synthetic.jpg", alt: "合成の案内役", credit: null } }];
    const japaneseProfiles = [{ slug: null, name: "合成の案内役", text: { role: "案内人", area: "鎌倉", quote: null, intro: "合成の案内役です。" }, photo: { src: "/synthetic.jpg", alt: "合成の案内役", credit: null } }];
    mocks.members.listPublicForExperiences.mockResolvedValueOnce(new Map([[publication.slug, englishProfiles]]));
    const english = await listSitePublicExperiences("en");
    expect(mocks.members.listPublicForExperiences).toHaveBeenLastCalledWith([publication.slug], "en");
    expect(english.experiences[0]?.memberProfiles).toEqual(englishProfiles);

    mocks.members.listPublicForExperiences.mockResolvedValueOnce(new Map([[publication.slug, japaneseProfiles]]));
    const japanese = await listSitePublicExperiences("ja");
    expect(mocks.members.listPublicForExperiences).toHaveBeenLastCalledWith([publication.slug], "ja");
    expect(japanese.experiences[0]?.memberProfiles).toEqual(japaneseProfiles);
  });

  it("omits a disclosure when current sale terms name another seller", async () => {
    mocks.bookings.publicBookingTerms.mockResolvedValue({ ...terms, sellerDisplayName: "Different seller" });
    const published = await getSitePublicExperience(publication.slug);
    expect(published?.kind === "published" ? published.item.sellerDisclosure : undefined).toBeNull();
  });

  it("merges published items while returning claimed slugs only for server-side shadowing", async () => {
    const result = await listSitePublicExperiences();
    expect(result.experiences).toHaveLength(1);
    expect(result.experiences[0]?.saleTerms).not.toHaveProperty("providerId");
    expect(result.claimedSlugs).toEqual([publication.slug, "stopped-experience"]);
  });

  // 日本語を原文にした商品（#59）：英語側には出さず、日本語側にだけ出す。
  describe("Japanese-only publication", () => {
    const japaneseOnly = { ...publication, slug: "ja-first", japanese: { title: "合成の体験" }, japaneseOnly: true };
    const translated = { ...publication, slug: "translated", japanese: { title: "合成の訳" }, japaneseOnly: false };

    it("is reserved (a 404 page) in English and published in Japanese", async () => {
      mocks.publications.getPublicBySlug.mockResolvedValue(japaneseOnly);
      expect(await getSitePublicExperience("ja-first")).toEqual({ kind: "reserved" });
      expect(await getSitePublicExperience("ja-first", "en")).toEqual({ kind: "reserved" });
      expect((await getSitePublicExperience("ja-first", "ja"))?.kind).toBe("published");
      // Sale endpoints (availability, checkout) keep working: the Japanese booking uses them.
      expect(await bookingRouteAllowedForSlug("ja-first")).toBe(true);
    });

    it("is out of the English catalog but in the Japanese one, and its slug stays claimed", async () => {
      mocks.publications.listPublic.mockResolvedValue([japaneseOnly, translated]);
      mocks.publications.listClaimedSlugs.mockResolvedValue(["ja-first", "translated"]);
      const english = await listSitePublicExperiences();
      expect(english.experiences.map((item) => item.publication.slug)).toEqual(["translated"]);
      expect(english.claimedSlugs).toEqual(["ja-first", "translated"]);
      const japanese = await listSitePublicExperiences("ja");
      expect(japanese.experiences.map((item) => item.publication.slug)).toEqual(["ja-first", "translated"]);
    });

    it("a published English-only experience is not shown in Japanese", async () => {
      mocks.publications.getPublicBySlug.mockResolvedValue({ ...publication, japanese: null, japaneseOnly: false });
      expect(await getSitePublicExperience(publication.slug, "ja")).toEqual({ kind: "reserved" });
    });
  });

  it("keeps unpublished participation-condition text out of checkout", async () => {
    mocks.bookings.publicBookingTerms.mockResolvedValue({ ...terms, conditionsVersion: "c0".repeat(32) });
    const result = await getSitePublicExperience(publication.slug);
    expect(result?.kind === "published" ? result.item.saleTerms : undefined).toBeNull();
    expect(await bookingRouteAllowedForSlug(publication.slug)).toBe(false);
  });

  it("shows a page whose bookings are not open and keeps every booking route closed to it (#705)", async () => {
    const page = { ...publication, sellerDisplayName: null, bookingAvailable: false };
    mocks.publications.getPublicBySlug.mockResolvedValue(page);
    mocks.publications.listPublic.mockResolvedValue([page]);
    // Even if a sale read answered (it must not), the page's own flag keeps the guard closed: two independent locks.
    expect(await bookingRouteAllowedForSlug(page.slug)).toBe(false);
    mocks.bookings.publicBookingTerms.mockResolvedValue(null);
    const detail = await getSitePublicExperience(page.slug);
    expect(detail?.kind === "published" ? detail.item.publication.bookingAvailable : undefined).toBe(false);
    expect(detail?.kind === "published" ? detail.item.saleTerms : undefined).toBeNull();
    expect(detail?.kind === "published" ? detail.item.sellerDisclosure : undefined).toBeNull();
    const catalog = await listSitePublicExperiences();
    expect(catalog.experiences.map((entry) => entry.publication.slug)).toEqual([page.slug]);
    expect(catalog.experiences[0]?.saleTerms).toBeNull();
    expect(await bookingRouteAllowedForSlug(page.slug)).toBe(false);
  });

  it("does not consult Experience in mock or disabled publication mode", async () => {
    mocks.config.apiMode = "mock";
    expect(await getSitePublicExperience(publication.slug)).toBeNull();
    expect(await listSitePublicExperiences()).toEqual({ experiences: [], claimedSlugs: [] });
    expect(mocks.publications.getPublicBySlug).not.toHaveBeenCalled();
  });

  it("keeps every HTTP slug closed while public publication is off", async () => {
    mocks.config.experiencePublicationsEnabled = false;
    mocks.publications.getPublicBySlug.mockResolvedValueOnce(null);
    expect(await getSitePublicExperience("stopped-experience")).toEqual({ kind: "reserved" });
    expect((await listSitePublicExperiences()).experiences).toHaveLength(0);
    mocks.publications.getPublicBySlug.mockResolvedValueOnce(null);
    expect(await bookingRouteAllowedForSlug("sample-tea")).toBe(false);
    expect(await bookingRouteAllowedForSlug(publication.slug)).toBe(false);
  });
});

it("closes publication-off detail, catalog and sale paths without a legacy fallback", async () => {
  vi.clearAllMocks();
  mocks.config.experiencePublicationsEnabled = false;
  expect(await getSitePublicExperience(publication.slug)).toEqual({ kind: "reserved" });
  expect(await listSitePublicExperiences()).toEqual({ experiences: [], claimedSlugs: [] });
  expect(await bookingRouteAllowedForSlug(publication.slug)).toBe(false);
  expect(mocks.publications.getPublicBySlug).not.toHaveBeenCalled();
  expect(mocks.publications.listPublic).not.toHaveBeenCalled();
  expect(mocks.bookings.publicBookingTerms).not.toHaveBeenCalled();
});

describe("the sale terms of agent sales (#725)", () => {
  const terms = { providerId: "p", productId: "x", title: "T", currency: "JPY" as const, sellerDisplayName: "Sample Host", offers: [], conditionsVersion: null, salesPlanRevision: 1 };
  it("carries who takes the payment, and links the seller information to the host's own page, not a stored URL", () => {
    expect(projectSitePublicSaleTerms({ ...terms, paymentCollectedBy: "Synthetic NIHO Receiver KK" })).toMatchObject({ paymentCollectedBy: "Synthetic NIHO Receiver KK" });
    expect(projectSitePublicSaleTerms(terms)).not.toHaveProperty("paymentCollectedBy");
    const item = { publication: { slug: "sample-walk", sellerDisplayName: "Sample Host" }, saleTerms: projectSitePublicSaleTerms({ ...terms, paymentCollectedBy: "X" }),
      sellerDisclosure: { method: "NATIVE", sellerDisplayName: "Sample Host" }, hostBio: null } as never;
    expect(siteSellerInformationHref(item, "en")).toBe("/experiences/sample-walk/seller");
    expect(siteSellerInformationHref(item, "ja")).toBe("/ja/experiences/sample-walk/seller");
  });
});
