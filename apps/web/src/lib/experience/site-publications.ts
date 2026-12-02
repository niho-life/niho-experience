import "server-only";
import { cache } from "react";
import type { PublicExperiencePublication, PublicHostBio, PublicMemberProfile, PublicSellerDisclosure } from "@niho-experience/experience-store";
import { legacyDirectConsentVersion, type PublicBookingTerms } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { experiencePublicationRepository, guestBookingRepository, memberProfileRepository, providerHostBioRepository, providerSellerDisclosureRepository } from "@/lib/experience/store-server";

/** Public checkout terms without the internal Experience provider/product keys. */
export type SitePublicSaleTerms = Omit<PublicBookingTerms, "providerId" | "productId" | "salesPlan" | "legacyDirect10"> & { readonly consentVersion?: string };
export type SitePublicOffer = SitePublicSaleTerms["offers"][number];
export type SitePublicExperience = {
  readonly publication: PublicExperiencePublication;
  readonly saleTerms: SitePublicSaleTerms | null;
  readonly sellerDisclosure: PublicSellerDisclosure | null;
  /** ホスト紹介文 (#146), read for the detail page only; catalog cards carry null. */
  readonly hostBio: PublicHostBio | null;
  readonly memberProfiles?: readonly PublicMemberProfile[];
};
export type SitePublicExperienceLookup =
  | { readonly kind: "published"; readonly item: SitePublicExperience }
  | { readonly kind: "reserved" }
  | null;
export type SitePublicCatalog = {
  readonly experiences: readonly SitePublicExperience[];
  /** Kept server-side to prevent a stopped/draft Experience slug from revealing a same-slug NIHO item. */
  readonly claimedSlugs: readonly string[];
};

export function projectSitePublicSaleTerms(terms: PublicBookingTerms | null): SitePublicSaleTerms | null {
  // The current publication checkout has no participation-conditions manuscript to show.
  // A versioned condition cannot be agreed to until its text is part of this read model.
  if (!terms || terms.conditionsVersion !== null) return null;
  // #712: the already published Dinner stays on its existing Direct sale and consent when the new plans open.
  const legacyConsentVersion = legacyDirectConsentVersion(terms, config.legacyDirectProductHash);
  if (config.nihoSupportSalesEnabled && !legacyConsentVersion && terms.salesPlan !== "INDEPENDENT_10" && terms.salesPlan !== "NIHO_SUPPORT_15") return null;
  return {
    consentVersion: legacyConsentVersion ?? config.guestBookingConsentVersion,
    title: terms.title,
    currency: terms.currency,
    sellerDisplayName: terms.sellerDisplayName,
    sellerDisclosureUrl: terms.sellerDisclosureUrl,
    ...(terms.bookingContact === undefined ? {} : { bookingContact: terms.bookingContact }),
    ...(terms.paymentCollectedBy === undefined ? {} : { paymentCollectedBy: terms.paymentCollectedBy }),
    ...(terms.salesPlanRevision === undefined ? {} : { salesPlanRevision: terms.salesPlanRevision }),
    offers: terms.offers,
    conditionsVersion: terms.conditionsVersion,
  };
}
/** The bio is optional page content: an unavailable store or a failed read shows no bio and never breaks the page. */
async function readHostBio(slug: string): Promise<PublicHostBio | null> {
  try {
    return await providerHostBioRepository()?.getPublicBySlug(slug) ?? null;
  } catch {
    return null;
  }
}

/**
 * 日本語を原文にした商品（#59）は英語側の公開面に出さない。英語の読み取りでは「予約済みの slug」として扱い、
 * 英語の詳細・予約は 404 になる（同じ slug の NIHO の体験も出さない）。
 */
export type SitePublicLocale = "en" | "ja";
const visibleInLocale = (publication: PublicExperiencePublication, locale: SitePublicLocale): boolean =>
  locale === "ja" ? publication.japanese !== null : !publication.japaneseOnly;

/** Read the Experience-owned published manuscript and, when enabled, its current sale terms. */
export async function getSitePublicExperience(slug: string, locale: SitePublicLocale = "en"): Promise<SitePublicExperienceLookup> {
  if (config.apiMode !== "http") return null;
  if (!config.experiencePublicationsEnabled) return { kind: "reserved" };
  const publications = experiencePublicationRepository();
  if (!publications) throw new Error("Experience public publication store is unavailable.");
  const publication = await publications.getPublicBySlug(slug);
  if (!publication || !visibleInLocale(publication, locale)) return { kind: "reserved" };
  return { kind: "published", item: await sitePublicExperienceFor(publication, locale) };
}

/**
 * Whether the page has this language (#840 uses it for the host's view): Japanese needs the Japanese manuscript; a Japanese-only experience has no English page.
 */
export function sitePublicationHasLocale(publication: PublicExperiencePublication, locale: SitePublicLocale): boolean {
  return visibleInLocale(publication, locale);
}

/**
 * The page's experience around one publication: its current sale terms, the seller line, the host's bio and members, read by its slug as the public
 * page reads them. The public page and the host's view of it (#840) assemble it here, the same way.
 */
export async function sitePublicExperienceFor(publication: PublicExperiencePublication, locale: SitePublicLocale): Promise<SitePublicExperience> {
  const slug = publication.slug;
  const bookings = guestBookingRepository();
  const terms = bookings ? await bookings.publicBookingTerms(slug) : null;
  const disclosures = providerSellerDisclosureRepository();
  const disclosure = disclosures ? await disclosures.getPublicBySlug(slug) : null;
  const saleTerms = projectSitePublicSaleTerms(terms);
  const [hostBio, profiles] = await Promise.all([readHostBio(slug), readMemberProfiles([slug], locale)]);
  return {
    publication,
    saleTerms,
    sellerDisclosure: publication.bookingAvailable && disclosure && (!saleTerms || saleTerms.sellerDisplayName === disclosure.sellerDisplayName) ? disclosure : null,
    hostBio,
    memberProfiles: profiles.get(slug) ?? [],
  };
}

async function readMemberProfiles(slugs: readonly string[], locale: SitePublicLocale): Promise<ReadonlyMap<string, readonly PublicMemberProfile[]>> {
  try {
    return await memberProfileRepository()?.listPublicForExperiences(slugs, locale) ?? new Map();
  } catch {
    return new Map();
  }
}

/**
 * List the public Experience pages. A page without open bookings is listed too (with `saleTerms: null`, and no seller);
 * it is never sold: the catalog only decides what to show, the booking routes and checkout decide what can be bought.
 */
export const listSitePublicExperiences = cache(async (locale: SitePublicLocale = "en"): Promise<SitePublicCatalog> => {
  if (config.apiMode !== "http") return { experiences: [], claimedSlugs: [] };
  if (!config.experiencePublicationsEnabled) return { experiences: [], claimedSlugs: [] };
  const publications = experiencePublicationRepository();
  if (!publications) throw new Error("Experience public publication store is unavailable.");
  const claimedSlugs = await publications.listClaimedSlugs();
  const items = (await publications.listPublic()).filter((publication) => visibleInLocale(publication, locale));
  const disclosures = providerSellerDisclosureRepository();
  const profiles = await readMemberProfiles(items.map((item) => item.slug), locale);
  if (!config.guestBookingEnabled) return {
    experiences: await Promise.all(items.map(async (publication) => ({ publication, saleTerms: null, sellerDisclosure: disclosures && publication.bookingAvailable ? await disclosures.getPublicBySlug(publication.slug) : null, hostBio: null, memberProfiles: profiles.get(publication.slug) ?? [] }))),
    claimedSlugs,
  };
  const bookings = guestBookingRepository();
  if (!bookings) throw new Error("Experience public sales store is unavailable.");
  const sales = await Promise.all(items.map(async (publication) => {
    const [terms, disclosure] = await Promise.all([
      bookings.publicBookingTerms(publication.slug),
      disclosures ? disclosures.getPublicBySlug(publication.slug) : null,
    ]);
    const saleTerms = projectSitePublicSaleTerms(terms);
    return { publication, saleTerms, sellerDisclosure: publication.bookingAvailable && disclosure && (!saleTerms || saleTerms.sellerDisplayName === disclosure.sellerDisplayName) ? disclosure : null, hostBio: null, memberProfiles: profiles.get(publication.slug) ?? [] };
  }));
  return { experiences: sales, claimedSlugs };
});

/**
 * The guard of every HTTP BOOKING route (booking terms, sale terms, availability, checkout, the booking page; #705). It is
 * not the guard of the detail page or the catalog: a page can be public without bookings. Bookings need the page AND an
 * open sale version (the page says `bookingAvailable`) AND current sale terms. The store re-checks all of it from the
 * database on every checkout, so this is the second lock, not the only one.
 */
export async function bookingRouteAllowedForSlug(slug: string): Promise<boolean> {
  if (config.apiMode !== "http") return true;
  if (!config.experiencePublicationsEnabled) return false;
  const publications = experiencePublicationRepository();
  if (!publications) throw new Error("Experience public publication store is unavailable.");
  const publication = await publications.getPublicBySlug(slug);
  if (!publication || !publication.bookingAvailable) return false;
  const bookings = guestBookingRepository();
  if (!bookings) throw new Error("Experience public sales store is unavailable.");
  return projectSitePublicSaleTerms(await bookings.publicBookingTerms(slug)) !== null;
}
