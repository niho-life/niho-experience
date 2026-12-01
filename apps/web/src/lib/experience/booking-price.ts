import { formatYen } from "@/lib/format";
import { jaYen } from "@/lib/ja-catalog";
import { expectedSiteBookingTotalYen } from "@/lib/experience/site-booking-rules";
import type { SitePublicOffer } from "@/lib/experience/site-publications";

/*
 * 合計の内訳 (#884)。大人×人数、子ども×人数、最低料金との差額を、そのまま足して合計になる行で見せる。
 * 0 円は「無料 / Free」と書く。日本語の円は、一覧・詳細と同じ半角の ¥（jaYen）。
 */

type Locale = "en" | "ja";

/** "¥5,000" / "¥5,000"; zero is "無料" / "Free". */
export function bookingMoney(amountYen: number, locale: Locale): string {
  if (amountYen === 0) return locale === "ja" ? "無料" : "Free";
  return locale === "ja" ? jaYen(amountYen) : formatYen(amountYen, "en");
}

export interface PriceLine {
  readonly key: "adults" | "children" | "minimum";
  readonly label: string;
  readonly amountYen: number;
}

export interface PriceBreakdown {
  readonly lines: readonly PriceLine[];
  /** The total the server calculates the same way (`expectedSiteBookingTotalYen`); null when the party is not one the offer takes. */
  readonly totalYen: number | null;
  /** Said once, in what happens: "this experience is charged from 4 guests". */
  readonly minimumNote: string | null;
}

const people = (count: number, locale: Locale, kind: "adult" | "child") => locale === "ja"
  ? `${kind === "adult" ? "大人" : "子ども"}${count}人`
  : kind === "adult" ? `${count} ${count === 1 ? "adult" : "adults"}` : `${count} ${count === 1 ? "child" : "children"}`;

function unitLine(key: "adults" | "children", unitYen: number, count: number, locale: Locale): PriceLine {
  const who = people(count, locale, key === "adults" ? "adult" : "child");
  // A free ticket is not "¥0 × 2": it is just free.
  return { key, label: unitYen === 0 ? who : `${bookingMoney(unitYen, locale)} × ${who}`, amountYen: unitYen * count };
}

export function priceBreakdown(offer: SitePublicOffer, adults: number, children: number, locale: Locale): PriceBreakdown {
  const totalYen = expectedSiteBookingTotalYen(offer, adults, children);
  const childPrice = offer.pricing.child?.priceYen ?? 0;
  const lines: PriceLine[] = [];
  if (adults > 0) lines.push(unitLine("adults", offer.pricing.adultPriceYen, adults, locale));
  if (children > 0 && offer.pricing.child) lines.push(unitLine("children", childPrice, children, locale));
  const ordinary = adults * offer.pricing.adultPriceYen + children * childPrice;
  const minimum = offer.minimumChargeableParticipants * offer.pricing.adultPriceYen;
  let minimumNote: string | null = null;
  if (totalYen !== null && minimum > ordinary) {
    const guests = offer.minimumChargeableParticipants;
    lines.push({ key: "minimum", label: locale === "ja" ? `${guests}人分に満たない分` : `Up to the ${guests}-guest minimum`, amountYen: minimum - ordinary });
    minimumNote = locale === "ja" ? `この体験は、${guests}人分の料金からです。` : `This experience is charged from ${guests} guests.`;
  }
  return { lines, totalYen, minimumNote };
}
