import { SAFE_UTM_VALUE } from "./booking-attribution";

/* 提供者経由の予約リンク (#751): referral as the fixed medium for the host's copied public page link. */

export const PROVIDER_LINK_SOURCE = "provider";
export const PROVIDER_LINK_MEDIUM = "referral";

/** The public page's address with the mark, or null for something that is not a link we would hand out. */
/** `japaneseOnly` (#59): a product with no English page lives at `/ja/experiences/{slug}`, so the link points there. */
export function providerBookingLink(input: { readonly origin: string; readonly slug: string; readonly japaneseOnly?: boolean }): string | null {
  if (!SAFE_UTM_VALUE.test(PROVIDER_LINK_SOURCE) || !SAFE_UTM_VALUE.test(PROVIDER_LINK_MEDIUM)) return null;
  if (typeof input.slug !== "string" || input.slug === "" || input.slug.length > 160) return null;
  let base: URL;
  try { base = new URL(input.origin); } catch { return null; }
  if (base.protocol !== "https:" && !(base.protocol === "http:" && (base.hostname === "localhost" || base.hostname === "127.0.0.1"))) return null;
  const url = new URL(`${input.japaneseOnly === true ? "/ja" : ""}/experiences/${encodeURIComponent(input.slug)}`, base.origin);
  url.searchParams.set("utm_source", PROVIDER_LINK_SOURCE);
  url.searchParams.set("utm_medium", PROVIDER_LINK_MEDIUM);
  return url.href;
}

/**
 * The link points at the live public page, so it is offered only for a published product whose saved draft is the live
 * version. While a change (for example a new slug) waits for the publication conditions the live page keeps its old
 * address and the draft's slug would not reach it (the same rule as the host's own "公開ページを見る").
 */
export function providerBookingLinkAvailable(product: { readonly status: string; readonly publicationNeedsUpdate: boolean }): boolean {
  return product.status === "PUBLISHED" && !product.publicationNeedsUpdate;
}
