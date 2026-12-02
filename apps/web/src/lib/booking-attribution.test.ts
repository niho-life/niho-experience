import { describe, expect, it } from "vitest";
import { attributionWithDefault, createBookingAttributionStore, doNotTrackSignal } from "./booking-attribution";

describe("booking UTM attribution", () => {
  it("keeps only the four safe UTM fields in volatile first-touch state", () => {
    const store = createBookingAttributionStore();
    store.capture("?utm_source=partner_a01&utm_medium=referral&utm_campaign=pilot_2026q4&utm_content=table_card&email=guest%40example.com&token=secret", "0");
    store.capture("?utm_source=second_campaign", "0");

    expect(store.read("0")).toEqual({
      utmSource: "partner_a01",
      utmMedium: "referral",
      utmCampaign: "pilot_2026q4",
      utmContent: "table_card",
    });
  });

  it("does not capture or return attribution when Do Not Track is enabled", () => {
    const store = createBookingAttributionStore();
    store.capture("?utm_source=partner_a01", "1");
    expect(store.read("1")).toEqual({});

    store.capture("?utm_source=partner_a01", "0");
    expect(store.read("yes")).toEqual({});
    expect(store.read("0")).toEqual({});
  });

  it("drops malformed values and does not retain a full URL, referrer, or identifier", () => {
    const store = createBookingAttributionStore();
    store.capture("?utm_source=Guest%40Example.com&utm_campaign=valid_01&utm_id=visitor-1", "0");
    expect(store.read("0")).toEqual({ utmCampaign: "valid_01" });
  });
});

describe("共有リンクの印を予約の流入に残す（#945）", () => {
  it("`?l=` の印は、utm と同じ形（share / share_link / 印）で残す。予約の表は変えない", () => {
    const store = createBookingAttributionStore();
    store.capture("?l=ig7k2abc", "0");
    expect(store.read("0")).toEqual({ utmSource: "share", utmMedium: "share_link", utmContent: "ig7k2abc" });
  });

  it("utm が付いていれば utm が先。形の違う印は残さない。DNT なら何も残さない", () => {
    const withUtm = createBookingAttributionStore();
    withUtm.capture("?l=ig7k2abc&utm_source=instagram", "0");
    expect(withUtm.read("0")).toEqual({ utmSource: "instagram" });
    for (const mark of ["UPPER123", "short", "x".repeat(17), "ig7k2abc/../x"]) {
      const store = createBookingAttributionStore();
      store.capture(`?l=${encodeURIComponent(mark)}`, "0");
      expect(store.read("0"), mark).toEqual({});
    }
    const dnt = createBookingAttributionStore();
    dnt.capture("?l=ig7k2abc", "1");
    expect(dnt.read("0")).toEqual({});
  });

  it("GPC も DNT と同じ（どちらかがオンなら残さない）", () => {
    expect(doNotTrackSignal({ doNotTrack: null, globalPrivacyControl: true })).toBe("1");
    expect(doNotTrackSignal({ doNotTrack: "1" })).toBe("1");
    expect(doNotTrackSignal({ doNotTrack: null, globalPrivacyControl: false })).toBeNull();
    const store = createBookingAttributionStore();
    store.capture("?l=ig7k2abc&utm_source=instagram", doNotTrackSignal({ doNotTrack: null, globalPrivacyControl: true }));
    expect(store.read(null)).toEqual({});
  });

  it("埋め込みの既定（provider / embed）より、来たときの印が先", () => {
    const store = createBookingAttributionStore();
    store.capture("?l=ig7k2abc", "0");
    expect(attributionWithDefault({ utmSource: "provider", utmMedium: "embed" }, store.read("0"), "0")).toEqual({ utmSource: "share", utmMedium: "share_link", utmContent: "ig7k2abc" });
  });
});

describe("attributionWithDefault", () => {
  const widget = { utmSource: "provider", utmMedium: "embed" };

  it("puts what the visit captured over the default", () => {
    expect(attributionWithDefault(widget, {}, "0")).toEqual(widget);
    expect(attributionWithDefault(widget, { utmSource: "newsletter", utmCampaign: "spring" }, null)).toEqual({ utmSource: "newsletter", utmMedium: "embed", utmCampaign: "spring" });
    expect(attributionWithDefault(undefined, { utmSource: "partner" }, undefined)).toEqual({ utmSource: "partner" });
  });

  it("sends nothing with Do Not Track, the default included", () => {
    expect(attributionWithDefault(widget, {}, "1")).toEqual({});
    expect(attributionWithDefault(widget, { utmSource: "newsletter" }, "yes")).toEqual({});
  });
});
