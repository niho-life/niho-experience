import { nihoIdOrNull } from "./providers";
import { hostCookieOptions } from "./session";

/*
 * 選んでいるホスト（#964）。ホストの画面は、選んでいるホストをページの URL（`?providerId=`）に出さず、この cookie で覚える。
 * 値は providerId だけ。権限の守りではない：ページは毎回、サーバーがこの人のホスト（メンバー・担当）であるかを確かめてから選び、
 * 開けないホストの値は無視する（`chosen-provider-server.ts`）。ホスト画面の API（`/host/api/...`）は、この cookie では決めない：
 * 画面が表示しているホストの id を、今までどおり明示して送る。
 *
 * `?providerId=` 付きの古いリンク（メール・通知・招待・ログイン後の戻り・ブックマーク）と、ホストの切り替え（メニューのリンク）は、
 * proxy がこの cookie に入れ、`providerId` だけを外した URL へ置き換える（`hostProviderLinkRedirect`）。そのとき：
 * - それまでの選択を「前の選択」に残す。リンクのホストが開けなければ、前の選択を開く（使えていた選択をリンクで失わない）。
 * - リンクが名前を出したことを、少しのあいだだけ印に残す。開けないホストの名前だったときだけ、ページが「開けませんでした」と言う。
 */
export const HOST_PROVIDER_COOKIE = "niho_host_provider";
/** The choice before the last link's (proxy), opened when that link named a host this person cannot open. */
export const HOST_PROVIDER_PREVIOUS_COOKIE = "niho_host_provider_prev";
/** A link just named this host (`!`: a value that is not a host id). Short-lived: only the page the link opens reads it. */
export const HOST_PROVIDER_ASKED_COOKIE = "niho_host_provider_asked";
export const HOST_PROVIDER_ASKED_MALFORMED = "!";
/** 長め（1年）。開けないホストの値は無視されるだけなので、古くなっても害はない。 */
export const HOST_PROVIDER_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;
export const HOST_PROVIDER_ASKED_MAX_AGE = 15;
export const HOST_PROVIDER_COOKIE_PATH = "/host";

/** HttpOnly, Secure, SameSite=Lax, on the console's path only. */
export function hostProviderCookieOptions(maxAge = HOST_PROVIDER_COOKIE_MAX_AGE) {
  return hostCookieOptions(HOST_PROVIDER_COOKIE_PATH, maxAge);
}

/** The three cookies, emptied: a logout leaves no host chosen for whoever uses this browser next. */
export const HOST_PROVIDER_COOKIES = [HOST_PROVIDER_COOKIE, HOST_PROVIDER_PREVIOUS_COOKIE, HOST_PROVIDER_ASKED_COOKIE] as const;

/**
 * 選んでいるホストを cookie から読むページ（`app/(host)/host/(console)` の各画面）。ここに無いパス（`/host/api/...`、ログイン、
 * カレンダーの Google 連携などの route handler）は、`?providerId=` を自分で読むので、proxy は触らない。
 * `/host/calendar` はページ、`/host/calendar/...` は route handler なので、カレンダーだけは完全一致。
 * proxy の matcher（`proxy.ts`）は、この一覧と同じ（単体テストで確かめる）。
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

export interface HostProviderLinkRedirect {
  /** The same page without `providerId` (the rest of the query kept). */
  readonly location: URL;
  /** The host the link chooses, when it is a well-formed id. */
  readonly providerId: string | null;
  /** What the asked-for mark says: the id, `!` for a value that is not an id, or null (an empty or doubled value: nothing asked). */
  readonly asked: string | null;
}

/**
 * `?providerId=` 付きでホストの画面へ来たとき：`providerId` だけを外した行き先（ほかのクエリは残す）と、cookie に入れる値。
 * 空の値・2つ以上の値は外すだけ。形の正しくない値は、選択を変えず、開けなかったことの印だけを残す。ホストの画面でない・
 * `providerId` が無いときは null。
 */
export function hostProviderLinkRedirect(url: URL): HostProviderLinkRedirect | null {
  if (!isHostConsolePage(url.pathname) || !url.searchParams.has("providerId")) return null;
  const values = url.searchParams.getAll("providerId");
  const location = new URL(url.href);
  location.searchParams.delete("providerId");
  if (values.length !== 1 || values[0] === "") return { location, providerId: null, asked: null };
  const providerId = nihoIdOrNull(values[0]);
  return { location, providerId, asked: providerId ?? HOST_PROVIDER_ASKED_MALFORMED };
}
