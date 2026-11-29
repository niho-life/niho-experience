import type { Metadata } from "next";
import { BookingTermsPage } from "@/components/pages/BookingTermsPage";

export const metadata: Metadata = { title: "体験の予約条件", robots: { index: false, follow: true } };

export default function Page() {
  return <BookingTermsPage locale="ja" />;
}
