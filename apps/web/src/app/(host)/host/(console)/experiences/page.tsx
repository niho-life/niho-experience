import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { HostLiveExperiences } from "@/components/host/HostLiveExperiences";
import { HostPublicationWorkspace } from "@/components/host/HostPublicationWorkspace";
import { HostPublishProgress } from "@/components/host/HostPublishProgress";
import { HostRegisterPrompt } from "@/components/host/HostRegisterPrompt";
import { HOST_SURFACE } from "@/components/host/host-ui";
import { HostPageBody, PageHead, StatusPill } from "@/components/host/ui";
import { hostPageContext, loadHostConsoleData, loadHostReviews } from "@/host/data";
import { loadExperienceRatings } from "@/host/experience-ratings-server";
import { experienceMeta } from "@/host/format";
import { experiencePath } from "@/host/home";
import { experienceRating, reviewsHref } from "@/host/reviews";
import { LISTING_STATUS } from "@/host/status";
import { withProvider } from "@/lib/host/routes";
import { providerPagesEnabled } from "@/lib/host/provider-pages-server";
import { config } from "@/lib/config";
import { screenProviderId } from "@/lib/host/api-path";

export const metadata: Metadata = { title: "体験" };

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * 体験 (mock v2): every experience page of the provider with its one listing state and, once it
 * has published reviews, their average and count, which open レビュー for that experience (#108).
 * The row opens the editor through its title (its link covers the row); the reviews link sits on
 * top of it, never inside it. With provider operations on, the list is NIHO's pages (HostLiveExperiences) in the same
 * rows, with the ★ of the reviews kept in the experience DB for the OWNER (experience-ratings-server.ts).
 */
export default async function HostExperiencesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const context = await hostPageContext(await searchParams);
  if (!context) return null;
  const { provider, linkProviderId, providerNotFound } = context;
  if (!provider) return <HostRegisterPrompt title="体験" providerNotFound={providerNotFound} />;
  if (config.experienceHostPublicationApiEnabled) {
    return <HostPublicationWorkspace key={provider.id} providerId={screenProviderId(context)} owner={provider.memberRole === "OWNER"} publicSiteOrigin={new URL(config.siteUrl).origin} embedEnabled={config.embedEnabled} pageNotice={providerNotFound ? "指定されたホストを開けませんでした。利用できる体験を表示しています。" : undefined} />;
  }
  if (providerPagesEnabled()) {
    return <HostLiveExperiences providerId={provider.id} linkProviderId={linkProviderId} ratings={await loadExperienceRatings(provider)} providerNotFound={providerNotFound} />;
  }
  const { experiences } = await loadHostConsoleData(provider);
  const reviews = loadHostReviews(provider).list;
  const ratingOf = (id: string) => (reviews.status === "ready" ? experienceRating(reviews.reviews, id) : null);

  return (
    <HostPageBody>
      <PageHead title="体験" dock />
      {providerNotFound ? <p role="alert" className="mb-4 rounded-2xl bg-warn-pale px-4 py-3 text-warn">指定されたホストを開けませんでした。利用できる体験を表示しています。</p> : null}
      {provider.memberRole === "OWNER" ? <HostPublishProgress hostName={provider.displayName} linkProviderId={linkProviderId} initialProducts={experiences.map((experience) => ({ id: experience.id, title: experience.title, status: experience.status === "live" ? "PUBLISHED" : "DRAFT", publicationBlockers: experience.status === "live" ? [] : experience.missing, pageBlockers: experience.missing, bookingBlockers: experience.missing, bookingOpen: experience.status === "live" }))} /> : null}
      <section aria-label="体験の一覧">
        {experiences.length ? (
          <ul className="grid gap-7 md:grid-cols-2 lg:grid-cols-3">
            {experiences.map((experience) => {
              const rating = ratingOf(experience.id);
              return (
                <li key={experience.id} className="relative min-w-0">
                  <div className="relative aspect-[1/0.93] overflow-hidden rounded-[26px] bg-sand">
                    {experience.cover ? <Image src={experience.cover} alt="" fill sizes="(max-width: 767px) calc(100vw - 48px), (max-width: 1023px) 45vw, 30vw" unoptimized className="object-cover" /> : null}
                    <span className="absolute top-3.5 left-3.5"><StatusPill status={LISTING_STATUS[experience.status]} /></span>
                  </div>
                  <div className="min-w-0">
                    <Link
                      href={withProvider(experiencePath(experience.id), linkProviderId)}
                      className="mt-3 block min-h-6 text-base leading-[1.4] font-medium [overflow-wrap:anywhere] after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-[26px] focus-visible:after:outline-3 focus-visible:after:outline-moss"
                    >
                      {experience.title || "題名なし"}
                    </Link>
                    <p className="text-sm leading-normal text-muted">{experienceMeta(experience)}</p>
                    {rating ? (
                      <Link
                        href={withProvider(reviewsHref({ experience: experience.id }), linkProviderId)}
                        className="relative z-[1] inline-block min-h-6 text-[0.78125rem] leading-6 font-extrabold whitespace-nowrap text-ink-soft tabular-nums underline-offset-2 hover:text-ink hover:underline"
                      >
                        <span className="sr-only">レビュー </span>
                        <span aria-hidden="true">★ </span>
                        {rating.average}
                        <span className="sr-only"> 点</span> · {rating.count} 件
                      </Link>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className={`${HOST_SURFACE} px-4 py-6 text-muted md:px-5`}>まだ体験がありません。</p>
        )}
      </section>
    </HostPageBody>
  );
}
