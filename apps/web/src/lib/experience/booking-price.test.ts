import { describe, expect, it } from "vitest";
import type { SitePublicOffer } from "@/lib/experience/site-publications";
import { bookingMoney, priceBreakdown } from "./booking-price";

const offer = (patch: Partial<SitePublicOffer> = {}, child: { priceYen: number } | null = { priceYen: 12000 }): SitePublicOffer => ({
  id: "o", name: "N", shortDescription: null,
  pricing: { currency: "JPY", taxIncluded: true, adultPriceYen: 30000, child: child && { ...child, minAge: 0, maxAge: 17, adultRequired: true } },
  capacity: 8, maxPartySize: 8, minimumParticipants: 1, minimumChargeableParticipants: 1, durationMinutes: 120, startTime: "18:00", weekdays: [6],
  cancellationPolicy: { code: "FREE_UNTIL_24H", freeCancellationHoursBefore: 24 }, cancellationTerms: { cancellationWindowMinutesBeforeStart: 1440, refundBasisPoints: 10000 },
  acceptanceMode: "INSTANT", bookingQuestions: [], bookingQuestionsFingerprint: "0".repeat(64), ...patch,
} as SitePublicOffer);

describe("合計の内訳（#884）", () => {
  it("大人×人数・子ども×人数を行にし、足すと合計になる", () => {
    const breakdown = priceBreakdown(offer(), 2, 1, "en");
    expect(breakdown.lines).toEqual([
      { key: "adults", label: "¥30,000 × 2 adults", amountYen: 60000 },
      { key: "children", label: "¥12,000 × 1 child", amountYen: 12000 },
    ]);
    expect(breakdown.totalYen).toBe(72000);
    expect(breakdown.lines.reduce((sum, line) => sum + line.amountYen, 0)).toBe(breakdown.totalYen);
    expect(breakdown.minimumNote).toBeNull();
  });

  it("日本語は半角の ¥ と「大人2人」", () => {
    expect(priceBreakdown(offer(), 2, 1, "ja").lines.map((line) => line.label)).toEqual(["¥30,000 × 大人2人", "¥12,000 × 子ども1人"]);
    expect(priceBreakdown(offer(), 1, 0, "en").lines[0]?.label).toBe("¥30,000 × 1 adult");
  });

  it("最低料金に満たないときは、差額を行にして、起きることで書く", () => {
    const small = priceBreakdown(offer({ minimumChargeableParticipants: 4 }), 2, 0, "ja");
    expect(small.totalYen).toBe(120000);
    expect(small.lines.at(-1)).toEqual({ key: "minimum", label: "4人分に満たない分", amountYen: 60000 });
    expect(small.minimumNote).toBe("この体験は、4人分の料金からです。");
    expect(small.lines.reduce((sum, line) => sum + line.amountYen, 0)).toBe(small.totalYen);
    const en = priceBreakdown(offer({ minimumChargeableParticipants: 4 }), 2, 0, "en");
    expect(en.lines.at(-1)?.label).toBe("Up to the 4-guest minimum");
    expect(en.minimumNote).toBe("This experience is charged from 4 guests.");
    // 人数が足りていれば、差額の行は出ない。
    expect(priceBreakdown(offer({ minimumChargeableParticipants: 4 }), 4, 0, "en").lines).toHaveLength(1);
  });

  it("無料の券は「¥0 × 2」ではなく、無料と書く", () => {
    const free = priceBreakdown(offer({ pricing: { currency: "JPY", taxIncluded: true, adultPriceYen: 0, child: null } as never }), 2, 0, "ja");
    expect(free.lines).toEqual([{ key: "adults", label: "大人2人", amountYen: 0 }]);
    expect(free.totalYen).toBe(0);
    expect(bookingMoney(0, "ja")).toBe("無料");
    expect(bookingMoney(0, "en")).toBe("Free");
    expect(bookingMoney(5000, "ja")).toBe("¥5,000");
    expect(bookingMoney(5000, "en")).toBe("¥5,000");
  });

  it("その体験が受けない人数のときは、合計を出さない", () => {
    expect(priceBreakdown(offer({ maxPartySize: 4 }), 5, 0, "en").totalYen).toBeNull();
    expect(priceBreakdown(offer({ minimumParticipants: 2 }), 1, 0, "en").totalYen).toBeNull();
    expect(priceBreakdown(offer({}, null), 2, 1, "en").totalYen).toBeNull();
  });
});
