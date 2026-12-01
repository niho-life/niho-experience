import { describe, expect, it } from "vitest";
import { bookingLeadHours, detailGlanceRows, splitKnowBeforeNotes } from "./detail-glance";

const yen = (amount: number) => `¥${amount.toLocaleString("en-US")}`;
const child = { minAge: 0, maxAge: 17, priceYen: 12000, adultRequired: true };
const offer = (over: Record<string, unknown> = {}) => ({
  name: "Dinner", acceptanceMode: "INSTANT" as const, minimumChargeableParticipants: 1,
  cancellationPolicy: { code: "FREE_UNTIL_24H" as const, freeCancellationHoursBefore: 24 as const },
  cancellationTerms: { cancellationWindowMinutesBeforeStart: 1440, refundBasisPoints: 10000 },
  pricing: { adultPriceYen: 30000, child, currency: "JPY" as const, taxIncluded: true as const },
  ...over,
}) as never;
const at = (hoursBeforeStart: number) => ({ startAt: "2026-12-05T09:00:00.000Z", bookingClosesAt: new Date(Date.parse("2026-12-05T09:00:00.000Z") - hoursBeforeStart * 3_600_000).toISOString() });

describe("詳細の上部の「ひと目で分かること」（#886）", () => {
  it("お子さま・取消と締切・参加に向かない条件を、登録されたとおりに出す（英語）", () => {
    const rows = detailGlanceRows({ offers: [offer()], nextDates: [at(48), at(48)], notSuitableFor: ["Guests with food allergies", "The room is up one flight of stairs"], locale: "en", yen });
    expect(rows.map((row) => row.key)).toEqual(["children", "cancellation", "not-for"]);
    expect(rows[0]).toMatchObject({ title: "Children 0–17 are welcome with an adult", detail: "¥12,000 each, tax included." });
    expect(rows[1]).toMatchObject({ title: "Free cancellation until 24 hours before the start", detail: "Book at least 48 hours ahead." });
    expect(rows[2]).toMatchObject({ title: "Not suitable for", detail: "Guests with food allergies / The room is up one flight of stairs" });
  });

  it("同じ事実を日本語でも言う", () => {
    const rows = detailGlanceRows({ offers: [offer()], nextDates: [at(48)], notSuitableFor: ["食物アレルギーのある方"], locale: "ja", yen: (amount) => `¥${amount.toLocaleString("ja-JP")}` });
    expect(rows[0]).toMatchObject({ title: "お子さま（0〜17歳）も参加できます。大人の方と一緒に", detail: "お子さま1名 ¥12,000（税込）。" });
    expect(rows[1]).toMatchObject({ title: "開始24時間前までキャンセル無料", detail: "開始の48時間前まで予約できます。" });
    expect(rows[2]).toMatchObject({ title: "参加に向かない条件", detail: "食物アレルギーのある方" });
  });

  it("子どもの料金が無ければ大人だけ。最低請求人数・承認制は、あるときだけ", () => {
    const adults = detailGlanceRows({ offers: [offer({ pricing: { adultPriceYen: 30000, child: null, currency: "JPY", taxIncluded: true }, minimumChargeableParticipants: 2, acceptanceMode: "APPROVAL" })], nextDates: [], notSuitableFor: [], locale: "en", yen });
    expect(adults.map((row) => row.key)).toEqual(["children", "minimum", "approval", "cancellation"]);
    expect(adults[0]!.title).toBe("Adults only");
    expect(adults[1]!.title).toBe("Minimum charge: 2 guests");
    expect(adults[2]).toMatchObject({ title: "Confirmed after the host approves", detail: "If they don't approve, you aren't charged." });
    expect(adults[3]!.detail).toBeNull();
    const instant = detailGlanceRows({ offers: [offer()], nextDates: [], notSuitableFor: [], locale: "en", yen });
    expect(instant.map((row) => row.key)).toEqual(["children", "cancellation"]);
  });

  it("プランの条件が食い違うときは、ひとつに言い切らない。条件が無い（予約を受けていない）ページは、参加に向かない条件だけ", () => {
    const mixed = detailGlanceRows({ offers: [offer(), offer({ name: "Lunch", cancellationPolicy: { code: "NONE", freeCancellationHoursBefore: null }, pricing: { adultPriceYen: 10000, child: null, currency: "JPY", taxIncluded: true } })], nextDates: [], notSuitableFor: [], locale: "en", yen });
    expect(mixed.find((row) => row.key === "children")!.title).toBe("Children are welcome on some options");
    expect(mixed.find((row) => row.key === "cancellation")!.title).toBe("Cancellation terms differ by option");
    expect(detailGlanceRows({ offers: [], nextDates: [], notSuitableFor: ["Stairs"], locale: "en", yen }).map((row) => row.key)).toEqual(["not-for"]);
  });

  it("お子さまの料金が0円なら「無料」と言う（¥0 と書かない）", () => {
    const free = { minAge: 0, maxAge: 5, priceYen: 0, adultRequired: false };
    const rows = detailGlanceRows({ offers: [offer({ pricing: { adultPriceYen: 30000, child: free, currency: "JPY", taxIncluded: true } })], nextDates: [], notSuitableFor: [], locale: "ja", yen });
    expect(rows[0]).toMatchObject({ title: "お子さま（0〜5歳）も参加できます", detail: "お子さまは無料です。" });
  });

  it("貸切か相席かは、予約の方式が公開の応答に無いうちは言わない", () => {
    const rows = detailGlanceRows({ offers: [offer()], nextDates: [], notSuitableFor: [], locale: "en", yen });
    expect(JSON.stringify(rows)).not.toMatch(/Private|貸切|Shared with other/);
  });
});

describe("予約の締切の時間（#886）", () => {
  it("次の開催日のどれも同じ時間で、締切があるときだけ", () => {
    expect(bookingLeadHours([at(48), at(48)])).toBe(48);
    expect(bookingLeadHours([at(48), at(24)])).toBeNull();
    expect(bookingLeadHours([at(0)])).toBeNull();
    expect(bookingLeadHours([{ startAt: "2026-12-05T09:00:00.000Z", bookingClosesAt: null }])).toBeNull();
    expect(bookingLeadHours([])).toBeNull();
  });
});

describe("参加前の注意の畳み方（#886）", () => {
  const notes = ["Wear comfortable shoes", "Bring a bag", "Please arrive on time: we cannot wait for late guests", "No parking", "Bring water", "Refunds are not given for no-shows", "Umbrellas are lent"];

  it("遅刻・返金に関わる行は、畳まず先に出す。件数が4を超えても全部見せる", () => {
    const { shown, folded } = splitKnowBeforeNotes(notes);
    expect(shown.slice(0, 2)).toEqual(["Please arrive on time: we cannot wait for late guests", "Refunds are not given for no-shows"]);
    expect(shown).toHaveLength(4);
    expect(folded).toEqual(["No parking", "Bring water", "Umbrellas are lent"]);
    expect(folded.some((note) => /late|refund/i.test(note))).toBe(false);
    const many = splitKnowBeforeNotes(Array.from({ length: 6 }, (_, index) => `Do not be late ${index}`));
    expect(many.shown).toHaveLength(6);
    expect(many.folded).toEqual([]);
  });

  it("4件以下なら畳まず、内容は変えない", () => {
    expect(splitKnowBeforeNotes(["A", "B"])).toEqual({ shown: ["A", "B"], folded: [] });
    expect([...splitKnowBeforeNotes(notes).shown, ...splitKnowBeforeNotes(notes).folded].sort()).toEqual([...notes].sort());
  });
});
