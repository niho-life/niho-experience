import { GuideBody } from "@/components/GuideBody";
import { BOOKING_TERMS_VERSION } from "@/lib/sales-terms";
import { approvedSalesTerms } from "@/lib/sales-terms-server";

export async function BookingTermsPage({ locale }: { locale: "en" | "ja" }) {
  const ja = locale === "ja";
  const blocks = await approvedSalesTerms(ja ? "日本語" : "English");
  return <section className="container-page max-w-3xl space-y-6 py-12">
    <h1 className="text-title">{ja ? "体験の予約条件" : "Experience booking terms"}</h1>
    <p className="text-muted text-meta">{ja ? "同意版" : "Version"} {BOOKING_TERMS_VERSION}</p>
    <GuideBody blocks={blocks} />
  </section>;
}
