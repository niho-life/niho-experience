import { describe, expect, it } from "vitest";
import { fitSiteParty, guestCountLabel } from "./booking-party";

const offer = (patch: { min?: number; max?: number; child?: { adultRequired: boolean } | null } = {}) => ({
  minimumParticipants: patch.min ?? 1, maxPartySize: patch.max ?? 8,
  pricing: { currency: "JPY" as const, taxIncluded: true as const, adultPriceYen: 5000, child: patch.child === undefined ? { priceYen: 3000, minAge: 0, maxAge: 17, adultRequired: true } : patch.child && { priceYen: 3000, minAge: 0, maxAge: 17, ...patch.child } },
});

describe("人数の書き方（#884）", () => {
  it("1人と複数人で言い分け、「1 adults」と言わない", () => {
    expect(guestCountLabel(1, 0, "en")).toBe("1 adult");
    expect(guestCountLabel(2, 1, "en")).toBe("2 adults, 1 child");
    expect(guestCountLabel(1, 3, "en")).toBe("1 adult, 3 children");
    expect(guestCountLabel(2, 1, "ja")).toBe("大人2人、子ども1人");
    expect(guestCountLabel(3, 0, "ja")).toBe("大人3人");
  });
});

describe("日を変えても入る限り人数を保つ（#884）", () => {
  it("入るなら、そのまま", () => {
    expect(fitSiteParty(offer(), 8, 2, 1)).toEqual({ adults: 2, children: 1 });
    expect(fitSiteParty(offer({ min: 2 }), 5, 2, 0)).toEqual({ adults: 2, children: 0 });
  });

  it("残りの席より多いときは、子どもから減らし、次に大人を残りの席まで", () => {
    expect(fitSiteParty(offer(), 3, 2, 2)).toEqual({ adults: 2, children: 1 });
    expect(fitSiteParty(offer(), 2, 3, 0)).toEqual({ adults: 2, children: 0 });
    expect(fitSiteParty(offer(), 1, 3, 2)).toEqual({ adults: 1, children: 0 });
    expect(fitSiteParty(offer({ max: 4 }), 8, 3, 3)).toEqual({ adults: 3, children: 1 });
  });

  it("最低人数に足りないときは、大人を足す。子どもだけにならない", () => {
    expect(fitSiteParty(offer({ min: 3 }), 8, 1, 0)).toEqual({ adults: 3, children: 0 });
    expect(fitSiteParty(offer({ min: 3 }), 8, 1, 1)).toEqual({ adults: 2, children: 1 });
    expect(fitSiteParty(offer(), 8, 0, 2)).toEqual({ adults: 1, children: 2 });
  });

  it("子どもの料金がない体験は、子どもを大人に数えず、0 にする", () => {
    expect(fitSiteParty(offer({ child: null }), 8, 2, 2)).toEqual({ adults: 2, children: 0 });
  });

  it("どんな入力でも、席の数と最大人数を超えず、最低でも大人1人", () => {
    for (const seats of [1, 2, 3, 8]) for (const adults of [0, 1, 2, 5]) for (const children of [0, 1, 4]) {
      const fitted = fitSiteParty(offer({ min: 2, max: 6 }), seats, adults, children);
      expect(fitted.adults + fitted.children, `${seats}/${adults}/${children}`).toBeLessThanOrEqual(Math.min(seats, 6));
      expect(fitted.adults).toBeGreaterThanOrEqual(1);
    }
  });
});
