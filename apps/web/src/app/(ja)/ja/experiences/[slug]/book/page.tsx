import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { BookingSummaryHeader } from "@/components/BookingSummaryHeader";
import { loadClassificationOf } from "@/lib/experience-categories-server";
import { BookingPageContent } from "@/components/pages/BookingPageContent";
import { SitePublicationBooking } from "@/components/pages/SitePublicationBooking";
import { attributionEnabled } from "@/lib/attribution-enabled";
import { config } from "@/lib/config";
import { getSitePublicExperience } from "@/lib/experience/site-publications";
import type { SearchParams } from "@/lib/filters";
import { siteBookingSelectionFromSearch } from "@/lib/experience/site-booking-selection";

export const metadata: Metadata = { title: "予約", robots: { index: false, follow: false } };

export default async function JapaneseBookPage(props: { params: Promise<{ slug: string }>; searchParams: Promise<SearchParams> }) {
  if (config.apiMode === "http") {
    const local = await getSitePublicExperience((await props.params).slug, "ja");
    if (local?.kind !== "published" || !local.item.publication.japanese) notFound();
    if (!local.item.publication.bookingAvailable) redirect(`/ja/experiences/${encodeURIComponent(local.item.publication.slug)}`);
    const search = await props.searchParams;
    const initialSelection = siteBookingSelectionFromSearch(search);
    const slug = local.item.publication.slug;
    const classification = await loadClassificationOf(slug);
    return <div className="container-page max-w-3xl py-8 lg:max-w-6xl lg:py-12"><BookingSummaryHeader item={local.item} locale="ja" area={classification?.area ?? null} people={local.item.memberProfiles ?? []} /><SitePublicationBooking item={local.item} siteOrigin={new URL(config.siteUrl).origin} consentVersion={config.guestBookingConsentVersion} bookingsEnabled={config.bookingsEnabled && config.guestBookingEnabled} locale="ja" attributionEnabled={attributionEnabled()} initialSelection={initialSelection} checkoutCancelled={search.checkout === "cancelled"} /></div>;
  }
  return BookingPageContent({ ...props, locale: "ja" });
}
