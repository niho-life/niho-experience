import type { ExperienceOffer } from "@niho-experience/api-client";
import type { ExperienceDetailForSite, ExperienceSummaryForSite, PublicImageForSite } from "./experience-types";
import { EN_STATIC_COPY_V1, type StaticCopyAccessorV1 } from "@niho/experience-presentation/v1";
import { formatDuration, formatExperiencePriceYen } from "./format";
import { joinAnd, scheduleSummary } from "./schedule";
import { editorialOf } from "./themes";

/**
 * Card display model. The catalog summary has no hosts, weekdays or capacity, so the
 * server merges each listed experience with its public detail. When a detail could
 * not be read the card falls back to the summary alone instead of disappearing.
 */

export type Face = { name: string; initial: string; image: PublicImageForSite | null };

/** Only what the browser needs to match availability to party size. */
export type CardOffer = Pick<ExperienceOffer, "id" | "minimumParticipants" | "maxPartySize">;

export type CardModel = {
  slug: string;
  title: string;
  lead: string;
  cover: PublicImageForSite | null;
  /** "with Takuya, Hasami & わか", the provider name when no hosts are listed, or the editor's words (lib/themes.ts). */
  withLabel: string;
  face: Face;
  /** "Up to 8 guests" / "2–4 guests" ("Private · 2–4 guests" only when the booking mode says the whole sitting is one party's). Null without the detail. */
  groupLabel: string | null;
  durationLabel: string;
  language: { short: string; full: string } | null;
  /** "Tue · Thu · Sat · 6:00 PM" (JST). Null without the detail. */
  scheduleLabel: string | null;
  priceLabel: string;
  /** True when options have different adult prices, so the price reads "From ¥X". */
  priceIsFrom: boolean;
  offers: CardOffer[];
  /**
   * False for an experience whose page is public but whose bookings are not open yet (#706): the card says so and the list puts it
   * after the ones a guest can book. Absent (legacy NIHO cards) means bookable.
   */
  bookingAvailable?: boolean;
  /** "★ 4.9 · 12" or "2 reviews". Only for experiences that have reviews (lib/reviews-ui.ts); the average only from three. */
  reviewLine?: { text: string; label: string };
};

/** First character (grapheme-safe for kana and emoji), upper-cased for Latin names. */
export function initialOf(name: string): string {
  const trimmed = name.trim();
  const first = Array.from(trimmed)[0] ?? "?";
  return first.toLocaleUpperCase("en-US");
}

export function faceOf(e: Pick<ExperienceDetailForSite, "hosts" | "provider">): Face {
  const host = e.hosts[0];
  if (host) return { name: host.displayName, initial: initialOf(host.displayName), image: host.avatar };
  return { name: e.provider.name, initial: initialOf(e.provider.name), image: e.provider.logo };
}

/** Cards and the home host row: the data's face, or a preview-only stand-in when no hosts are listed. */
export function cardFaceOf(e: Pick<ExperienceDetailForSite, "slug" | "hosts" | "provider">, pilotPreview = false): Face {
  const face = faceOf(e);
  const stand = e.hosts.length ? undefined : editorialOf(e, pilotPreview)?.face;
  return stand ? { ...face, image: { url: stand } } : face;
}

export function hostNames(e: Pick<ExperienceDetailForSite, "hosts" | "provider">): string {
  return e.hosts.length ? joinAnd(e.hosts.map((host) => host.displayName)) : e.provider.name;
}

/** How the places of a sitting are sold: per person (SEAT, shared with other guests) or one party takes the whole sitting (PRIVATE_GROUP). */
export type GuestBookingMode = "SEAT" | "PRIVATE_GROUP";

/**
 * The group size on a card and on the detail page (#886).
 *
 * 「貸切」は、本当に1組で貸し切る体験（`bookingMode` が PRIVATE_GROUP）だけに付ける。最低人数が2以上だというだけでは、ほかの参加者と
 * 一緒になる体験もあるので、「貸切」とは言わず人数の幅だけを出す。`bookingMode` は公開の体験の応答にまだ無い（体験ごとの在庫の設定の中）ので、
 * 渡されないうちは「貸切」を出さない。
 */
export function groupSizeLabel(offers: Pick<ExperienceOffer, "capacity" | "maxPartySize" | "minimumParticipants">[], locale: "en" | "ja" = "en", copy: StaticCopyAccessorV1 = EN_STATIC_COPY_V1, bookingMode?: GuestBookingMode): string | null {
  if (!offers.length) return null;
  const min = Math.min(...offers.map((offer) => offer.minimumParticipants));
  const max = Math.max(...offers.map((offer) => offer.maxPartySize));
  if (bookingMode === "PRIVATE_GROUP") {
    return locale === "ja" ? copy.text("card.privateGuests", { min, max }) : min === max ? `Private · ${max} guests` : `Private · ${min}–${max} guests`;
  }
  if (offers.every((offer) => offer.minimumParticipants > 1)) {
    if (locale === "ja") return min === max ? `${max}名` : `${min}〜${max}名`;
    return min === max ? `${max} guests` : `${min}–${max} guests`;
  }
  return locale === "ja" ? copy.text("card.upToGuests", { count: max }) : max === 1 ? "1 guest" : `Up to ${max} guests`;
}

/**
 * The host's language note in one form, on the card and on the detail page alike (#886): the language names, joined with " · ".
 * "English & Japanese" and "Japanese / English" → "English · Japanese"; "Japanese & basic English" → "Japanese · basic English".
 * No codes ("EN · JA") and no mixed separators. A note that is not a list of languages is kept as written.
 */
export function shortLanguageNote(note: string): string {
  const text = note.trim();
  if (/english-speaking guide/i.test(text)) return "English guide";
  const parts = text
    .replace(/\b(\w+) \(basic\)/gi, "basic $1")
    .split(/\s*(?:&|,|\/|\band\b|\bwith\b)\s*/i)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length <= 1) return text;
  return parts.join(" · ");
}

function durationLabel(summary: ExperienceSummaryForSite, locale: "en" | "ja"): string {
  const { minMinutes, maxMinutes } = summary.duration;
  return minMinutes === maxMinutes ? formatDuration(minMinutes, locale) : `${formatDuration(minMinutes, locale)}–${formatDuration(maxMinutes, locale)}`;
}

export function buildCardModel(summary: ExperienceSummaryForSite, detail: ExperienceDetailForSite | null, pilotPreview = false, locale: "en" | "ja" = "en", copy: StaticCopyAccessorV1 = EN_STATIC_COPY_V1): CardModel {
  const base = {
    slug: summary.slug,
    title: summary.title,
    lead: summary.lead,
    cover: summary.cover,
    durationLabel: durationLabel(summary, locale),
    priceLabel: formatExperiencePriceYen(summary.priceFrom.amountYen, locale),
  };
  const withOverride = editorialOf(summary, pilotPreview)?.withLabel;
  if (!detail) {
    return {
      ...base,
      withLabel: locale === "ja" ? `${withOverride ?? summary.provider.name}と一緒に` : `with ${withOverride ?? summary.provider.name}`,
      face: { name: summary.provider.name, initial: initialOf(summary.provider.name), image: null },
      groupLabel: null,
      language: null,
      scheduleLabel: null,
      priceIsFrom: false,
      offers: [],
    };
  }
  return {
    ...base,
    withLabel: locale === "ja" ? `${withOverride ?? hostNames(detail)}と一緒に` : `with ${withOverride ?? hostNames(detail)}`,
    face: cardFaceOf(detail, pilotPreview),
    groupLabel: groupSizeLabel(detail.offers, locale, copy),
    language: { short: shortLanguageNote(detail.languageNote), full: detail.languageNote },
    scheduleLabel: scheduleSummary(detail.offers, locale),
    priceIsFrom: new Set(detail.offers.map((offer) => offer.pricing.adultPriceYen)).size > 1,
    offers: detail.offers.map((offer) => ({ id: offer.id, minimumParticipants: offer.minimumParticipants, maxPartySize: offer.maxPartySize })),
  };
}

export function buildCardModels(summaries: ExperienceSummaryForSite[], details: ReadonlyMap<string, ExperienceDetailForSite>, pilotPreview = false, locale: "en" | "ja" = "en", copy: StaticCopyAccessorV1 = EN_STATIC_COPY_V1): CardModel[] {
  return summaries.map((summary) => buildCardModel(summary, details.get(summary.slug) ?? null, pilotPreview, locale, copy));
}
