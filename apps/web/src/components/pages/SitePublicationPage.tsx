import type { Metadata } from "next";
import { config } from "@/lib/config";
import { loadClassificationOf } from "@/lib/experience-categories-server";
import type { SiteDetailSelection } from "@/lib/experience/site-booking-selection";
import { siteBookingLeadHours, siteNextDates } from "@/lib/guest-booking-source";
import { guidesAboutExperience } from "@/lib/guide-registry";
import { publicMetadata } from "@/lib/public-metadata";
import { seoDescription } from "@/lib/seo-description";
import type { SitePublicExperience } from "@/lib/experience/site-publications";
import { relatedSiteExperienceCards } from "@/lib/experience/site-related";
import { getLiveReviews } from "@/lib/journey";
import { translationNoticeShown } from "@/lib/translation-notice";
import { SitePublicationView, type SitePublicationReads, type SitePublicationSettings } from "./SitePublicationView";

export function sitePublicationMetadata(item: SitePublicExperience, locale: "en" | "ja" = "en"): Metadata {
  const { publication } = item;
  const ja = locale === "ja";
  const canonical = `${config.siteUrl}${ja ? "/ja" : ""}/experiences/${encodeURIComponent(publication.slug)}`;
  const english = `${config.siteUrl}/experiences/${encodeURIComponent(publication.slug)}`;
  const japanese = `${config.siteUrl}/ja/experiences/${encodeURIComponent(publication.slug)}`;
  const base = publicMetadata(ja ? publication.japanese!.title : publication.publicTitle, seoDescription(ja ? publication.japanese!.lead : publication.content.lead), canonical);
  return {
    ...base,
    title: !ja && publication.slug === "community-dinner-with-locals"
      ? "Kamakura Cooking & Dinner with Locals"
      : base.title,
    // 日本語のみの商品には英語のページが無いので、hreflang の組を作らず canonical だけにする。
    alternates: publication.japaneseOnly
      ? { canonical }
      : { canonical, languages: publication.japanese && config.japaneseSiteEnabled ? { en: english, ja: japanese, "x-default": english } : { en: english, "x-default": english } },
    openGraph: { ...base.openGraph, locale: ja ? "ja_JP" : "en_US" },
    robots: config.indexingAllowed ? undefined : { index: false, follow: false },
  };
}

const NO_GUIDES: SitePublicationReads["relatedGuides"] = { guides: [], draftSlugs: [] };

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

/** The public experience page: reads what it needs, then draws it with `SitePublicationView` (the same view the host's editor shows, #840). */
export async function SitePublicationPage({ item, cancelled = false, locale = "en", initialSelection = null }: { item: SitePublicExperience; cancelled?: boolean; locale?: "en" | "ja"; initialSelection?: SiteDetailSelection | null }) {
  const reads = await loadSitePublicationReads(item, locale);
  return <SitePublicationView item={item} cancelled={cancelled} locale={locale} initialSelection={initialSelection} settings={sitePublicationSettings()} {...reads} />;
}
