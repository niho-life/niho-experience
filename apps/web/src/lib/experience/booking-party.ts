import type { SitePublicOffer } from "@/lib/experience/site-publications";

/*
 * 人数の書き方と、日を変えたときの人数の保ち方 (#884)。
 */

/** "2 adults, 1 child" / "大人2人、子ども1人". One word for one, another for more ("1 adults" is not said). */
export function guestCountLabel(adults: number, children: number, locale: "en" | "ja"): string {
  if (locale === "ja") return [`大人${adults}人`, children > 0 ? `子ども${children}人` : ""].filter(Boolean).join("、");
  return [`${adults} ${adults === 1 ? "adult" : "adults"}`, children > 0 ? `${children} ${children === 1 ? "child" : "children"}` : ""].filter(Boolean).join(", ");
}

/**
 * The party that fits `offer` on a date with `seatsLeft`, as close as it can be to the one the guest already chose: unchanged when it
 * fits (a different date keeps the party), else children come off first, then adults down to the seats; below the minimum, adults are added.
 */
export function fitSiteParty(offer: Pick<SitePublicOffer, "minimumParticipants" | "maxPartySize" | "pricing">, seatsLeft: number, adults: number, children: number): { adults: number; children: number } {
  const cap = Math.max(1, Math.min(offer.maxPartySize, seatsLeft));
  const childAllowed = offer.pricing.child !== null;
  let a = Math.max(0, Math.trunc(adults));
  let c = childAllowed ? Math.max(0, Math.trunc(children)) : 0;
  let overflow = a + c - cap;
  if (overflow > 0) {
    const fewerChildren = Math.min(c, overflow);
    c -= fewerChildren;
    overflow -= fewerChildren;
    a = Math.max(0, a - overflow);
  }
  // Children need an adult where the offer says so.
  if (c > 0 && offer.pricing.child?.adultRequired && a === 0) a = 1;
  if (a + c > cap) c = Math.max(0, cap - a);
  if (a + c < offer.minimumParticipants) a = Math.min(cap - c, offer.minimumParticipants - c);
  return { adults: Math.max(a, c === 0 ? Math.min(1, cap) : 0), children: c };
}
