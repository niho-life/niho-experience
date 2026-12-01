"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { REVIEW_LIMITS, type ExperienceReview, type JourneyReviews } from "@niho-experience/api-client";
import { getBrowserApi, getSiteReviewsApi } from "@/lib/browser-api";
import { initialOf } from "@/lib/card-model";
import { averageLabel, countLabel, monthYear, ratingLabel, reviewDisplay, tagLabel } from "@/lib/reviews-ui";
import { HandIcon } from "./HandIcon";
import { Notice, buttonClass } from "./ui";

/** Filled stars out of five for a rating or an average. The meaning is in the spoken label; the glyphs are decoration. */
function Stars({ rating, locale = "en" }: { rating: number; locale?: "en" | "ja" }) {
  const filled = Math.max(0, Math.min(5, Math.round(rating)));
  return (
    <span className="inline-flex items-center">
      <span aria-hidden className="text-moss text-meta">{"★".repeat(filled)}<span className="text-line-strong">{"★".repeat(5 - filled)}</span></span>
      <span className="sr-only">{ratingLabel(rating, locale)}</span>
    </span>
  );
}

/** One written review. `showStars` is off while there are fewer than three reviews: then only the count and the words are shown. */
type ReviewLocale = "en" | "ja";
const COPY = {
  en: { booked: "Booked on NIHO", reply: "Reply from", showAll: (count: number) => `Show all ${count} reviews`, all: "All reviews", close: "Close", error: "Reviews can't be loaded right now", retry: "Try again", loading: "Loading reviews…", first: "be one of the first", empty: "Reviews appear here after guests who booked share how it went.", fromGuests: (count: number) => `${countLabel(count)} from guests who booked`, liked: "What guests liked" },
  ja: { booked: "NIHOで予約", reply: "返信", showAll: (count: number) => `${count}件すべて見る`, all: "すべてのレビュー", close: "閉じる", error: "現在レビューを読み込めません", retry: "もう一度試す", loading: "レビューを読み込んでいます…", first: "最初のレビューをお待ちしています", empty: "予約したゲストのレビューがここに表示されます。", fromGuests: (count: number) => `予約したゲストの${countLabel(count, "ja")}`, liked: "よかった点" },
} as const;

function ReviewItem({ item, showStars, locale }: { item: ExperienceReview; showStars: boolean; locale: ReviewLocale }) {
  const copy = COPY[locale];
  const where = [item.originLabel, monthYear(item.publishedAt, locale)].filter(Boolean).join(" · ");
  return (
    <article className="py-5">
      <header className="flex items-center gap-3">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-leaf-pale text-moss text-body">{initialOf(item.displayName)}</span>
        <div className="min-w-0">
          <b className="block text-label">{item.displayName}</b>
          {where ? <small className="block text-muted text-meta">{where}</small> : null}
        </div>
      </header>
      {showStars || item.fromBooking ? (
        <p className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1">
          {showStars ? <Stars rating={item.rating} locale={locale} /> : null}
          {item.fromBooking ? (
            <span className="inline-flex items-center gap-1 text-moss text-caption">
              <HandIcon name="check" className="size-4" />
              {copy.booked}
            </span>
          ) : null}
        </p>
      ) : null}
      <p className="mt-2 whitespace-pre-line">{item.body}</p>
      {item.reply ? (
        <div className="mt-3 rounded-xl bg-sand px-3.5 py-3 text-muted text-meta">
          <b className="block text-ink text-label">{locale === "ja" ? `${item.reply.hostName}からの${copy.reply}` : `${copy.reply} ${item.reply.hostName}`}</b>
          <p lang="en">{item.reply.body}</p>
        </div>
      ) : null}
    </article>
  );
}

type All = { status: "idle" | "loading" | "error" } | { status: "ready"; items: ExperienceReview[] };

/**
 * "Show all N reviews": a dialog like the photos, read when it is opened (the page itself carries only the newest):
 * from this site's route, which reads the experience DB (#104), or from the preview's mock.
 */
function AllReviews({ slug, count, showStars, preview, nihoWebOrigin, locale }: { slug: string; count: number; showStars: boolean; preview: boolean; nihoWebOrigin: string; locale: ReviewLocale }) {
  const copy = COPY[locale];
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [all, setAll] = useState<All>({ status: "idle" });

  async function load() {
    setAll({ status: "loading" });
    try {
      const api = preview ? await getBrowserApi(true, nihoWebOrigin) : getSiteReviewsApi(window.location.origin);
      const result = await api.listReviews(slug, { limit: REVIEW_LIMITS.listMaxItems });
      setAll(result.ok ? { status: "ready", items: result.data.reviews } : { status: "error" });
    } catch {
      setAll({ status: "error" });
    }
  }
  function open() {
    dialog.current?.showModal();
    if (all.status === "idle" || all.status === "error") void load();
  }
  const close = () => dialog.current?.close();

  return (
    <>
      <button type="button" onClick={open} className={buttonClass("secondary", "mt-4 w-full sm:w-auto")}>{copy.showAll(count)}</button>
      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(event) => { if (event.target === event.currentTarget) close(); }}
        className="m-auto max-h-[90dvh] w-[min(40rem,calc(100vw_-_2rem))] overflow-y-auto rounded-3xl bg-white p-0 text-ink backdrop:bg-black/60"
      >
        <div className="sticky top-0 z-[2] flex items-center justify-between gap-4 border-b border-line bg-white px-6 py-4">
          <h2 id={headingId} className="text-section">{copy.all}</h2>
          <button type="button" onClick={close} className="rounded-full px-4 py-2 shadow-[inset_0_0_0_1.5px_var(--color-ink)] hover:bg-sand text-action-sm">{copy.close}</button>
        </div>
        <div className="px-6 pb-6">
          {all.status === "ready" ? (
            <ul className="divide-y divide-line">
              {all.items.map((item) => <li key={item.id}><ReviewItem item={item} showStars={showStars} locale={locale} /></li>)}
            </ul>
          ) : all.status === "error" ? (
            <div className="pt-5">
              <Notice role="alert" tone="warn" title={copy.error} action={<button type="button" onClick={() => void load()} className="text-moss underline underline-offset-4 text-body">{copy.retry}</button>} />
            </div>
          ) : (
            <p role="status" className="pt-5 text-muted">{copy.loading}</p>
          )}
        </div>
      </dialog>
    </>
  );
}

/**
 * The content of the "Reviews" section (the heading comes with the presentation's section). Reviews from guests who
 * booked are public when submitted; an OWNER may publish one English reply. HTTP mode reads the Experience store.
 */
export function ReviewsSection({ slug, reviews, preview, nihoWebOrigin, locale = "en" }: { slug: string; reviews: JourneyReviews; preview: boolean; nihoWebOrigin: string; locale?: ReviewLocale }) {
  const router = useRouter();
  const copy = COPY[locale];
  const display = reviewDisplay(reviews);
  if (reviews.status === "unavailable") {
    return <Notice role="alert" tone="warn" title={copy.error} action={<button type="button" onClick={() => router.refresh()} className="text-moss underline underline-offset-4 text-body">{copy.retry}</button>} />;
  }
  const { summary, items } = reviews;
  if (display.kind === "none") {
    return (
      <div className="rounded-[18px] border border-dashed border-line-strong p-5 text-center">
        <span className="hand block">{copy.first}</span>
        <p className="mt-1 text-muted text-meta">{copy.empty}</p>
      </div>
    );
  }
  const rated = display.kind === "rated";
  return (
    <>
      {rated ? (
        <div>
          <div className="flex items-end gap-3">
            <span className="font-display text-display">{averageLabel(display.average)}</span>
            <div>
              <Stars rating={display.average} locale={locale} />
              <p className="text-muted text-caption">{copy.fromGuests(display.count)}</p>
            </div>
          </div>
          {summary.tags.length ? (
            <ul className="mt-3.5 flex flex-wrap gap-2" aria-label={copy.liked}>
              {summary.tags.map((tag) => <li key={tag.label} className="rounded-full bg-sand px-3 py-1 text-muted text-caption">{tagLabel(tag.label, locale)} · {tag.count}</li>)}
            </ul>
          ) : null}
        </div>
      ) : (
        <p className="text-body">{copy.fromGuests(summary.count)}</p>
      )}
      <ul className="mt-2 divide-y divide-line">
        {items.map((item) => <li key={item.id}><ReviewItem item={item} showStars={rated} locale={locale} /></li>)}
      </ul>
      {summary.count > items.length ? <AllReviews slug={slug} count={summary.count} showStars={rated} preview={preview} nihoWebOrigin={nihoWebOrigin} locale={locale} /> : null}
    </>
  );
}
