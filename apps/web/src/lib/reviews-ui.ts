import { REVIEW_AVERAGE_MIN_COUNT, type ExperienceReviewSummary, type JourneyReviews } from "@niho-experience/api-client";
import type { DetailReviewHeadlineV1 } from "@niho/experience-presentation/v1";
import type { CardModel } from "./card-model";

/**
 * How reviews are shown (Epic #103, niho-experience#104). The average and the stars appear from three reviews (owner decision
 * 2026-10-22); with one or two, only the count and the written reviews. No reviews yet is "New". A read that failed is not
 * "no reviews". Pure so it can be tested: the data comes from `lib/journey.ts`.
 */
export type ReviewDisplay =
  | { kind: "off" }
  | { kind: "unavailable" }
  | { kind: "none" }
  | { kind: "few"; count: number }
  | { kind: "rated"; count: number; average: number };

export function summaryDisplay(summary: ExperienceReviewSummary): Exclude<ReviewDisplay, { kind: "off" | "unavailable" }> {
  if (summary.count <= 0) return { kind: "none" };
  if (summary.count >= REVIEW_AVERAGE_MIN_COUNT && summary.average !== null) return { kind: "rated", count: summary.count, average: summary.average };
  return { kind: "few", count: summary.count };
}

export function reviewDisplay(reviews: JourneyReviews | null): ReviewDisplay {
  if (!reviews) return { kind: "off" };
  return reviews.status === "unavailable" ? { kind: "unavailable" } : summaryDisplay(reviews.summary);
}

export const countLabel = (count: number, locale: "en" | "ja" = "en") => locale === "ja" ? `${count}件のレビュー` : `${count} ${count === 1 ? "review" : "reviews"}`;
/** One decimal, as shown: 4.92 → "4.9". */
export const averageLabel = (average: number) => (Math.round(average * 10) / 10).toFixed(1);

/** The line under the title: "★ 4.9 · 12 reviews" (link to the reviews), "2 reviews" (link), or the "New" badge. Nothing when there is no review feature or the read failed. */
export function reviewHeadline(display: ReviewDisplay, locale: "en" | "ja" = "en"): DetailReviewHeadlineV1 | null {
  switch (display.kind) {
    case "rated":
      return locale === "ja"
        ? { label: `★ ${averageLabel(display.average)} · ${countLabel(display.count, locale)}`, accessibleLabel: `5点満点中${averageLabel(display.average)}点、${countLabel(display.count, locale)}。レビューへ移動`, href: "#reviews" }
        : { label: `★ ${averageLabel(display.average)} · ${countLabel(display.count)}`, accessibleLabel: `Rated ${averageLabel(display.average)} out of 5 from ${countLabel(display.count)}. Go to the reviews`, href: "#reviews" };
    case "few":
      return locale === "ja"
        ? { label: countLabel(display.count, locale), accessibleLabel: `${countLabel(display.count, locale)}。レビューへ移動`, href: "#reviews" }
        : { label: countLabel(display.count), accessibleLabel: `${countLabel(display.count)}. Go to the reviews`, href: "#reviews" };
    case "none":
      return { label: "New", isNew: true };
    default:
      return null;
  }
}

/** The card's line: only experiences that have reviews. "★ 4.9 · 12", or "2 reviews" under three. */
export function cardReviewLine(summary: ExperienceReviewSummary | null | undefined, locale: "en" | "ja" = "en"): { text: string; label: string } | null {
  if (!summary) return null;
  const display = summaryDisplay(summary);
  if (display.kind === "rated") return locale === "ja"
    ? { text: `★ ${averageLabel(display.average)} · ${display.count}`, label: `5点満点中${averageLabel(display.average)}点、${countLabel(display.count, locale)}` }
    : { text: `★ ${averageLabel(display.average)} · ${display.count}`, label: `Rated ${averageLabel(display.average)} out of 5 from ${countLabel(display.count)}` };
  if (display.kind === "few") return { text: countLabel(display.count, locale), label: countLabel(display.count, locale) };
  return null;
}

/** Adds the review line to the cards that have one. */
export function withReviewLines(cards: CardModel[], summaries: ReadonlyMap<string, ExperienceReviewSummary>, locale: "en" | "ja" = "en"): CardModel[] {
  return cards.map((card) => {
    const line = cardReviewLine(summaries.get(card.slug), locale);
    return line ? { ...card, reviewLine: line } : card;
  });
}

/** "November 2026" / "2026年11月" for a publication time, in Japan time like every other date on the site. */
export function monthYear(iso: string, locale: "en" | "ja" = "en"): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return locale === "ja"
    ? new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "long", timeZone: "Asia/Tokyo" }).format(date)
    : new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "Asia/Tokyo" }).format(date);
}

/** Spoken form of a rating: "Rated 5 out of 5", "Rated 4.9 out of 5" / 「5点満点中4.9点」 (#886: a Japanese page reads it in Japanese). */
export const ratingLabel = (rating: number, locale: "en" | "ja" = "en") => {
  const value = Number.isInteger(rating) ? rating : averageLabel(rating);
  return locale === "ja" ? `5点満点中${value}点` : `Rated ${value} out of 5`;
};

/**
 * The words of "よかった点" (the public wording is English: `GUEST_REVIEW_TAGS`). The Japanese pages say them in Japanese; a word this site does not know is
 * kept as it is, never dropped.
 */
const TAG_LABELS_JA: Readonly<Record<string, string>> = {
  "Calm atmosphere": "落ち着いた雰囲気",
  "Good for beginners": "初めてでも安心",
  "Easy to find": "場所が分かりやすい",
  "Great host": "すてきなホスト",
  "Good value": "値段に見合う",
};
export const tagLabel = (label: string, locale: "en" | "ja" = "en") => (locale === "ja" ? TAG_LABELS_JA[label] ?? label : label);
