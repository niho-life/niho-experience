import { HOST_ACCOUNT_PATH, HOST_BOOKINGS_PATH, HOST_EXPERIENCES_PATH, HOST_MEMBERS_PATH, HOST_MENU_PATH, HOST_MESSAGES_PATH, HOST_NAV, HOST_PROFILE_PATH, HOST_REVIEWS_PATH, HOST_SALES_PATH, HOST_SELLER_PATH, HOST_SETTINGS_PATH, HOST_SUPPORT_PATH, HOST_TRANSLATE_PATH } from "@/lib/host/routes";

/** Path only: `?providerId=` (and any other query or hash) never changes which item is selected. */
function pathOf(location: string): string {
  const path = location.split(/[?#]/, 1)[0] ?? "";
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

/**
 * Screens under the phone menu/予約 without a desktop menu item: レビュー (#108) and 通訳 (#401).
 * instead of the provider header and bottom tabs.
 */
const MENU_SUB_SCREENS: readonly string[] = [HOST_REVIEWS_PATH];
const SETTINGS_SUB_SCREENS: readonly string[] = [HOST_MEMBERS_PATH, HOST_PROFILE_PATH, HOST_SELLER_PATH, HOST_SUPPORT_PATH];

const isUnder = (path: string, target: string) => path === target || path.startsWith(`${target}/`);

/** The menu item for a location: its own page, the pages under it, and the settings sub screens. */
export function isHostNavActive(location: string, href: string): boolean {
  const path = pathOf(location);
  const target = pathOf(href);
  if (isUnder(path, target)) return true;
  if (target === HOST_MENU_PATH && MENU_SUB_SCREENS.some((screen) => isUnder(path, screen))) return true;
  if (target === HOST_SETTINGS_PATH) return SETTINGS_SUB_SCREENS.some((screen) => isUnder(path, screen));
  return false;
}

/** The query of a location ("a=1" from "/host/bookings?a=1#x"). */
function queryOf(location: string): string {
  const at = location.indexOf("?");
  return at < 0 ? "" : (location.slice(at + 1).split("#", 1)[0] ?? "");
}

/**
 * Sub screens that live in a page's query instead of a path of their own, so the page keeps its
 * list's state: one booking of 予約 (`/host/bookings?booking=…`, #90) and one thread of
 * メッセージ (`?thread=…`, or a booking's thread to start: `?booking=…`, #106).
 */
const QUERY_SUB_SCREENS: readonly { path: string; params: readonly string[]; label: string }[] = [
  { path: HOST_BOOKINGS_PATH, params: ["booking", "ota"], label: "予約" },
  { path: HOST_MESSAGES_PATH, params: ["thread", "booking"], label: "メッセージ" },
];

/**
 * Pages under a menu item and the query sub screens above get a
 * back header on phones instead of the provider header and bottom tabs. Returns where it leads back
 * to, or null on the top pages. `search` is the page's query (useSearchParams); without
 * it, the query written in `location` counts.
 */
export function hostBackLink(location: string, search?: string | URLSearchParams | null): { href: string; label: string } | null {
  const path = pathOf(location);
  if ([HOST_SALES_PATH, HOST_SETTINGS_PATH, HOST_ACCOUNT_PATH].includes(path)) return { href: HOST_MENU_PATH, label: "メニュー" };
  for (const item of HOST_NAV) {
    if (path.startsWith(`${item.href}/`)) return { href: item.href, label: item.label };
  }
  const query = new URLSearchParams(search ?? queryOf(location));
  for (const sub of QUERY_SUB_SCREENS) {
    if (path === sub.path && sub.params.some((param) => query.get(param))) return { href: sub.path, label: sub.label };
  }
  if (SETTINGS_SUB_SCREENS.some((screen) => isUnder(path, screen))) return { href: HOST_SETTINGS_PATH, label: "設定" };
  if (MENU_SUB_SCREENS.some((screen) => isUnder(path, screen))) return { href: HOST_MENU_PATH, label: "メニュー" };
  if (isUnder(path, HOST_TRANSLATE_PATH)) return { href: HOST_BOOKINGS_PATH, label: "予約" };
  return null;
}

/** The calendar and menu render their own headings, and details carry a back link. */
export function hostTopHeadingTitle(location: string, search?: URLSearchParams | string | null): string | null {
  const path = pathOf(location);
  if (hostBackLink(location, search)) return null;
  if (path === HOST_BOOKINGS_PATH) return "予約";
  if (path === HOST_EXPERIENCES_PATH) return "体験";
  return path === HOST_MESSAGES_PATH ? "メッセージ" : null;
}

/**
 * Where switching the provider goes from a location: the same page, except a page under a
 * section (one experience), which may not exist for the other provider: its section.
 */
export function providerSwitchPath(location: string): string {
  const path = pathOf(location);
  for (const item of HOST_NAV) {
    if (path.startsWith(`${item.href}/`)) return item.href;
  }
  return path;
}
