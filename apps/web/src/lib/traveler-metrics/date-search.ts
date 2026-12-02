import type { Occurrence } from "@niho-experience/api-client";
import type { CardOffer } from "@/lib/card-model";
import { fitsPartySize, matchingOccurrence } from "@/lib/date-filter";
import type { MetricDateResult } from "./events";

/**
 * 一覧で日付を絞り込んだとき（#965、docs/host-analytics.md）に数える体験と区切り。絞り込みにかけた体験（人数に合う、この画面で予約を
 * 受ける体験）それぞれに、その日に人数に合う空きがある（open）・開催はあるが取れない（full）・開催が無い（none）を添える。
 * 一覧に出なかった体験も数える：その日に開催が無いことこそ、ホストが知りたい需要だから。
 */
export function listDateSearches(input: {
  readonly cards: readonly { readonly slug: string; readonly offers: readonly CardOffer[] }[];
  readonly bySlug: ReadonlyMap<string, readonly Occurrence[]>;
  /** この画面で予約を受ける体験の slug（ほかは、受け口が知らない体験なので送らない）。 */
  readonly sold: ReadonlySet<string>;
  readonly date: string;
  readonly guests: number | null;
}): { readonly slug: string; readonly detail: `${string}:${MetricDateResult}` }[] {
  return input.cards.flatMap((card) => {
    if (!input.sold.has(card.slug) || !fitsPartySize(card.offers, input.guests)) return [];
    const occurrences = input.bySlug.get(card.slug) ?? [];
    const result: MetricDateResult = matchingOccurrence(occurrences, card.offers, input.date, input.guests) ? "open"
      : occurrences.some((occurrence) => occurrence.date === input.date) ? "full" : "none";
    return [{ slug: card.slug, detail: `${input.date}:${result}` as const }];
  });
}
