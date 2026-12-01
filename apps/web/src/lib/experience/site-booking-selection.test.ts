import { describe, expect, it } from "vitest";
import { siteBookingSelectionFromSearch, siteDetailSelectionFromSearch } from "./site-booking-selection";

describe("siteBookingSelectionFromSearch", () => {
  it("accepts only valid public selection fields and ignores contact fields", () => {
    expect(siteBookingSelectionFromSearch({
      date: "2026-12-10", offer: "morning_1", adults: "2", children: "1", name: "Private Name", email: "private@example.test",
    })).toEqual({ date: "2026-12-10", offerId: "morning_1", adults: 2, children: 1 });
  });

  it.each([
    { date: "2026-02-30", offer: "offer", adults: "1", children: "0" },
    { date: "2026-12-10", offer: "bad/offer", adults: "1", children: "0" },
    { date: "2026-12-10", offer: "offer", adults: "-1", children: "0" },
    { date: "2026-12-10", offer: "offer", adults: "1", children: ["0", "1"] },
  ])("rejects malformed selector values %#", (search) => {
    expect(siteBookingSelectionFromSearch(search)).toBeNull();
  });
});

describe("一覧から詳細へ引き継ぐ日付・人数・枠（#884）", () => {
  it("date・guests・offer を、それぞれ確かめて読む", () => {
    expect(siteDetailSelectionFromSearch({ date: "2026-12-05", guests: "3", offer: "sample-am" })).toEqual({ date: "2026-12-05", guests: 3, offerId: "sample-am" });
    expect(siteDetailSelectionFromSearch({ date: "2026-12-05" })).toEqual({ date: "2026-12-05" });
    expect(siteDetailSelectionFromSearch({ guests: "2" })).toEqual({ guests: 2 });
  });

  it("形の違う部分は捨て、ほかの部分は残す。offer は日付があるときだけ", () => {
    expect(siteDetailSelectionFromSearch({ date: "2026-02-30", guests: "2", offer: "x" })).toEqual({ guests: 2 });
    expect(siteDetailSelectionFromSearch({ date: "2026-12-05", guests: "0" })).toEqual({ date: "2026-12-05" });
    expect(siteDetailSelectionFromSearch({ date: "2026-12-05", guests: "501" })).toEqual({ date: "2026-12-05" });
    expect(siteDetailSelectionFromSearch({ date: "2026-12-05", offer: "bad offer!" })).toEqual({ date: "2026-12-05" });
    expect(siteDetailSelectionFromSearch({ guests: "2", offer: "sample-am" })).toEqual({ guests: 2 });
  });

  it("ありえない日付（月13・日45・うるう日でない2/29）でも例外を出さず、その部分を捨てる（公開の詳細ページが落ちない）", () => {
    for (const date of ["2026-13-45", "2026-00-10", "2026-12-32", "2026-02-29", "9999-99-99", "0000-00-00"]) {
      expect(() => siteDetailSelectionFromSearch({ date, guests: "2" }), date).not.toThrow();
      expect(siteDetailSelectionFromSearch({ date, guests: "2" }), date).toEqual({ guests: 2 });
      expect(siteDetailSelectionFromSearch({ date }), date).toBeNull();
    }
    expect(siteDetailSelectionFromSearch({ date: "2028-02-29" })).toEqual({ date: "2028-02-29" });
  });

  it("何も読めなければ null。配列・ほかの検索条件は無視する", () => {
    expect(siteDetailSelectionFromSearch({})).toBeNull();
    expect(siteDetailSelectionFromSearch({ q: "dinner", theme: "FOOD" })).toBeNull();
    expect(siteDetailSelectionFromSearch({ date: ["2026-12-05"], guests: ["2"] })).toBeNull();
    expect(siteDetailSelectionFromSearch({ date: "javascript:alert(1)", guests: "1e3" })).toBeNull();
  });
});
