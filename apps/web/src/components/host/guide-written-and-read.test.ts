import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { guideKeepingEnglish, meetingGuideForLanguage, validateGuestMeetingGuide, type BookingMeetingGuideEmail, type GuestMeetingGuide } from "@niho-experience/experience-store";
import { GuestBookingDetails } from "@/components/GuestBookingDetails";
import { bookingMeetingGuideEmail } from "@/lib/mail/templates";
import { canonicalPublicationJson } from "./publication-confirmation";
import { blankGuideText, comparableGuide, guideForSave, type GuideWithEnglish } from "./publication-guide-languages";

/*
 * 書いた集合案内が、読む側（予約ページ・前日のメール・ホストの画面）で正しく選ばれる（#887）。
 * ホストの編集が送る形（`guideForSave`）を、サーバーと同じ関数（検証・残す規則・言語の選び方）に通し、
 * 予約ページと前日のメールの出方まで見る。合成データ。
 */
const PHOTO = "00000000-0000-4000-8000-000000000401";
const japanese: GuideWithEnglish = { collectionOverview: "青い旗の前", address: "鎌倉市1-2-3", accessInstructions: "東へ歩きます。", entranceInstructions: "", mapUrl: null, photoAssetId: PHOTO, itemsToBring: ["水筒"], weatherPlan: "雨なら屋内。" };
const english = { collectionOverview: "Blue flag at the station", address: "1-2-3 Kamakura (east exit)", accessInstructions: "Walk east.", entranceInstructions: "", itemsToBring: ["Water bottle"], weatherPlan: "Indoors if it rains." };
const NOTE = "These details are shown in the language your host wrote them in.";

/** 保存の経路：画面が送る形 → サーバーの検証 → 保存済みの英語の組を残す／消す規則。 */
const saved = (sent: unknown, stored: GuestMeetingGuide | null = null): GuestMeetingGuide => guideKeepingEnglish(sent, validateGuestMeetingGuide(sent), stored);

/** 読む側：予約ページとメールの、その言語の旅行者への出方。 */
function read(guide: GuestMeetingGuide, language: "EN" | "JA") {
  const chosen = meetingGuideForLanguage(guide, language);
  const meetingGuide = { ...chosen.text, mapUrl: guide.mapUrl, photoAssetId: guide.photoAssetId, isDayOf: false, photoUrl: null, inHostLanguage: chosen.inHostLanguage, addressJa: chosen.addressJa };
  const booking = {
    publicBookingId: "bk_synthetic", status: "CONFIRMED", experienceTitle: "Synthetic walk", experienceSlug: "sample-walk", localDate: "2026-11-14", localStartTime: "10:00",
    timeZone: "Asia/Tokyo", startUtc: "2026-11-14T01:00:00.000Z", endUtc: "2026-11-14T02:30:00.000Z", adultCount: 1, childCount: 0, totalAmount: 7500, currency: "JPY",
    cancellationPolicy: "FREE_UNTIL_48H", freeCancellationUntilUtc: "2026-11-12T01:00:00.000Z", hostDisplayName: "Sample Host", guestName: "Sample Guest", guestLanguage: language,
    bookedAtUtc: "2026-10-31T01:00:00.000Z", cancelledAtUtc: null, refunds: [], meetingGuide,
  };
  const page = renderToStaticMarkup(createElement(GuestBookingDetails, { booking: booking as never, now: new Date("2026-11-10T00:00:00.000Z") }));
  const email: BookingMeetingGuideEmail = {
    publicBookingId: "0f8fad5b-d9cb-469f-a165-708677289501", guestEmail: "guest@example.com", guestName: "Sample Guest", guestLanguage: language, experienceTitle: "Synthetic walk",
    localDate: "2026-11-14", localStartTime: "10:00", timeZone: "Asia/Tokyo", ...chosen.text, mapUrl: guide.mapUrl, photoAssetId: guide.photoAssetId,
    inHostLanguage: chosen.inHostLanguage, addressJa: chosen.addressJa,
  };
  const mail = bookingMeetingGuideEmail(email, { siteUrl: "https://experience.example", bookingPageGrant: "grant-token", photo: new Uint8Array([1, 2, 3]) }).text;
  return { page, mail, chosen };
}

describe("書いた集合案内の、読む側での選ばれ方（#887）", () => {
  it("日本語と英語の両方を書く：英語の旅行者は英語の組（日本語の住所を並べる・注記なし）、日本語の旅行者は日本語の組", () => {
    const guide = saved(guideForSave({ ...japanese, en: english }));
    const en = read(guide, "EN");
    for (const text of [en.page, en.mail]) {
      expect(text).toContain("Blue flag at the station");
      expect(text).toContain("1-2-3 Kamakura (east exit)");
      expect(text).toContain("鎌倉市1-2-3");
      expect(text).not.toContain(NOTE);
      expect(text).not.toContain("青い旗の前");
    }
    const ja = read(guide, "JA");
    for (const text of [ja.page, ja.mail]) {
      expect(text).toContain("青い旗の前");
      expect(text).not.toContain("Blue flag at the station");
      expect(text).not.toContain(NOTE);
    }
  });

  it("日本語だけを書く：英語の旅行者にも日本語のまま出て、そう伝える。日本語の旅行者には伝えない", () => {
    const guide = saved(guideForSave({ ...japanese, en: blankGuideText() }));
    expect(guide.en).toBeUndefined();
    const en = read(guide, "EN");
    for (const text of [en.page, en.mail]) {
      expect(text).toContain("青い旗の前");
      expect(text).toContain(NOTE);
    }
    expect(read(guide, "JA").page).not.toContain(NOTE);
  });

  it("英語で書いた案内（英語の組は無い）：英語の旅行者にそのまま出て、注記は付かない", () => {
    const written = { ...japanese, collectionOverview: "Blue flag", address: "1-2-3 Kamakura", accessInstructions: "Walk east.", itemsToBring: ["Water bottle"], weatherPlan: "Indoors if it rains." };
    const en = read(saved(guideForSave(written)), "EN");
    for (const text of [en.page, en.mail]) {
      expect(text).toContain("Blue flag");
      expect(text).not.toContain(NOTE);
    }
  });

  it("英語の組を空にして保存する（`en: null`）：保存済みの英語の組は消え、英語の旅行者は日本語のまま（そう伝える）", () => {
    const stored = saved({ ...japanese, en: english });
    const guide = saved(guideForSave({ ...japanese, en: blankGuideText() }), stored);
    expect(guide.en).toBeUndefined();
    const en = read(guide, "EN");
    expect(en.page).toContain("青い旗の前");
    expect(en.page).toContain(NOTE);
    expect(en.mail).toContain(NOTE);
  });

  it("英語の組を知らない古い画面からの保存（`en` が無い）：保存済みの英語の組を消さない。日本語の直しは入る", () => {
    const stored = saved({ ...japanese, en: english });
    const fromOlderScreen = { ...japanese, collectionOverview: "改札の前" };
    expect("en" in fromOlderScreen).toBe(false);
    const guide = saved(fromOlderScreen, stored);
    expect(guide.en).toEqual(english);
    expect(read(guide, "EN").page).toContain("Blue flag at the station");
    expect(read(guide, "JA").page).toContain("改札の前");
  });

  it("英語の組の直し（日本語はそのまま）：英語の旅行者にだけ変わりが出る", () => {
    const stored = saved({ ...japanese, en: english });
    const guide = saved(guideForSave({ ...japanese, en: { ...english, collectionOverview: "Blue flag, east exit" } }), stored);
    expect(read(guide, "EN").page).toContain("Blue flag, east exit");
    expect(read(guide, "JA").page).toContain("青い旗の前");
    expect(read(guide, "JA").page).not.toContain("Blue flag");
  });

  it("ホストの画面：保存済みの案内（英語の組つき）を読み込んだだけでは、変更ありにならない", () => {
    const stored = saved({ ...japanese, en: english });
    const draft = { ...stored, itemsToBring: [...stored.itemsToBring], en: { ...stored.en!, itemsToBring: [...stored.en!.itemsToBring] } };
    expect(canonicalPublicationJson(comparableGuide(draft))).toBe(canonicalPublicationJson(comparableGuide(stored as GuideWithEnglish)));
  });
});
