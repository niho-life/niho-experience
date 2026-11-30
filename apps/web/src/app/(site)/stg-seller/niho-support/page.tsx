import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "販売者情報のテスト | Seller information test", robots: { index: false, follow: false } };

export default function StagingNihoSupportSellerPage() {
  if (!config.nihoSupportSalesEnabled) notFound();
  return <section className="container-page max-w-3xl space-y-4 py-12">
    <h1 className="text-title">販売者情報のテスト <span lang="en">/ Seller information test</span></h1>
    <p className="text-body">{config.nihoSupportSellerLegalName}</p>
    <p>ステージングで予約と返金を確認するための合成販売者です。支払いはStripeのテスト環境で処理されます。</p>
    <p lang="en">This sample seller is used to test reservations and refunds in staging. Stripe processes payments in its test environment.</p>
  </section>;
}
