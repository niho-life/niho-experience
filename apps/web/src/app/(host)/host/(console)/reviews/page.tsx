import type { Metadata } from "next";
import { HostEmptyState } from "@/components/host/HostEmptyState";
import { HostNotice } from "@/components/host/HostNotice";
import { HostRegisterPrompt } from "@/components/host/HostRegisterPrompt";
import { HostReviews } from "@/components/host/HostReviews";
import { HostSubHeader } from "@/components/host/HostSubHeader";
import { hostActionClass } from "@/components/host/host-ui";
import { HostPageBody, PageHead } from "@/components/host/ui";
import { hostPageContext, loadHostReviews } from "@/host/data";
import { GUEST_REVIEW_LOAD_FAILED_TEXT, GUEST_REVIEW_OWNER_ONLY_TEXT, loadGuestReviews } from "@/host/guest-reviews-server";
import { HOST_MENU_PATH, HOST_REVIEWS_PATH, withProvider } from "@/lib/host/routes";

export const metadata: Metadata = { title: "レビュー" };

type SearchParams = Record<string, string | string[] | undefined>;

const UNAVAILABLE = {
  title: "この画面は準備中です",
  body: "予約者のレビューは、NIHO との接続ができしだいここで読み、返信できるようになります。",
};

/**
 * http mode until NIHO's API has the reviews (#87; niho-app#19314): nothing that pretends to work; also the live reviews' read failure.
 * A read that failed is not hidden: it says so and offers 読み直す (#843); 準備中 and オーナーだけ have nothing to press.
 */
function ReviewsUnavailable({ homeHref, title = UNAVAILABLE.title, body = UNAVAILABLE.body, pageNotice, retryHref }: { homeHref: string; title?: string; body?: string; pageNotice?: string; retryHref?: string }) {
  return (
    <>
      <HostSubHeader backHref={homeHref} backLabel="メニュー" title="" />
      <HostPageBody width="page">
        <PageHead title="レビュー" />
        {pageNotice ? <div className="mb-8"><HostNotice tone="stop">{pageNotice}</HostNotice></div> : null}
        <HostEmptyState title={title} text={body} action={retryHref ? <a href={retryHref} className={hostActionClass("primary")}>読み直す</a> : undefined} />
      </HostPageBody>
    </>
  );
}

/**
 * レビュー (#108): every review of the provider's experiences (each published when written), with the
 * replies and reports. A screen under メニュー, phones go back with "‹ メニュー".
 * The client screen reads `?experience=` and `#review-{id}` itself.
 */
export default async function HostReviewsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const context = await hostPageContext(await searchParams);
  // The console layout shows sign-in, refresh and error states.
  if (!context) return null;
  const { provider, linkProviderId, providerNotFound } = context;
  if (!provider) return <HostRegisterPrompt title="レビュー" providerNotFound={providerNotFound} />;
  const homeHref = withProvider(HOST_MENU_PATH, linkProviderId);
  const pageNotice = providerNotFound ? "指定されたホストを開けませんでした。利用できるレビューを表示しています。" : undefined;
  // 予約者のレビュー kept in the experience DB (#108): the OWNER's reviews, each shown (and open to a reply) from when it was written, a page at a time. While closed, the screen below.
  const live = await loadGuestReviews(provider);
  if (live.status === "live") {
    return (
      <HostReviews
        key={provider.id}
        reviews={live.reviews}
        experiences={live.experiences}
        now={live.now}
        linkProviderId={linkProviderId}
        providerId={provider.id}
        pageNotice={pageNotice}
        live={{ revisions: live.revisions, nextCursor: live.nextCursor, counts: live.counts }}
      />
    );
  }
  if (live.status === "error") return <ReviewsUnavailable homeHref={homeHref} title="レビューを読み込めませんでした" body={GUEST_REVIEW_LOAD_FAILED_TEXT} pageNotice={pageNotice} retryHref={withProvider(HOST_REVIEWS_PATH, linkProviderId)} />;
  if (live.status === "owner-only") return <ReviewsUnavailable homeHref={homeHref} title={GUEST_REVIEW_OWNER_ONLY_TEXT} body="オーナーのアカウントでログインすると、レビューを読んで返信できます。" pageNotice={pageNotice} />;
  const { list, experiences, now } = loadHostReviews(provider);
  if (list.status === "unavailable") return <ReviewsUnavailable homeHref={homeHref} pageNotice={pageNotice} />;
  return (
    // Keyed by provider: another provider's reviews start from their own list.
    <HostReviews key={provider.id} reviews={list.reviews} experiences={experiences} now={now} linkProviderId={linkProviderId} providerId={provider.id} pageNotice={pageNotice} />
  );
}
