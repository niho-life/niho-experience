import type { Guide } from "@/content/guides";

/**
 * Where the header's language switch leads from an article that has a counterpart (#928): both directions, by full path, for the
 * articles whose counterpart is published for everyone too (the store leaves `pair` out otherwise). Derived from the guides a layout
 * already has (the English list, or the Japanese one), so it costs no read of its own and lives exactly as long as they do.
 * An article with no such pair is not here, and the switch goes where it always has (the other language's top page).
 */
export function guidePairLinksOf(guides: readonly Pick<Guide, "slug" | "pair">[]): Readonly<Record<string, string>> {
  const links: Record<string, string> = {};
  for (const guide of guides) {
    if (guide.pair === undefined) continue;
    const here = guide.pair.language === "ja" ? `/guides/${guide.slug}` : `/ja/guides/${guide.slug}`;
    const there = guide.pair.language === "ja" ? `/ja/guides/${guide.pair.slug}` : `/guides/${guide.pair.slug}`;
    links[here] = there;
    links[there] = here;
  }
  return Object.freeze(links);
}
