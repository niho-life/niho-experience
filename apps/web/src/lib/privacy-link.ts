import type { FooterLinkV1 } from "@niho/experience-presentation/v1";
import type { SiteLocale } from "./localized-content";

/** The traveler privacy notice in English (#285). The Japanese notice is `JAPANESE_PRIVACY_PATH`; the two are a language pair. */
export const PRIVACY_PATH = "/privacy";

/** The same notice in Japanese (#892). Every privacy link a Japanese reader sees goes through `privacyPath`, so this is the one place it is named. */
export const JAPANESE_PRIVACY_PATH = "/ja/privacy";

/** The privacy notice a reader of `locale` is sent to. */
export function privacyPath(locale: SiteLocale): string {
  return locale === "ja" ? JAPANESE_PRIVACY_PATH : PRIVACY_PATH;
}

/**
 * The footer's privacy link, supplied by code like the other extra footer links (components/SiteChrome.tsx): 「プライバシー」 to the
 * Japanese notice on the Japanese site, "Privacy" to the English one. `/ja/privacy` is already a Japanese path, so the
 * locale-aware link leaves it as it is (SiteLocale.localeHref).
 */
export function privacyFooterLink(locale: SiteLocale): FooterLinkV1 {
  return { href: privacyPath(locale), label: locale === "ja" ? "プライバシー" : "Privacy" };
}
