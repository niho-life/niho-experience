import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BOOKING_LOOKUP_SECTION_ID } from "@niho/experience-presentation/v1";
import { FindBookingForm } from "@/components/FindBookingForm";
import { bookingPagesEnabled } from "@/lib/experience/booking-access-http";

// Never prerendered: the flags are read per request. next.config.ts sends no-store and noindex for /bookings.
export const dynamic = "force-dynamic";

export async function generateMetadata(props: LangQuery = {}): Promise<Metadata> {
  return { title: (await localeOf(props)) === "ja" ? "ご予約の確認" : "Find your booking", robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/** `?lang=ja` (the link in a Japanese booking's email) makes the pages that know no booking yet speak Japanese (#59). */
type LangQuery = { searchParams?: Promise<{ lang?: string | string[] }> };
const localeOf = async ({ searchParams }: LangQuery = {}) => ((await searchParams)?.lang === "ja" ? "ja" : "en") as "en" | "ja";


/**
 * "Find your booking" (#285 slice 6, docs/guest-booking.md): there are no traveler accounts and no list of bookings.
 * The guest gets a new link to each booking by email; the page says the same whatever the address.
 */
export default async function FindBookingPage(props: LangQuery = {}) {
  const locale = await localeOf(props);
  // Where the booking pages are off, the entrance everywhere ("予約の確認・変更", the link after payment) is still this address: the help page, which
  // explains how to find a booking, opens instead of a 404 (#885).
  if (!bookingPagesEnabled()) redirect(`${locale === "ja" ? "/ja" : ""}/help#${BOOKING_LOOKUP_SECTION_ID}`);
  const ja = locale === "ja";
  return (
    <div className="container-page max-w-2xl py-12" lang={ja ? "ja" : undefined}>
      <p className="hand">{ja ? "ご予約" : "your booking"}</p>
      <h1 className="mt-1 text-title">{ja ? "ご予約を確認する" : "Find your booking"}</h1>
      <p className="mt-3 text-muted">
        {ja
          ? "お申込みのメールアドレスを入力してください。このサイトでのご予約ごとに、確認用のリンクをメールでお送りします。キャンセルしたご予約も、体験の日から30日間は開けます。リンクは1回だけ、開いた端末でご予約を開けます。"
          : <>Enter the email address you booked with. We&apos;ll email you a link to each booking you made on this site, a cancelled one included for 30 days after the experience. Each link opens the booking once, on the device you open it on.</>}
      </p>
      <FindBookingForm locale={locale} />
    </div>
  );
}
