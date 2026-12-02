import "server-only";
import type { PrivacySettings } from "@/components/PrivacyNotice";
import { config } from "@/lib/config";
import { reviewWritingEnabled } from "@/lib/experience/guest-review-http";
import { getPublicSiteAnalyticsSettings } from "@/lib/public-site-analytics";
import type { SiteLocale } from "@/lib/localized-content";

/**
 * What the privacy notice describes, from this deployment's settings (#892). `/privacy` and `/ja/privacy` both read it, so the two
 * languages always describe the same set of features. A feature appears in the notice only while the code can really do it: the visit-count
 * section while NIHO Travel's own counts are on or the GA4 tag can load (a measurement ID from NIHO's public settings), the inquiry section
 * while the form is open, and so on.
 */
export async function privacyNoticeSettings(locale: SiteLocale): Promise<PrivacySettings> {
  const analytics = await getPublicSiteAnalyticsSettings();
  return {
    locale,
    policyUrl: config.privacyPolicyUrl,
    analytics: Boolean(analytics?.ga4MeasurementId),
    trafficCounts: config.travelerMetricsEnabled,
    inquiry: config.groupInquiryEnabled,
    twoSalesPlans: config.nihoSupportSalesEnabled,
    reviews: reviewWritingEnabled(),
    travelerAccounts: config.travelerAccountsEnabled,
    people: config.personMessagesEnabled && config.japaneseSiteEnabled && config.peoplePagesEnabled,
    host: config.hostConsoleEnabled ? {
      registration: config.hostSelfRegistrationEnabled,
      team: config.hostTeamInvitationsEnabled,
      calendar: config.resourceGoogleEnabled || config.googleBusySyncEnabled || config.googleBookingEventsEnabled,
      push: config.hostNotificationSettingsEnabled,
      translation: config.translationEnabled,
      writers: config.hostArticleLinksEnabled || config.nihoWriterEnabled,
      leaving: config.hostAccountsEnabled && config.apiMode === "http",
    } : null,
  };
}
