/** The query a list page keeps when it asks to be loaded again: the date, guests, category and search words the person chose. */
const KEPT = ["date", "guests", "category", "q", "theme"] as const;

/** The page's own address with its filters, for 「もう一度試す」 on a failed list (#886): a retry that loses the person's search is not a retry. */
export function selfHref(path: string, query: Record<string, string | string[] | undefined>): string {
  const params = new URLSearchParams();
  for (const key of KEPT) {
    const value = query[key];
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) params.append(key, item);
  }
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}
