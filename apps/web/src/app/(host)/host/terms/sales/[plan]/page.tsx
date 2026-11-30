import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GuideBody } from "@/components/GuideBody";
import { HostEntranceHeader } from "@/components/host/HostEntrance";
import { HOST_HEADING } from "@/components/host/host-ui";
import { config } from "@/lib/config";
import { INDEPENDENT_SALES_TERMS_VERSION, NIHO_SUPPORT_TERMS_VERSION } from "@/lib/sales-terms";
import { approvedSalesTerms } from "@/lib/sales-terms-server";

export const metadata: Metadata = { title: "販売プランの条件", robots: { index: false, follow: false } };

export default async function SalesTermsPage({ params }: { params: Promise<{ plan: string }> }) {
  const { plan } = await params;
  if (!config.nihoSupportSalesEnabled || (plan !== "independent" && plan !== "niho-support")) notFound();

  const support = plan === "niho-support";
  const title = support ? "NIHOサポート 15%の条件" : "独立販売 10%の条件";
  const version = support ? config.nihoSupportAgreementVersion : config.hostIndependentSalesAgreementVersion;
  const approved = version === (support ? NIHO_SUPPORT_TERMS_VERSION : INDEPENDENT_SALES_TERMS_VERSION);
  const officialBlocks = approved ? await approvedSalesTerms(support ? "NIHOサポート15%のホスト委託条件" : "独立販売10%のホスト同意") : null;
  const sections = support ? [
    { title: "販売と顧客対応", body: `${config.nihoSupportSellerLegalName}が旅行者に販売し、NIHOのStripeで代金を受け取ります。問い合わせ、日付変更、取消、返金と異議申立てはNIHO事務局が対応します。` },
    { title: "体験を開催する", body: "ホストは体験の掲載内容と開催日程を管理し、合意した体験を提供します。開催を変更する場合や、事故・安全上の懸念がある場合は事務局へ連絡してください。事務局が共有する予約情報は、体験の実施と安全対応に使用してください。" },
    { title: "報酬を受け取る", body: "決済額から確定した返金等を引いた売上の15%（円未満切り捨て）がNIHOの取り分です。決済手数料を含みます。残りを日本時間の開催月で集計し、銀行休業日を見込んで翌月15日までに指定の銀行口座に振り込みます。販売用のStripeアカウントは不要です。報酬を受け取るには、受取口座の登録と確認が必要です。" },
    { title: "支払明細と確認", body: "事務局は受取口座が確認できない場合に連絡します。支払後に返金や異議申立てが確定した場合は、元の予約と明細を照合し、訂正や調整の案内をします。" },
  ] : [
    { title: "販売と顧客対応", body: "ホストが旅行者への販売者となります。ご自身のStripeアカウントで決済し、問い合わせ、日付変更、取消、返金と異議申立てを担当します。旅行者に示した予約条件に従って対応してください。" },
    { title: "手数料と入金", body: "NIHOへの手数料は10%で、決済手数料を含みます。売上はご自身のStripeの入金設定に従って銀行口座に入金されます。Stripeアカウントと販売者情報の管理はホストが行います。" },
    { title: "体験を開催する", body: "ホストが掲載内容、料金、開催日程を管理し、体験を提供します。開催を変更する場合は、旅行者に案内してください。" },
  ];
  return (
    <>
      <HostEntranceHeader />
      <main id="main" className="mx-auto w-full max-w-xl px-4 py-10 sm:py-14">
        <h1 className={["text-title", (`${HOST_HEADING} `)].filter(Boolean).join(" ")}>{title}</h1>
        <p className="mt-2 text-body text-muted">同意版 {version}</p>
        {officialBlocks ? <div className="mt-8"><GuideBody blocks={officialBlocks} /></div> : <>
        <p role="note" className="mt-4 rounded-xl bg-warn-pale p-3 text-body">ステージングで予約受付を確認するための条件です。</p>
        <div className="mt-8 grid gap-6">
          {sections.map(({ title: heading, body }) => (
            <section key={heading}>
              <h2 className={["text-section", (`${HOST_HEADING} `)].filter(Boolean).join(" ")}>{heading}</h2>
              <p className="mt-2 text-muted">{body}</p>
            </section>
          ))}
        </div>
        </>}
      </main>
    </>
  );
}
