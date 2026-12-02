import { nihoIdOrNull } from "./providers";

/*
 * 選んでいるホスト（#964）。ホストの画面は、選んでいるホストをページの URL（`?providerId=`）に出さず、この cookie で覚える。
 * 値は providerId だけ。権限の守りではない：ページは毎回、サーバーがこの人のホスト（メンバー・担当）であるかを確かめてから選び、
 * 開けないホストの値は無視して既定（最初のホスト）に戻す（`hostPageContext`・`resolveCalendarContext`）。
 * ホスト画面の API（`/host/api/...`）は、この cookie では決めない：画面が表示しているホストの id を、今までどおり明示して送る。
 *
 * `?providerId=` 付きの古いリンク（メール・通知・招待・ログイン後の戻り・ブックマーク）と、ホストの切り替え（メニューのリンク）は、
 * proxy がこの cookie に入れ、`providerId` だけを外した URL へ置き換える（`hostProviderLinkRedirect`）。
 */
export const HOST_PROVIDER_COOKIE = "niho_host_provider";
/** 長め（1年）。開けないホストの値は無視されるだけなので、古くなっても害はない。 */
export const HOST_PROVIDER_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;
export const HOST_PROVIDER_COOKIE_PATH = "/host";

export function hostProviderCookieOptions() {
  return { httpOnly: true, secure: true, sameSite: "lax" as const, path: HOST_PROVIDER_COOKIE_PATH, maxAge: HOST_PROVIDER_COOKIE_MAX_AGE };
}

/**
 * 選んでいるホストを cookie から読むページ（`app/(host)/host/(console)` の各画面）。ここに無いパス（`/host/api/...`、ログイン、
 * カレンダーの Google 連携などの route handler）は、`?providerId=` を自分で読むので、proxy は触らない。
 * `/host/calendar` はページ、`/host/calendar/...` は route handler なので、カレンダーだけは完全一致。
 */
export const HOST_CONSOLE_SECTIONS = [
  "account", "analytics", "booking-guides", "bookings", "experiences", "home", "members", "menu", "messages",
  "preparations", "profile", "reviews", "sales", "seller", "settings", "support", "translate",
] as const;

export function isHostConsolePage(pathname: string): boolean {
  if (pathname === "/host/calendar" || pathname === "/host/calendar/") return true;
  const match = /^\/host\/([^/]+)(?:\/|$)/.exec(pathname);
  return Boolean(match && (HOST_CONSOLE_SECTIONS as readonly string[]).includes(match[1]!));
}

/**
 * `?providerId=` 付きでホストの画面へ来たとき：`providerId` だけを外した行き先（ほかのクエリ・`#` は残す）と、cookie に入れる値。
 * 形の正しくない値・2つ以上の値は cookie に入れない（外すだけ）。ホストの画面でない・`providerId` が無いときは null。
 */
export function hostProviderLinkRedirect(url: URL): { readonly location: URL; readonly providerId: string | null } | null {
  if (!isHostConsolePage(url.pathname) || !url.searchParams.has("providerId")) return null;
  const values = url.searchParams.getAll("providerId");
  const location = new URL(url.href);
  location.searchParams.delete("providerId");
  return { location, providerId: values.length === 1 ? nihoIdOrNull(values[0]) : null };
}
