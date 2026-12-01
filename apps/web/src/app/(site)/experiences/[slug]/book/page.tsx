import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { BookingSummaryHeader } from "@/components/BookingSummaryHeader";
import { BookingPageContent } from "@/components/pages/BookingPageContent";
import { SitePublicationBooking } from "@/components/pages/SitePublicationBooking";
import { attributionEnabled } from "@/lib/attribution-enabled";
import { loadClassificationOf } from "@/lib/experience-categories-server";
import { config } from "@/lib/config";
import { getSitePublicExperience } from "@/lib/experience/site-publications";
import type { SearchParams } from "@/lib/filters";
import { siteBookingSelectionFromSearch } from "@/lib/experience/site-booking-selection";

export const metadata: Metadata = { title: "Your booking", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export const revalidate = 0;

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<SearchParams> };

export default async function BookPage(props: Props) {
  const local = await getSitePublicExperience((await props.params).slug);
  // A page whose bookings are not open yet has no booking step (#705): back to the page, which says so.
  if (local?.kind === "published" && !local.item.publication.bookingAvailable) redirect(`/experiences/${encodeURIComponent(local.item.publication.slug)}`);
  if (local?.kind === "published") {
    const search = await props.searchParams;
    const initialSelection = siteBookingSelectionFromSearch(search);
    const classification = await loadClassificationOf(local.item.publication.slug);
    return <div className="container-page max-w-3xl py-8 lg:max-w-6xl lg:py-12"><BookingSummaryHeader item={local.item} locale="en" area={classification?.area ?? null} /><SitePublicationBooking item={local.item} siteOrigin={new URL(config.siteUrl).origin} consentVersion={config.guestBookingConsentVersion} bookingsEnabled={config.bookingsEnabled && config.guestBookingEnabled} attributionEnabled={attributionEnabled()} initialSelection={initialSelection} checkoutCancelled={search.checkout === "cancelled"} /></div>;
  }
  if (local?.kind === "reserved") notFound();
  return BookingPageContent({ ...props, locale: "en" });
}
