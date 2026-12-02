import type { Metadata } from "next";
import { HostEmptyState } from "@/components/host/HostEmptyState";
import { HostNotice } from "@/components/host/HostNotice";
import { HostRegisterPrompt } from "@/components/host/HostRegisterPrompt";
import { HostReloadAction } from "@/components/host/HostReload";
import { HostReviews } from "@/components/host/HostReviews";
import { HostSubHeader } from "@/components/host/HostSubHeader";
import { HostPageBody, PageHead } from "@/components/host/ui";
import { hostPageContext, loadHostReviews } from "@/host/data";
import { GUEST_REVIEW_LOAD_FAILED_TEXT, GUEST_REVIEW_OWNER_ONLY_TEXT, loadGuestReviews } from "@/host/guest-reviews-server";
import { HOST_MENU_PATH, HOST_REVIEWS_PATH } from "@/lib/host/routes";
import { withShownHost } from "@/host/shown-host";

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
        <HostEmptyState title={title} text={body} action={retryHref ? <HostReloadAction href={retryHref} primary /> : undefined} />
      </HostPageBody>
    </>
  );
}

/**
 * レビュー (#108): every review of the provider's experiences (each published when written), with the
 * replies and reports. A screen under メニュー, phones go back with "‹ メニュー".
 * The client screen reads `?experience=` and `#review-{id}` itself.
 */
async function HostReviewsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const context = await hostPageContext(await searchParams);
  // The console layout shows sign-in, refresh and error states.
  if (!context) return null;
  const { provider, providerNotFound } = context;
  if (!provider) return <HostRegisterPrompt title="レビュー" providerNotFound={providerNotFound} />;
  const homeHref = HOST_MENU_PATH;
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
        providerId={provider.id}
        pageNotice={pageNotice}
        live={{ revisions: live.revisions, nextCursor: live.nextCursor, counts: live.counts }}
      />
    );
  }
  if (live.status === "error") return <ReviewsUnavailable homeHref={homeHref} title="レビューを読み込めませんでした" body={GUEST_REVIEW_LOAD_FAILED_TEXT} pageNotice={pageNotice} retryHref={HOST_REVIEWS_PATH} />;
  if (live.status === "owner-only") return <ReviewsUnavailable homeHref={homeHref} title={GUEST_REVIEW_OWNER_ONLY_TEXT} body="オーナーのアカウントでログインすると、レビューを読んで返信できます。" pageNotice={pageNotice} />;
  const { list, experiences, now } = loadHostReviews(provider);
  if (list.status === "unavailable") return <ReviewsUnavailable homeHref={homeHref} pageNotice={pageNotice} />;
  return (
    // Keyed by provider: another provider's reviews start from their own list.
    <HostReviews key={provider.id} reviews={list.reviews} experiences={experiences} now={now} providerId={provider.id} pageNotice={pageNotice} />
  );
}

// The frame takes its host from the page it is around (#964).
export default withShownHost(HostReviewsPage);
