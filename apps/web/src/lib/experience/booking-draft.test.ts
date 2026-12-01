import { describe, expect, it } from "vitest";
import {
  attemptFor, BOOKING_HOLD_KEPT_MS, bookingKeptUntil, BOOKING_HOLD_SHOWN_MS, bookingDraftKey, bookingHeldUntil, bookingStillHeld, clearAllBookingDrafts, clearBookingDraft,
  heldUntilLabel, readBookingDraft, writeBookingDraft, type BookingDraft, type DraftStorage,
} from "./booking-draft";

class MemoryStorage implements DraftStorage {
  readonly items = new Map<string, string>();
  get length() { return this.items.size; }
  key(index: number) { return [...this.items.keys()][index] ?? null; }
  getItem(key: string) { return this.items.get(key) ?? null; }
  setItem(key: string, value: string) { this.items.set(key, value); }
  removeItem(key: string) { this.items.delete(key); }
}

const NOW = Date.UTC(2026, 11, 4, 9, 0, 0);
const KEY = "00000000-0000-4000-8000-000000000884";
const draft: BookingDraft = {
  v: 1, slug: "sample-tea", stage: "pay", key: KEY, savedAt: NOW, locale: "en",
  request: { offerId: "sample-am", occurrenceDate: "2026-12-12", adultCount: 2, childCount: 0, expectedTotalYen: 8000, guestName: "Sample Guest", guestEmail: "guest@example.com" },
  form: { name: "Sample Guest", email: "guest@example.com", note: "", answers: { diet: ["veg"], story: "Hello" } },
  summary: { date: "2026-12-12", startAt: "2026-12-12T01:30:00.000Z", offerId: "sample-am", adults: 2, children: 0, totalYen: 8000 },
};

describe("同じタブの記録（#884）", () => {
  it("書いた内容が、同じタブで、そのまま読める", () => {
    const storage = new MemoryStorage();
    expect(writeBookingDraft(storage, draft)).toBe(true);
    expect(readBookingDraft(storage, "sample-tea", NOW + 60_000)).toEqual(draft);
  });

  it("体験ごとに別の記録で、ほかの体験のものは読めない", () => {
    const storage = new MemoryStorage();
    writeBookingDraft(storage, draft);
    expect(readBookingDraft(storage, "another-tea", NOW)).toBeNull();
    expect(storage.items.has(bookingDraftKey("sample-tea"))).toBe(true);
  });

  it("サーバーの確保（35分）を過ぎた記録は、読むときに消える", () => {
    const storage = new MemoryStorage();
    writeBookingDraft(storage, draft);
    expect(readBookingDraft(storage, "sample-tea", NOW + BOOKING_HOLD_KEPT_MS)).not.toBeNull();
    expect(readBookingDraft(storage, "sample-tea", NOW + BOOKING_HOLD_KEPT_MS + 1)).toBeNull();
    expect(storage.items.size).toBe(0);
  });

  it("壊れた記録・形の違う記録・知らない版は、読まずに消す", () => {
    const storage = new MemoryStorage();
    const bad = [
      "not json", "null", "[]", JSON.stringify({ ...draft, v: 2 }), JSON.stringify({ ...draft, stage: "paid" }), JSON.stringify({ ...draft, key: "short" }),
      JSON.stringify({ ...draft, key: "x".repeat(121) }), JSON.stringify({ ...draft, slug: "another-tea" }), JSON.stringify({ ...draft, savedAt: "soon" }),
      JSON.stringify({ ...draft, form: { ...draft.form, answers: { diet: 5 } } }), JSON.stringify({ ...draft, summary: { ...draft.summary, adults: -1 } }),
      JSON.stringify({ ...draft, request: "text" }), JSON.stringify({ ...draft, savedAt: NOW + 3_600_000 }), JSON.stringify({ ...draft, locale: "fr" }), JSON.stringify({ ...draft, locale: undefined }), JSON.stringify({ ...draft, heldAt: "soon" }),
    ];
    for (const raw of bad) {
      storage.setItem(bookingDraftKey("sample-tea"), raw);
      expect(readBookingDraft(storage, "sample-tea", NOW), raw.slice(0, 40)).toBeNull();
      expect(storage.items.size, raw.slice(0, 40)).toBe(0);
    }
  });

  it("読めない・書けないブラウザーでも、例外を出さず、予約は続けられる", () => {
    const refusing: DraftStorage = {
      length: 0, key: () => null,
      getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("quota"); }, removeItem: () => { throw new Error("blocked"); },
    };
    expect(writeBookingDraft(refusing, draft)).toBe(false);
    expect(readBookingDraft(refusing, "sample-tea", NOW)).toBeNull();
    expect(() => clearBookingDraft(refusing, "sample-tea")).not.toThrow();
    expect(() => clearAllBookingDrafts(refusing)).not.toThrow();
    expect(writeBookingDraft(null, draft)).toBe(false);
    expect(readBookingDraft(null, "sample-tea", NOW)).toBeNull();
  });

  it("支払いが済んだとき（戻りのページ）は、どの体験の記録も消すが、ほかのキーは残す", () => {
    const storage = new MemoryStorage();
    writeBookingDraft(storage, draft);
    writeBookingDraft(storage, { ...draft, slug: "another-tea" });
    storage.setItem("something-else", "kept");
    clearAllBookingDrafts(storage);
    expect([...storage.items.keys()]).toEqual(["something-else"]);
  });

  it("別の日時にするときは、その体験の記録だけが消える", () => {
    const storage = new MemoryStorage();
    writeBookingDraft(storage, draft);
    writeBookingDraft(storage, { ...draft, slug: "another-tea" });
    clearBookingDraft(storage, "sample-tea");
    expect(readBookingDraft(storage, "sample-tea", NOW)).toBeNull();
    expect(readBookingDraft(storage, "another-tea", NOW)).not.toBeNull();
  });

  it("Stripe の URL・カードの情報など、予約の入力でないものを記録の形に持たない", () => {
    expect(Object.keys(draft).sort()).toEqual(["form", "key", "locale", "request", "savedAt", "slug", "stage", "summary", "v"]);
    expect(JSON.stringify(draft)).not.toMatch(/checkout\.stripe|checkoutUrl|card/i);
  });
});

describe("席の時間は、席が取れた答えの時刻から数える（#884）", () => {
  it("送った時刻ではなく、席を取った答えの時刻（heldAt）から30分。答えが来るまでは、送った時刻", () => {
    const held = { ...draft, heldAt: NOW + 90_000 };
    expect(bookingHeldUntil(held)).toBe(NOW + 90_000 + 30 * 60_000);
    expect(bookingHeldUntil({ savedAt: NOW })).toBe(NOW + 30 * 60_000);
    // 断られた送信（席を取っていない）の時刻から数えて、短く言わない。
    expect(bookingHeldUntil({ savedAt: NOW, heldAt: NOW + 5 * 60_000 })).toBeGreaterThan(bookingHeldUntil({ savedAt: NOW }));
  });

  it("記録は、送った時刻と席が取れた時刻の遅いほうから35分。heldAt を記録に持てる", () => {
    const storage = new MemoryStorage();
    const held = { ...draft, heldAt: NOW + 10 * 60_000 };
    expect(bookingKeptUntil(held)).toBe(NOW + 45 * 60_000);
    writeBookingDraft(storage, held);
    expect(readBookingDraft(storage, "sample-tea", NOW + 44 * 60_000)?.heldAt).toBe(NOW + 10 * 60_000);
    expect(readBookingDraft(storage, "sample-tea", NOW + 45 * 60_000 + 1)).toBeNull();
  });

  it("言語を持つ（別の言語のページでは、その記録で再開しない）", () => {
    const storage = new MemoryStorage();
    writeBookingDraft(storage, { ...draft, locale: "ja" });
    expect(readBookingDraft(storage, "sample-tea", NOW)?.locale).toBe("ja");
  });
});

describe("席を確保している時間（#884）", () => {
  it("言うのは30分。サーバーは35分なので、言った時刻まではかならず確保されている", () => {
    expect(BOOKING_HOLD_SHOWN_MS).toBe(30 * 60_000);
    expect(BOOKING_HOLD_SHOWN_MS).toBeLessThan(BOOKING_HOLD_KEPT_MS);
    expect(bookingHeldUntil(draft)).toBe(NOW + 30 * 60_000);
    expect(bookingStillHeld(draft, NOW + 30 * 60_000 - 1)).toBe(true);
    expect(bookingStillHeld(draft, NOW + 30 * 60_000)).toBe(false);
  });

  it("時刻は、旅行者の時刻で「○:○○」と書く（日付も時差の名前も付けない）", () => {
    expect(heldUntilLabel(draft, "ja", "Asia/Tokyo")).toBe("18:30");
    expect(heldUntilLabel(draft, "en", "Asia/Tokyo")).toBe("18:30");
    expect(heldUntilLabel(draft, "en", "Europe/London")).toBe("9:30");
  });
});

describe("同じ内容には同じ key、変えたら新しい key（二重の仮押さえを作らない）", () => {
  let made = 0;
  const make = () => `key-${(made += 1)}`;

  it("内容が同じなら、何度送っても同じ key（再送・支払いから戻って再開）", () => {
    const first = attemptFor(null, "A", make);
    expect(attemptFor(first, "A", make)).toBe(first);
    expect(attemptFor(attemptFor(first, "A", make), "A", make).key).toBe(first.key);
  });

  it("内容を変えたら、新しい key（サーバーは別の内容に同じ key を使うと断る）", () => {
    const first = attemptFor(null, "A", make);
    const changed = attemptFor(first, "B", make);
    expect(changed.key).not.toBe(first.key);
    expect(changed.signature).toBe("B");
  });
});
