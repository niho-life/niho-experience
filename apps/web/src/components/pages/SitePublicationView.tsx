import NextLink from "next/link";
import type { ComponentType, ReactNode } from "react";
import type { ExperienceClassification } from "@niho-experience/experience-domain";
import type { JourneyReviews, Occurrence } from "@niho-experience/api-client";
import type { Guide } from "@/content/guides";
import { TrackView as AnalyticsTrackView } from "@/components/Analytics";
import { TravelerMetricsView } from "@/components/TravelerMetrics";
import { AskHost as SiteAskHost } from "@/components/AskHost";
import { HostAboutSection, HostMonogram } from "@/components/HostAboutSection";
import { DesktopGallery, MobileGallery } from "@/components/DetailGallery";
import { ExperienceCardGrid, GuideTeasers } from "@/components/GuideBlocks";
import { CategoryIcon } from "@/components/CategoryIcon";
import { HandIcon } from "@/components/HandIcon";
import { JsonLd } from "@/components/JsonLd";
import { MapboxLocationMap as SiteMap } from "@/components/MapboxLocationMap";
import { SitePublicationDatePicker } from "@/components/pages/SitePublicationDatePicker";
import type { SiteDetailSelection } from "@/lib/experience/site-booking-selection";
import { Photo } from "@/components/Photo";
import { ReviewsSection as SiteReviewsSection } from "@/components/ReviewsSection";
import type { CardModel } from "@/lib/card-model";
import { areaLabel, categoryHand, categoryLabel } from "@/lib/experience-categories";
import { jaYen } from "@/lib/ja-catalog";
import { inquiryHref } from "@/lib/group-inquiry-entry";
import { detailGuideHeading, detailTokyoRailLine, localizedMeetingOverview, publicStationAccess } from "@/lib/detail-page";
import { detailGlanceRows, splitKnowBeforeNotes, type GlanceIcon } from "@/lib/detail-glance";
import { formatDuration, formatYen } from "@/lib/format";
import { iconForText } from "@/lib/themes";
import { cancellationLines, scheduleDescription } from "@/lib/experience/site-card-model";
import { providerImageFor } from "@/lib/experience/provider-image";
import { providerKindFor, providerNameFor } from "@/lib/experience/provider-name";
import type { SitePublicExperience } from "@/lib/experience/site-publications";
import { siteSellerInformationHref } from "@/lib/experience/site-seller-information";
import { askHostTarget } from "@/lib/journey-ui";
import { reviewDisplay, reviewHeadline } from "@/lib/reviews-ui";
import { reviewsForJsonLd, sitePublicationJsonLd } from "@/lib/structured-data";

/*
 * 体験の公開ページの見た目（#840）。props だけで描く：読み取り（レビュー・次の日程・関連・分類）と設定は、呼ぶ側が渡す。
 * server-only の物を import しないので、公開ページ（`SitePublicationPage` が読んで渡す）にも、ホストの編集の右側にも同じ部品で出せる。
 * 予約・リンク・計測・地図・レビュー・質問の部品は `parts` で差し替えられる（渡さなければ公開ページの部品）。
 * `editTargets` を渡したときだけ、各節に「◯◯を編集」のボタンを描く。公開ページは渡さないので、HTML は変わらない。
 */

/** The settings the page reads (the server's `config`, passed in so this file never imports it). */
export interface SitePublicationSettings {
  readonly siteUrl: string;
  readonly bookingsEnabled: boolean;
  readonly guestBookingEnabled: boolean;
  readonly guestQuestionsEnabled: boolean;
  readonly groupInquiryEnabled: boolean;
  readonly peoplePagesEnabled: boolean;
  readonly nihoWebOrigin: string;
  /** Whether a question to a host who sells on its own says it is machine-translated (`translationNoticeShown(config)`). */
  readonly translationNotice: boolean;
}

/** What the page reads besides the publication: read by `SitePublicationPage` (or the host's read-only view), the same way for both. */
export interface SitePublicationReads {
  readonly reviews: JourneyReviews | null;
  readonly nextDates: readonly Occurrence[];
  readonly leadHours: number | null;
  readonly relatedGuides: { readonly guides: Guide[]; readonly draftSlugs: readonly string[] };
  readonly relatedCards: CardModel[];
  readonly classification: ExperienceClassification | null;
}

/** The parts that book, link, count or reach out. The public page's own when not passed. */
export interface SitePublicationParts {
  readonly Link: ComponentType<{ href: string; className?: string; "aria-label"?: string; children?: ReactNode }>;
  readonly TrackView: typeof AnalyticsTrackView;
  /** 分析の数え始め (#945)：開いた・見えた節・見えている時間。ホストの編集のプレビューは、何もしないものに替える。 */
  readonly Metrics: typeof TravelerMetricsView;
  readonly DatePicker: typeof SitePublicationDatePicker;
  readonly AskHost: typeof SiteAskHost;
  readonly ReviewsSection: typeof SiteReviewsSection;
  readonly Map: typeof SiteMap;
}

const DEFAULT_PARTS: SitePublicationParts = {
  Link: NextLink, TrackView: AnalyticsTrackView, Metrics: TravelerMetricsView, DatePicker: SitePublicationDatePicker, AskHost: SiteAskHost, ReviewsSection: SiteReviewsSection, Map: SiteMap,
};

/** The parts of the page an editor can open (#840). */
export const SITE_PUBLICATION_EDIT_TARGETS = [
  "photos", "title", "language", "price", "party", "cancellation", "lead", "highlights", "description", "timeline", "included", "members", "meeting", "notes", "faq",
] as const;
export type SitePublicationEditTarget = typeof SITE_PUBLICATION_EDIT_TARGETS[number];
/** `label` is the whole name of the button (for example 「体験名を編集」); `onEdit` opens that item. */
export type SitePublicationEditTargets = Partial<Record<SitePublicationEditTarget, { readonly label: string; readonly onEdit: () => void }>>;

const EDIT_PART = "group/edit relative cursor-pointer";
const EDIT_OUTLINE = "pointer-events-none absolute -inset-2 rounded-2xl ring-2 ring-moss opacity-0 group-hover/edit:opacity-100 group-focus-within/edit:opacity-100";
const EDIT_BUTTONS = "absolute -top-4 right-0 z-10 flex gap-2 opacity-0 group-hover/edit:opacity-100 group-focus-within/edit:opacity-100";
const EDIT_BUTTON = "inline-flex min-h-11 items-center rounded-full bg-moss px-4 text-white shadow-[0_2px_8px_rgb(0_0_0/0.15)] text-action-sm focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ink";

export interface SitePublicationViewProps extends SitePublicationReads {
  readonly item: SitePublicExperience;
  readonly locale?: "en" | "ja";
  readonly cancelled?: boolean;
  readonly initialSelection?: SiteDetailSelection | null;
  readonly settings: SitePublicationSettings;
  readonly parts?: Partial<SitePublicationParts>;
  readonly editTargets?: SitePublicationEditTargets;
}

export function SitePublicationView({
  item, cancelled = false, locale = "en", initialSelection = null, reviews, nextDates, leadHours, relatedGuides, relatedCards, classification, settings, parts, editTargets,
}: SitePublicationViewProps) {
  const { Link, TrackView, Metrics, DatePicker, AskHost, ReviewsSection, Map: MapboxLocationMap } = { ...DEFAULT_PARTS, ...parts };
  const { publication, saleTerms, hostBio } = item;
  const ja = locale === "ja";
  /*
   * An editor's entry into a part of the page (#840): the part with 「◯◯を編集」 buttons before it, only when the caller passes them. Without them the part is
   * returned as it is (the same element in the same place), so the public page's HTML, its generated ids included, is exactly as before.
   */
  const withEdit = (targets: SitePublicationEditTarget | readonly SitePublicationEditTarget[], part: ReactNode): ReactNode => {
    const entries = (typeof targets === "string" ? [targets] : targets).flatMap((target) => {
      const entry = editTargets?.[target];
      return entry ? [{ target, ...entry }] : [];
    });
    if (!entries.length) return part;
    // The part, as it is, with its entries over it: an outline and 「◯◯を編集」 show on hover and on focus (the button is a real button, in the
    // page's order, for the keyboard). A click anywhere on the part opens its first item. Nothing moves the page's own layout.
    return <div data-edit-part={entries[0]!.target} className={EDIT_PART} onClick={entries[0]!.onEdit}>
      {part}
      <span aria-hidden className={EDIT_OUTLINE} />
      <span className={EDIT_BUTTONS}>
        {entries.map((entry) => <button key={entry.target} type="button" data-edit-target={entry.target} onClick={(event) => { event.stopPropagation(); entry.onEdit(); }} className={EDIT_BUTTON}>{entry.label}</button>)}
      </span>
    </div>;
  };
  // No seller line while bookings are not open (#705): the legal seller belongs to the sale, not to the page.
  const sellerInformationHref = publication.bookingAvailable ? siteSellerInformationHref(item, locale) : null;
  const content = ja ? publication.japanese! : null;
  const title = content?.title ?? publication.publicTitle;
  const photos = publication.photos.map((photo) => ({ url: photo.src, alt: ja ? (photo.altJa || `${title}の写真`) : photo.alt }));
  const headline = reviewHeadline(reviewDisplay(reviews), locale);
  const structured = sitePublicationJsonLd(item, settings.siteUrl, settings.bookingsEnabled && settings.guestBookingEnabled, reviewsForJsonLd(reviews), locale);
  const offers = saleTerms?.offers ?? [];
  const durationValues = [...new Set(offers.map((offer) => offer.durationMinutes))].sort((a, b) => a - b);
  const durations = durationValues.length === 1
    ? formatDuration(durationValues[0]!, locale)
    : durationValues.length > 1 ? `${formatDuration(durationValues[0]!, locale)}–${formatDuration(durationValues.at(-1)!, locale)}` : null;
  // 詳細の言語は、書かれたまま（略記は一覧のカードだけ）。
  const language = (content?.language ?? publication.content.facts.language).trim();
  const bookingHref = `${ja ? "/ja" : ""}/experiences/${publication.slug}/book`;
  // Host-written FAQ in the page's language; none written means no section (never a filler FAQ).
  const included = content?.included ?? publication.content.included;
  const notIncluded = content?.notIncluded ?? publication.content.notIncluded;
  const faq = content ? content.faq : publication.content.faq;
  // The host's own bio (#146) in the page's language only: English needs the host's confirmed English. No filler.
  const hostBioText = (ja ? hostBio?.ja : hostBio?.en) ?? null;
  const providerName = providerNameFor(publication, locale);
  // The host's kind (#691): the public profile's, else the seller disclosure's, else unknown (no "〜さんと" / "〜が開催" wording).
  const providerKind = providerKindFor(publication, item.sellerDisclosure?.sellerKind);
  const isBusiness = providerKind === "BUSINESS";
  const isPerson = providerKind === "PERSON";
  const providerIdentityMedia = providerImageFor(publication, providerKind);
  const providerIdentityPhoto = providerIdentityMedia
    ? { url: providerIdentityMedia.src, alt: ja ? providerIdentityMedia.altJa : providerIdentityMedia.alt }
    : null;
  const people = item.memberProfiles ?? [];
  const sellerLink = sellerInformationHref
    ? <p id="seller" className="mt-5 text-meta"><a href={sellerInformationHref} rel="noopener noreferrer" className="text-ink underline underline-offset-4 text-action">{ja ? "特定商取引法に基づく表記" : "Seller information"}</a></p>
    : null;
  const category = classification?.category ?? null;
  const area = classification?.area ?? null;
  const peopleLinks = ja && settings.peoplePagesEnabled;
  const bookable = Boolean(publication.bookingAvailable && settings.bookingsEnabled && settings.guestBookingEnabled && offers.length);
  // The Japanese site writes yen with the half-width ¥, as its cards do.
  // 0円は「Free／無料」と書く（¥0 とは書かない、#886）。
  const yen = (amount: number) => amount === 0 ? (ja ? "無料" : "Free") : ja ? jaYen(amount) : formatYen(amount, "en");
  const lowest = offers.length ? Math.min(...offers.map((offer) => offer.pricing.adultPriceYen)) : null;
  // A page whose host has not opened bookings yet (#705) still shows its price (the adult price on the page) and the host;
  // it shows no booking card, no seller line and no offers. The adult price is the page version's, not a sale snapshot's.
  const notOpenYet = !publication.bookingAvailable;
  const shownFrom = lowest ?? (notOpenYet ? publication.unitAmount : null);
  const askHref = inquiryHref(locale, { from: "EXPERIENCE", experienceSlug: publication.slug, experienceTitle: title, hostName: providerName });
  const bookingContact = saleTerms?.bookingContact;
  const questionTarget = bookingContact === "NIHO_SUPPORT"
    ? (ja ? "NIHO事務局" : "NIHO Travel support")
    : (ja ? providerName || "ホスト" : askHostTarget(providerName ?? ""));
  const bookingQuestion = settings.guestQuestionsEnabled && bookingContact
    ? <AskHost slug={publication.slug} target={questionTarget} locale={locale} preview={false} nihoWebOrigin={settings.nihoWebOrigin}
      translationNotice={bookingContact === "PROVIDER" && settings.translationNotice} />
    : null;
  const cancellation = cancellationLines(offers, locale);
  const hostStoryGuide = relatedGuides.guides.find((guide) => "pillar" in guide && guide.pillar === "hosts" && !relatedGuides.draftSlugs.includes(guide.slug));
  const meetingOverview = localizedMeetingOverview(publication, locale);
  const stationAccess = publicStationAccess(meetingOverview, locale);
  const placeHeadline = stationAccess
    ? ja ? `${stationAccess.station}から徒歩${stationAccess.walkMinutes}分` : `${stationAccess.walkMinutes}-minute walk from ${stationAccess.station}`
    : area ? areaLabel(area, locale) : ja ? "鎌倉" : "Kamakura";
  const scheduleFacts = [...new Set(offers.map((offer) => scheduleDescription(offer, locale)))];
  const groupSize = offers.length
    ? `${Math.min(...offers.map((offer) => offer.minimumParticipants))}–${Math.max(...offers.map((offer) => offer.maxPartySize))}${ja ? "名" : " guests"}`
    : null;
  const facts = [
    durations ? { label: ja ? "所要時間" : "Duration", value: durations, icon: "clock" as const } : null,
    language ? { label: ja ? "対応言語" : "Language", value: language, icon: "language" as const } : null,
    groupSize ? { label: ja ? "参加人数" : "Group size", value: groupSize, icon: "people" as const } : null,
    scheduleFacts.length ? { label: ja ? "開催日時" : "When", value: scheduleFacts.join("\n"), icon: "calendar" as const } : null,
  ].filter((fact): fact is NonNullable<typeof fact> => Boolean(fact));
  // 予約を決めるのに要ること（お子さま・最低料金・承認制・取消と締切・参加に向かない条件）を、料金の近くに（#886）。
  const notSuitableFor = content?.notSuitableFor ?? publication.content.notSuitableFor;
  const glance = detailGlanceRows({ offers, leadHours, notSuitableFor, locale, yen });
  const knowNotes = splitKnowBeforeNotes(content?.knowBeforeYouGo ?? publication.content.knowBeforeYouGo);

  return <>
    <JsonLd data={structured.touristTrip} />
    <JsonLd data={structured.product} />
    <TrackView event="experience_view" props={{ experience: publication.slug }} />
    <div className="overflow-x-clip pb-24 lg:pb-0">
      <MobileGallery photos={photos} title={title} backHref={ja ? "/ja/experiences" : "/experiences"} />
      <div className="container-page">
        <nav aria-label={ja ? "パンくずリスト" : "Breadcrumb"} className="hidden pt-7 text-muted lg:block text-nav">
          <Link href={ja ? "/ja/experiences" : "/experiences"} className="text-ink hover:underline text-action">{ja ? "体験" : "Experiences"}</Link>
          {category ? <><span aria-hidden> / </span><Link href={`${ja ? "/ja" : ""}/experiences?category=${category}`} className="text-ink hover:underline text-action">{categoryLabel(category, locale)}</Link></> : null}
        </nav>
        {cancelled ? <p role="status" className="mt-5 rounded-2xl bg-sand p-4">{ja ? "決済がキャンセルされました。予約は完了していません。" : "Checkout was cancelled. Your booking was not completed."}</p> : null}
        {withEdit("photos", <div data-metrics-section="photos" className="hidden pt-6 lg:block"><DesktopGallery photos={photos} title={title} /></div>)}
        <div className="grid gap-x-8 gap-y-8 pt-5 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-x-[72px] lg:pt-7">
          <header className="min-w-0 lg:col-start-1 lg:row-start-1">
            {category ? <span className="hand inline-flex items-center gap-1.5"><CategoryIcon id={category} className="size-5" />{categoryHand(category)}</span> : null}
            {withEdit("title", <h1 className={ja ? "experience-title-ja max-[399px]:-mx-2 max-[399px]:w-[calc(100%+1rem)] text-[1.8125rem] sm:text-[2.75rem]" : "text-[2.125rem] leading-[1.1] lg:max-w-[20ch] lg:text-[3.25rem]"}>{title}</h1>)}
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-muted text-meta">
              {headline ? <Link href="#reviews" aria-label={headline.accessibleLabel} className="text-moss hover:underline">{headline.label}</Link> : null}
              <Link href="#place" className="hover:text-ink">{placeHeadline}</Link>
              <Link href="#host" className="inline-flex items-center gap-2 hover:text-ink">
                {isBusiness && people.length > 0 ? <span aria-hidden className="flex -space-x-2">{people.slice(0, 3).map((person, index) => <Photo key={person.name + "/" + index} image={{ url: person.photo.src, alt: person.photo.alt }} alt="" aspect="" rounded="rounded-full" className="size-7 border-2 border-white" sizes="28px" />)}</span>
                  : providerIdentityPhoto ? <Photo image={providerIdentityPhoto} alt="" aspect="" rounded={isPerson ? "rounded-full" : "rounded-lg"} className="size-7 shrink-0" sizes="28px" />
              : providerName ? <HostMonogram name={providerName} className={`size-7 text-meta ${isPerson ? "rounded-full" : "rounded-lg"}`} /> : null}
                <span>{providerName
                  ? isBusiness ? ja ? people.length ? `${providerName} のみなさんと` : `${providerName} が開催` : providerName
                    : isPerson ? ja ? `${providerName}さんと` : `with ${providerName}`
                      : ja ? `ホスト：${providerName}` : `Hosted by ${providerName}`
                  : ja ? "ホスト" : "Your host"}</span>
              </Link>
            </div>
            {withEdit("language", <ul className="mt-[18px] grid grid-cols-2 gap-x-3 gap-y-4 border-y border-line py-[18px] lg:gap-x-6">
              {facts.map((fact) => <li key={fact.label} className="flex min-w-0 items-center gap-2.5">
                <FactIcon kind={fact.icon} />
                <span className="min-w-0"><span className="sr-only">{fact.label}: </span><span className="block whitespace-pre-line text-body">{fact.value}</span></span>
              </li>)}
            </ul>)}
            {glance.length ? <ul aria-label={ja ? "予約の前に、ひと目で分かること" : "Good to know before you book"} className="mt-6 grid gap-5">
              {glance.map((row) => <li key={row.key} className="flex min-w-0 items-start gap-3.5">
                <FactIcon kind={row.icon} />
                <span className="min-w-0"><b className="block text-body font-strong">{row.title}</b>{row.detail ? <span className="mt-0.5 block text-muted text-meta [overflow-wrap:anywhere]">{row.detail}</span> : null}</span>
              </li>)}
            </ul> : null}
          </header>
          <aside data-metrics-section="price" className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            {withEdit(["price", "party", "cancellation"], bookable && lowest !== null
              ? <DatePicker item={item} locale={locale} siteOrigin={new URL(settings.siteUrl).origin} bookingHref={bookingHref} nextDates={nextDates} inquiryHref={!bookingQuestion && settings.groupInquiryEnabled ? askHref : null} bookingQuestion={bookingQuestion} enabled={bookable} priceFrom={lowest} ratingLabel={headline?.label ?? null} initial={initialSelection} />
              : <section id="book" className="rounded-[var(--radius-card)] border border-line bg-white p-5">
                <p className={ja ? "text-muted text-caption" : "eyebrow"}>{ja ? "料金" : "From"}</p>
                <p className="mt-1 text-title">{shownFrom === null ? (ja ? "料金未設定" : "Price unavailable") : shownFrom === 0 ? yen(0) : <>{yen(shownFrom)}<small className="ml-1 text-muted text-meta">{ja ? "/ 人" : "per person"}</small></>}</p>
                {notOpenYet
                  ? <div data-booking-state="preparing" className="mt-4 rounded-xl bg-sand p-3 text-muted text-meta">
                    <p className="text-ink text-body">{ja ? "予約の受付は準備中です" : "Bookings are not open yet"}</p>
                    <p className="mt-1">{ja ? "日にちが決まりしだい、このページから予約できます。日にちや人数の相談は、いまでもNIHOに送れます。事務局がホストに確かめて、メールで返信します。" : "You will be able to book here as soon as the dates are set. In the meantime, you can still ask NIHO about dates or group size. Our team checks with the host and replies by email."}</p>
                  </div>
                  : <p className="mt-4 rounded-xl bg-sand p-3 text-muted text-meta">{ja ? "現在、オンライン予約はご利用いただけません。" : "Online booking is temporarily unavailable."}</p>}
                {bookingQuestion ? <div className="mt-3">{bookingQuestion}</div>
                  : settings.groupInquiryEnabled
                  ? notOpenYet
                    ? <a href={askHref} className="mt-4 inline-flex min-h-12 w-full items-center justify-center rounded-full bg-moss px-5 text-white text-action">{ja ? "NIHOに相談する" : "Ask NIHO"}</a>
                    : <a href={askHref} className="mt-3 inline-flex min-h-11 items-center text-moss underline underline-offset-4 text-action">{ja ? "ほかの日・グループの相談" : "Ask about other dates or a group"}</a>
                  : null}
              </section>)}
          </aside>
          <div className="min-w-0 lg:col-start-1 lg:row-start-2">
            <section className="pt-6" aria-label={ja ? "概要" : "Overview"}>
              {withEdit("lead", <p className="text-heading">{content?.lead ?? publication.content.lead}</p>)}
              {withEdit("highlights", (content?.highlights ?? publication.content.highlights).length ? <ul className="mt-6 grid gap-3.5">
                {(content?.highlights ?? publication.content.highlights).map((item) => <li key={item} className="flex items-center gap-3.5"><HandIcon name={iconForText(item)} className="size-10" />{item}</li>)}
              </ul> : null)}
            </section>

            <section data-metrics-section="description" className="border-b border-line py-8 lg:py-10">
              {withEdit("description", <h2 className="text-section">{ja ? "体験内容" : "What you’ll do"}</h2>)}
              <div className="mt-4 space-y-3.5 whitespace-pre-line text-muted">{content?.description ?? publication.content.description}</div>
            </section>
            {(content?.timeline ?? publication.content.timeline).length ? <section className="border-b border-line py-8 lg:py-10">
              {withEdit("timeline", <h2 className="text-section">{ja ? "当日の流れ" : "How the time flows"}</h2>)}
              <ol className="mt-6 space-y-6">
                {(content?.timeline ?? publication.content.timeline).map((step, index) => {
                  const photo = step.photoIndex === null ? null : photos[step.photoIndex] ?? null;
                  return <li key={`${index}-${step.title}`} className="grid gap-4 sm:grid-cols-[96px_1fr]">
                    {photo ? <Photo image={photo} alt={photo.alt || `${title}、${step.title}`} aspect="" rounded="rounded-[18px]" className="size-24" sizes="96px" /> : <span className="grid size-24 place-items-center rounded-[18px] bg-sand"><HandIcon name={iconForText(`${step.title} ${step.text}`, "clock")} className="size-10" /></span>}
                    <div>{step.time ? <p className="hand">{step.time} JST</p> : null}<h3 className="mt-1 text-heading font-strong">{step.title}</h3><p className="mt-1 text-muted">{step.text}</p></div>
                  </li>;
                })}
              </ol>
            </section> : null}
            {included.length || notIncluded.length ? <section className="border-b border-line py-8 lg:py-10">
              {withEdit("included", <h2 className="text-section">{ja ? "料金に含まれるもの" : "What’s included"}</h2>)}
              <div className="mt-5 grid gap-7 sm:grid-cols-2">
                {included.length ? <div><h3 className="text-heading font-strong">{ja ? "含まれるもの" : "Included"}</h3><ul className="mt-3 space-y-2 text-muted">{included.map((value) => <li key={value} className="flex gap-2"><HandIcon name="check" className="mt-0.5 size-5 shrink-0" />{value}</li>)}</ul></div> : null}
                {notIncluded.length ? <div><h3 className="text-heading font-strong">{ja ? "含まれないもの" : "Not included"}</h3><ul className="mt-3 space-y-2 text-muted">{notIncluded.map((value) => <li key={value} className="flex gap-2"><HandIcon name="cross" className="mt-0.5 size-5 shrink-0" />{value}</li>)}</ul></div> : null}
              </div>
            </section> : null}
            {withEdit("members", <HostAboutSection locale={locale} kind={providerKind} providerName={providerName} image={providerIdentityPhoto} bio={hostBioText}
              areaLabel={area ? areaLabel(area, locale) : null} language={language || null} peopleLinks={peopleLinks}
              people={people.map((entry) => ({ name: entry.name, slug: entry.slug, role: entry.text.role, intro: entry.text.intro, photo: entry.photo }))}>
              {sellerLink}
            </HostAboutSection>)}
            {publication.meetingOverview || publication.meetingPointDisclosure === "PUBLIC" || publication.meetingPointDisclosure === "AFTER_BOOKING" ? <section id="place" className="scroll-mt-24 border-b border-line py-8 lg:py-10">
              {withEdit("meeting", <h2 className="text-section">{ja ? "場所" : "Getting there"}</h2>)}
              {meetingOverview ? <p className="mt-4 whitespace-pre-line text-muted">{meetingOverview}</p> : null}
              {publication.meetingPointDisclosure === "PUBLIC" && publication.meetingPoint ? <div className="mt-4">
                <p className="text-body">{publication.meetingPoint.name}</p>
                {publication.meetingPoint.exteriorPhotoIndex !== null && photos[publication.meetingPoint.exteriorPhotoIndex] ? <Photo image={photos[publication.meetingPoint.exteriorPhotoIndex]!} alt={photos[publication.meetingPoint.exteriorPhotoIndex]!.alt || (ja ? `${publication.meetingPoint.name}の外観` : `${publication.meetingPoint.name} exterior`)} aspect="" rounded="rounded-xl" className="mt-4 h-52 w-64" sizes="256px" /> : null}
              </div> : null}
              {publication.meetingPointDisclosure === "PUBLIC" && publication.publicMapPoint ? <div className="relative mt-4">
                {process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN ? <>
                  <MapboxLocationMap point={publication.publicMapPoint} area={null} label={ja ? "集合場所の地図" : "Meeting place map"} locale={locale} />
                  <a href={`https://maps.google.com/?q=${publication.publicMapPoint.lat},${publication.publicMapPoint.lng}`} target="_blank" rel="noopener noreferrer" className="absolute left-3 top-3 z-10 rounded-lg bg-white px-3 py-2 text-ink shadow text-action-sm">{ja ? "Google マップで開く" : "Open in Google Maps"}</a>
                </> : <a href={`https://maps.google.com/?q=${publication.publicMapPoint.lat},${publication.publicMapPoint.lng}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-moss underline underline-offset-4 text-action">{ja ? "Google マップで開く" : "Open in Google Maps"}</a>}
              </div> : null}
              {publication.publicMapArea ? <div className="mt-4"><MapboxLocationMap point={null} area={publication.publicMapArea} label={ja ? "おおよその集合エリア" : "Approximate meeting area"} locale={locale} /><p className="mt-2 text-muted text-meta">{ja ? "地図は公開しているおおよそのエリアです。" : "The map shows an approximate public area."}</p></div> : null}
              <div className="mt-4 space-y-2 text-muted">
                {stationAccess ? <p>{ja ? `${stationAccess.station}から徒歩${stationAccess.walkMinutes}分` : `${stationAccess.walkMinutes}-minute walk from ${stationAccess.station}`}</p> : null}
                <p>{detailTokyoRailLine(locale)}</p>
                {publication.meetingPointDisclosure === "PUBLIC"
                  ? <p>{ja ? "建物の入り方は、予約ページと、開始の24時間前のメールでお伝えします。" : "Details for entering the building will be on your booking page and in an email 24 hours before the start."}</p>
                  : <p>{ja ? "正確な集合場所は、予約が確定したあとにお伝えします。" : "The exact meeting point is shared after your booking is confirmed."}</p>}
              </div>
            </section> : null}
            {reviews ? <section id="reviews" data-metrics-section="reviews" className="scroll-mt-24 border-b border-line py-8 lg:py-10">
              <h2 className="text-section">{ja ? "レビュー" : "Reviews"}</h2>
              <div className="mt-4"><ReviewsSection slug={publication.slug} reviews={reviews} locale={locale} preview={false} nihoWebOrigin={settings.nihoWebOrigin} /></div>
            </section> : null}
            {(cancellation.length || (content?.notSuitableFor ?? publication.content.notSuitableFor).length || (content?.knowBeforeYouGo ?? publication.content.knowBeforeYouGo).length) ? <section id="know-before-you-go" className="scroll-mt-24 border-b border-line py-8 lg:py-10">
              {withEdit("notes", <h2 className="text-section">{ja ? "参加前にご確認ください" : "Know before you go"}</h2>)}
              {cancellation.length ? <div className="mt-4"><h3 className="text-heading font-strong">{ja ? "キャンセル" : "Cancellation"}</h3><ul className="mt-2 space-y-2 text-muted">{cancellation.map((line) => <li key={`${line.label}-${line.text}`}>{line.label ? <b className="text-ink">{line.label}{ja ? "：" : ": "}</b> : null}{line.text}</li>)}</ul></div> : null}
              {(content?.notSuitableFor ?? publication.content.notSuitableFor).length ? <div className="mt-5"><h3 className="text-heading font-strong">{ja ? "参加に向かない条件" : "Not suitable for"}</h3><ul className="mt-2 list-disc space-y-2 pl-5 text-muted">{(content?.notSuitableFor ?? publication.content.notSuitableFor).map((value) => <li key={value}>{value}</li>)}</ul></div> : null}
              {(content?.knowBeforeYouGo ?? publication.content.knowBeforeYouGo).length ? <div className="mt-5"><h3 className="text-heading font-strong">{ja ? "参加前の注意" : "Notes"}</h3><ul className="mt-2 list-disc space-y-2 pl-5 text-muted">{knowNotes.shown.map((value) => <li key={value}>{value}</li>)}</ul>{knowNotes.folded.length ? <details className="mt-3"><summary className="min-h-11 cursor-pointer py-2 text-moss underline underline-offset-4 text-body">{ja ? "すべての注意を見る" : "Read all notes"}</summary><ul className="list-disc space-y-2 pl-5 text-muted">{knowNotes.folded.map((value) => <li key={value}>{value}</li>)}</ul></details> : null}</div> : null}
            </section> : null}
            {faq.length ? <section id="faq" aria-labelledby="faq-heading" className="scroll-mt-24 border-b border-line py-8 lg:py-10">
              {withEdit("faq", <h2 id="faq-heading" className="text-section">{ja ? "よくある質問" : "Questions before you book"}</h2>)}
              <div className="mt-4 border-t border-line">
                {faq.map((item, index) => <details key={`${index}-${item.question}`} className="group border-b border-line">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center py-4 [&::-webkit-details-marker]:hidden">
                    <h3 className="flex w-full items-center justify-between gap-4 font-sans text-heading font-strong"><span>{item.question}</span><span aria-hidden className="text-moss transition-transform group-open:rotate-45 text-section">+</span></h3>
                  </summary>
                  <p className="pb-4 whitespace-pre-line text-muted">{item.answer}</p>
                </details>)}
              </div>
            </section> : null}
            {relatedGuides.guides.length ? <section aria-labelledby="detail-guides-heading" className="pt-12">
              <p className="eyebrow">Guides</p>
              <h2 id="detail-guides-heading" className="mt-1 mb-[18px] text-section">{detailGuideHeading("Kamakura", publication.meetingOverview, offers.map((offer) => offer.startTime))}</h2>
              {hostStoryGuide ? <p className="mb-5"><Link href={`/guides/${hostStoryGuide.slug}`} className="link-leaf">Read the host story</Link></p> : null}
              <GuideTeasers guides={relatedGuides.guides} draftSlugs={relatedGuides.draftSlugs} columns="three" variant="detail" locale={locale} />
            </section> : null}
          </div>
        </div>
        {relatedCards.length ? <section data-metrics-place="related" aria-labelledby="related-experiences-heading" className="pt-14">
          <h2 id="related-experiences-heading" className="mb-6 text-section">{ja ? "ほかの体験" : "More experiences in Kamakura"}</h2>
          <ExperienceCardGrid cards={relatedCards} />
        </section> : null}
      </div>
    </div>
    {/* 分析 (#945)：最後に置く（前に置くと、ほかの部品の useId がずれる）。 */}
    <Metrics slug={publication.slug} locale={locale} />
  </>;
}

function FactIcon({ kind }: { kind: "clock" | "language" | "people" | "calendar" | GlanceIcon }) {
  return <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-sand text-moss">
    <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {kind === "clock" ? <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3 2" /></>
        : kind === "language" ? <><path d="M4 6h10M9 4v2m3 0c-.5 4-3 7-7 9m1-6c1 2 3 4 5 5M14 19l3.5-8 3.5 8m-5.7-2.6h4.4" /></>
          : kind === "people" || kind === "children" ? <><circle cx="9" cy="8" r="3" /><path d="M3.5 19v-1a5.5 5.5 0 0 1 11 0v1zM15 5.5a3 3 0 0 1 0 5.8M17 14a4.5 4.5 0 0 1 3.5 4.4v.6H18" /></>
            : kind === "alert" ? <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v5.5M12 16.3v.2" /></>
              : kind === "check" ? <><circle cx="12" cy="12" r="8.5" /><path d="m8.5 12.3 2.5 2.5 4.5-5" /></>
                : kind === "money" ? <><circle cx="12" cy="12" r="8.5" /><path d="M9 8.5l3 4 3-4M9.5 13h5M9.5 15.5h5M12 12.5V17" /></>
            : <><rect x="4" y="5.5" width="16" height="15" rx="2" /><path d="M8 3.5v4M16 3.5v4M4 10h16M8 13.5h.01M12 13.5h.01M16 13.5h.01M8 17h.01M12 17h.01" /></>}
    </svg>
  </span>;
}
