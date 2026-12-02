import "server-only";
import type { SitePublicationReads, SitePublicationSettings } from "@/components/pages/SitePublicationView";
import { config } from "@/lib/config";
import { loadClassificationOf } from "@/lib/experience-categories-server";
import type { SitePublicExperience } from "@/lib/experience/site-publications";
import { relatedSiteExperienceCards } from "@/lib/experience/site-related";
import { siteBookingLeadHours, siteNextDates } from "@/lib/guest-booking-source";
import { guidesAboutExperience } from "@/lib/guide-registry";
import { getLiveReviews } from "@/lib/journey";
import { translationNoticeShown } from "@/lib/translation-notice";

/*
 * What the experience page reads besides the publication, and the settings it shows by (#840). The public page and the host's view of it read them here.
 */

export const NO_GUIDES: SitePublicationReads["relatedGuides"] = { guides: [], draftSlugs: [] };

/** The server's settings the page shows by (#840): read here, passed to the view. */
export function sitePublicationSettings(): SitePublicationSettings {
  return {
    siteUrl: config.siteUrl,
    bookingsEnabled: config.bookingsEnabled,
    guestBookingEnabled: config.guestBookingEnabled,
    guestQuestionsEnabled: config.guestQuestionsEnabled,
    groupInquiryEnabled: config.groupInquiryEnabled,
    peoplePagesEnabled: config.peoplePagesEnabled,
    nihoWebOrigin: config.nihoWebOrigin,
    translationNotice: translationNoticeShown(config),
  };
}

/**
 * What the page reads besides the publication (#840). The same reads, in the same conditions, as the page always made:
 * reviews; the next dates and when the next one stops taking bookings (#146), read from the experience DB as the booking page reads them,
 * only where a guest can book (otherwise there is nothing to book by, and a failed read shows none); guides (English only for now) and
 * other experiences (both languages), both optional and never breaking the page; the classification.
 */
export async function loadSitePublicationReads(item: SitePublicExperience, locale: "en" | "ja"): Promise<SitePublicationReads> {
  const { publication, saleTerms } = item;
  const ja = locale === "ja";
  const offers = saleTerms?.offers ?? [];
  const reviews = await getLiveReviews(publication.slug);
  const nextDates = config.bookingsEnabled && config.guestBookingEnabled && offers.length ? await siteNextDates(publication.slug) : [];
  const [relatedGuides, relatedCards, classification] = await Promise.all([
    ja ? NO_GUIDES : guidesAboutExperience(publication.slug).catch(() => NO_GUIDES),
    relatedSiteExperienceCards(publication.slug, locale),
    loadClassificationOf(publication.slug),
  ]);
  const leadHours = nextDates.length ? await siteBookingLeadHours(publication.slug) : null;
  return { reviews, nextDates, leadHours, relatedGuides, relatedCards, classification };
}

