import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GuestBookingDetails } from "./GuestBookingDetails";

/** 予約ページの集合案内：英語の旅行者には英語の組、無ければホストの言葉のまま（そう言う）（#887）。合成データ。 */
const NOW = new Date("2026-11-10T00:00:00.000Z");
const VIEW = {
  publicBookingId: "bk_synthetic", status: "CONFIRMED", experienceTitle: "Synthetic walk", experienceSlug: "sample-walk",
  localDate: "2026-11-14", localStartTime: "10:00", timeZone: "Asia/Tokyo", startUtc: "2026-11-14T01:00:00.000Z", endUtc: "2026-11-14T02:30:00.000Z",
  adultCount: 2, childCount: 0, totalAmount: 7500, currency: "JPY", cancellationPolicy: "FREE_UNTIL_48H", freeCancellationUntilUtc: "2026-11-12T01:00:00.000Z",
  hostDisplayName: "Sample Host", guestName: "Sample Guest", guestLanguage: "EN", bookedAtUtc: "2026-10-31T01:00:00.000Z", cancelledAtUtc: null,
  refunds: [], meetingGuide: null,
};
const GUIDE = { photoUrl: null, mapUrl: null, accessInstructions: "", entranceInstructions: "", itemsToBring: [], weatherPlan: "" };

const page = (over: Record<string, unknown>) => renderToStaticMarkup(createElement(GuestBookingDetails, { booking: { ...VIEW, ...over } as never, now: NOW }));

describe("予約ページの集合案内の言語（#887）", () => {
  it("英語の旅行者に英語の組を出し、日本語の住所を並べる。ホストの言葉のままとは言わない", () => {
    const html = page({ meetingGuide: { ...GUIDE, collectionOverview: "Blue flag at the station", address: "1-2-3 Kamakura (east exit)", inHostLanguage: false, addressJa: "鎌倉市1-2-3" } });
    expect(html).toContain("Meeting details");
    expect(html).toContain("Blue flag at the station");
    expect(html).toContain("1-2-3 Kamakura (east exit)");
    expect(html).toContain("Address in Japanese (for taxis and maps): ");
    expect(html).toContain("鎌倉市1-2-3");
    expect(html).not.toContain("in the language your host wrote them in");
  });

  it("英語の組が無いときはホストの言葉のまま出し、そう言う（日本語の住所を重ねて出さない）", () => {
    const html = page({ meetingGuide: { ...GUIDE, collectionOverview: "青い旗の前", address: "鎌倉市1-2-3", inHostLanguage: true, addressJa: null } });
    expect(html).toContain("青い旗の前");
    expect(html).toContain("These details are shown in the language your host wrote them in.");
    expect(html).not.toContain("Address in Japanese");
  });

  it("日本語の予約は、日本語の組をそのまま出し、言語の注記も重ねた住所も出さない", () => {
    const html = page({ guestLanguage: "JA", meetingGuide: { ...GUIDE, collectionOverview: "青い旗の前", address: "鎌倉市1-2-3", inHostLanguage: false, addressJa: null } });
    expect(html).toContain("集合場所のご案内");
    expect(html).toContain("青い旗の前");
    expect(html).not.toContain("ホストが書いた言語のまま");
    expect(html).not.toContain("Address in Japanese");
  });
});
