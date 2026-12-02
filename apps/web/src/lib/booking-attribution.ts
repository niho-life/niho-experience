import type { ExperienceCheckoutRequest } from "@niho-experience/api-client";
import { doNotTrackEnabled } from "./analytics";

const UTM_FIELDS = [
  ["utm_source", "utmSource"],
  ["utm_medium", "utmMedium"],
  ["utm_campaign", "utmCampaign"],
  ["utm_content", "utmContent"],
] as const;
export const SAFE_UTM_VALUE = /^[a-z0-9_-]{1,64}$/;
/** 共有リンクの印（`?l=`、#945）：ホストが置き場所ごとに配るリンク。推測しにくい短い乱数。 */
export const SHARE_LINK_MARK = /^[a-z0-9]{6,16}$/;
/**
 * 共有リンクの印は、予約の流入に utm と同じ形で残す（予約の表は変えない）：`utm_source=share`・`utm_medium=share_link`・`utm_content=<印>`。
 * 分析は、この組を共有リンク（その印）として読む（`bookingTrafficSource`）。
 */
export const SHARE_LINK_UTM = Object.freeze({ source: "share", medium: "share_link" });

export type BookingAttribution = Partial<Pick<ExperienceCheckoutRequest, "utmSource" | "utmMedium" | "utmCampaign" | "utmContent">>;

/**
 * ブラウザーの「トラッキングしない」：DNT に加えて GPC（Global Privacy Control）も、DNT と同じ値にして渡す（#945）。
 * 予約の流入（utm・共有リンクの印）は、どちらかがオンなら残さない。
 */
export function doNotTrackSignal(navigator: { readonly doNotTrack?: string | null; readonly globalPrivacyControl?: boolean }): string | null {
  return navigator.globalPrivacyControl === true ? "1" : navigator.doNotTrack ?? null;
}

/** An in-memory first-touch store. It never writes to a URL, cookie, or device storage. */
export function createBookingAttributionStore() {
  let captured: BookingAttribution = {};

  return {
    capture(search: string, doNotTrack: string | null | undefined): void {
      if (doNotTrackEnabled(doNotTrack)) {
        captured = {};
        return;
      }
      if (Object.keys(captured).length > 0) return;
      const params = new URLSearchParams(search);
      const next: BookingAttribution = {};
      for (const [urlField, bodyField] of UTM_FIELDS) {
        const value = params.get(urlField);
        if (value && SAFE_UTM_VALUE.test(value)) next[bodyField] = value;
      }
      // 共有リンクの印（#945）は、utm が無いときだけ、utm と同じ形で（utm が付いていれば、そちらを先に）。
      const mark = params.get("l");
      if (Object.keys(next).length === 0 && mark && SHARE_LINK_MARK.test(mark)) {
        next.utmSource = SHARE_LINK_UTM.source; next.utmMedium = SHARE_LINK_UTM.medium; next.utmContent = mark;
      }
      captured = next;
    },

    read(doNotTrack: string | null | undefined): BookingAttribution {
      if (doNotTrackEnabled(doNotTrack)) {
        captured = {};
        return {};
      }
      return { ...captured };
    },
  };
}

const bookingAttribution = createBookingAttributionStore();

export function captureBookingAttribution(search: string, doNotTrack: string | null | undefined): void {
  bookingAttribution.capture(search, doNotTrack);
}

export function readBookingAttribution(doNotTrack: string | null | undefined): BookingAttribution {
  return bookingAttribution.read(doNotTrack);
}

/** What a booking sends: this visit's captured mark over a default (the embedded widget's, #638). Nothing with Do Not Track. */
export function attributionWithDefault(defaults: BookingAttribution | undefined, captured: BookingAttribution, doNotTrack: string | null | undefined): BookingAttribution {
  if (doNotTrackEnabled(doNotTrack)) return {};
  return { ...defaults, ...captured };
}
