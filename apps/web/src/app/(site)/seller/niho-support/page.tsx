import type { Metadata } from "next";
import { GuideBody } from "@/components/GuideBody";
import { approvedSalesTerms } from "@/lib/sales-terms-server";

export const metadata: Metadata = { title: "特定商取引法に基づく表記 | Seller information", robots: { index: false, follow: true } };

export default async function NihoSupportSellerPage() {
  const blocks = await approvedSalesTerms("NIHOサポートの体験予約");
  return <section className="container-page max-w-3xl space-y-6 py-12">
    <h1 className="text-title">特定商取引法に基づく表記 <span lang="en">/ Seller information</span></h1>
    <GuideBody blocks={blocks} />
  </section>;
}
