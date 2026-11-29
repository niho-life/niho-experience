export const BOOKING_TERMS_VERSION = "travel-booking-2026-11-30-v1";
export const INDEPENDENT_SALES_TERMS_VERSION = "host-independent-2026-11-30-v1";
export const NIHO_SUPPORT_TERMS_VERSION = "host-niho-support-2026-11-30-v1";

export function bookingTermsPath(locale: "en" | "ja"): string {
  return locale === "ja" ? "/ja/booking/terms" : "/booking/terms";
}
