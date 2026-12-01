import { cleanIconUrl } from "./session";

/**
 * The NIHO account's name and photo as every host screen shows them (#859): the header menu, メニュー, アカウント, 記事 (/write) and
 * メンバー. One place decides, so the four screens cannot disagree. The name and the photo are decided apart, each by the first that has one:
 *
 *   1. what NIHO gave at sign-in (kept on the session row, display only);
 *   2. the person's own profile (設定 › プロフィール › あなた), the draft included because it is only ever shown to them;
 *   3. nothing: 「NIHO アカウント」 and the person's glyph. Never 「アカウント」 as if it were a name, never the email address.
 *
 * A name is the empty string when there is none: the screen writes `NIHO_ACCOUNT_NAME` itself (`accountLabel`).
 */
export const NIHO_ACCOUNT_NAME = "NIHO アカウント";

export interface HostAccountDisplay {
  /** "" when there is no name. */
  readonly displayName: string;
  /** HTTPS (NIHO's photo) or this site's own photo path (the person's profile); null when there is none. */
  readonly iconUrl: string | null;
  /**
   * The photo to try when `iconUrl` cannot be read: the person's own profile photo, kept behind a NIHO photo that expires (a signed URL).
   * After it, the initial (or the person's glyph). Absent when `iconUrl` is already the profile's or there is no profile photo.
   */
  readonly fallbackIconUrl?: string | null;
}

/** One of the person's own profiles (a host's メンバー profile of themselves), reduced to what a screen shows. */
export interface OwnProfileDisplay {
  readonly name: string | null;
  readonly photoUrl: string | null;
}

const EMAIL_LIKE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OWN_PHOTO_PATH = /^\/host\/api\/member-profiles\/[A-Za-z0-9._:-]{1,128}\/photo\?assetId=[A-Za-z0-9._:%-]{1,200}$/;

/** A name worth showing: trimmed, and never an email address (some sessions once carried the sign-in address as the name). "" for none. */
export function accountNameOrEmpty(value: unknown): string {
  if (typeof value !== "string") return "";
  const name = value.replace(/\s+/g, " ").trim();
  return name !== "" && !EMAIL_LIKE.test(name) ? name : "";
}

function ownPhotoOrNull(value: unknown): string | null {
  return typeof value === "string" && OWN_PHOTO_PATH.test(value) ? value : null;
}

/**
 * Whether a photo URL goes stale by itself: a signed URL (NIHO's uploaded images are, with an expiry) carries its signature and expiry in the query.
 * Such a photo is shown while it reads and the person's own one stands behind it; a plain URL has nothing behind it to read.
 */
export function photoMayExpire(url: unknown): boolean {
  if (typeof url !== "string") return false;
  try {
    for (const key of new URL(url).searchParams.keys()) {
      if (/sig|expire|token|credential|policy|key-pair|^se$|^sp$|^sv$|^sr$/i.test(key)) return true;
    }
  } catch { /* not a URL: nothing to expire */ }
  return false;
}

/** The name and photo to show, from the session's own and the person's profiles in the order the caller found them. */
export function resolveAccountDisplay(
  session: { readonly displayName?: unknown; readonly iconUrl?: unknown },
  profiles: readonly OwnProfileDisplay[] = [],
): HostAccountDisplay {
  const name = accountNameOrEmpty(session.displayName)
    || profiles.map((profile) => accountNameOrEmpty(profile.name)).find((candidate) => candidate !== "")
    || "";
  const sessionPhoto = cleanIconUrl(session.iconUrl);
  const ownPhoto = profiles.map((profile) => ownPhotoOrNull(profile.photoUrl)).find((candidate) => candidate !== null) ?? null;
  // NIHO's photo first; the person's own one behind it, for when NIHO's cannot be read any more.
  return {
    displayName: name,
    iconUrl: sessionPhoto ?? ownPhoto,
    ...(sessionPhoto && ownPhoto ? { fallbackIconUrl: ownPhoto } : {}),
  };
}

/** What a screen writes where the name goes. */
export const accountLabel = (account: Pick<HostAccountDisplay, "displayName">): string => account.displayName || NIHO_ACCOUNT_NAME;

/**
 * Whether the session alone settles the name and the photo, so the person's profile need not be read: it has a name and a photo that does not
 * expire. A photo that does (a signed URL) is kept with the profile's behind it (#859).
 */
export function sessionHasNameAndPhoto(session: { readonly displayName?: unknown; readonly iconUrl?: unknown }): boolean {
  const photo = cleanIconUrl(session.iconUrl);
  return accountNameOrEmpty(session.displayName) !== "" && photo !== null && !photoMayExpire(photo);
}

/** The profile page's draft as a display: its name and, when its photo is ready, the host-API path only the signed-in member can read. */
export function ownProfileDisplay(providerId: string, draft: { readonly name: string; readonly photoReady: boolean; readonly photo: { readonly assetId: string } | null } | null): OwnProfileDisplay {
  if (!draft) return { name: null, photoUrl: null };
  return {
    name: draft.name,
    photoUrl: draft.photoReady && draft.photo
      ? `/host/api/member-profiles/${encodeURIComponent(providerId)}/photo?assetId=${encodeURIComponent(draft.photo.assetId)}`
      : null,
  };
}
