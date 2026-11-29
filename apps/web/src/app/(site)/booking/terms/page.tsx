import type { Metadata } from "next";
import { BookingTermsPage } from "@/components/pages/BookingTermsPage";

export const metadata: Metadata = { title: "Experience booking terms", robots: { index: false, follow: true } };

export default function Page() {
  return <BookingTermsPage locale="en" />;
}
