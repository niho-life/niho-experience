import "server-only";
import { cache } from "react";
import { config } from "./config";
import { guideRepository } from "./experience/store-server";

/**
 * Where the header's language switch leads from an article that has a counterpart (#928): both directions, by full path, for the pairs
 * whose two articles are published for everyone. An article with no such pair is not here, and the switch goes where it always has
 * (the other language's top page). Database source only; an unavailable database says nothing (the switch stays as it was).
 */
export const guidePairLinks = cache(async (): Promise<Readonly<Record<string, string>>> => {
  if (config.guidePublicSource !== "database") return {};
  try {
    const repository = guideRepository();
    if (repository === null) return {};
    return guidePairLinksOf(await repository.listPublicPairs());
  } catch {
    return {};
  }
});

export function guidePairLinksOf(pairs: readonly { readonly enSlug: string; readonly jaSlug: string }[]): Readonly<Record<string, string>> {
  const links: Record<string, string> = {};
  for (const pair of pairs) {
    links[`/guides/${pair.enSlug}`] = `/ja/guides/${pair.jaSlug}`;
    links[`/ja/guides/${pair.jaSlug}`] = `/guides/${pair.enSlug}`;
  }
  return Object.freeze(links);
}
