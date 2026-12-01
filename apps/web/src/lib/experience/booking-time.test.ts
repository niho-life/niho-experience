import { describe, expect, it } from "vitest";
import { bookingWhenLabel, japanClockLabel, japanDayKey, japanMomentLabel, japanTimeRange } from "./booking-time";

// 2026-12-05 18:00–20:00 JST = 09:00–11:00 UTC.
const START = "2026-12-05T09:00:00.000Z";
const END = "2026-12-05T11:00:00.000Z";

describe("日時の書き方（#884）", () => {
  it("日本語は24時間で「18:00–20:00」、英語は「6–8 PM」", () => {
    expect(japanTimeRange(START, END, "ja")).toBe("18:00–20:00");
    expect(japanTimeRange(START, END, "en")).toBe("6–8 PM");
  });

  it("英語は、午前と午後をまたぐときだけ両方に付け、分があれば書く", () => {
    expect(japanTimeRange("2026-12-05T02:00:00.000Z", "2026-12-05T04:00:00.000Z", "en")).toBe("11 AM–1 PM");
    expect(japanTimeRange("2026-12-05T09:30:00.000Z", "2026-12-05T11:30:00.000Z", "en")).toBe("6:30–8:30 PM");
    expect(japanTimeRange("2026-12-05T00:00:00.000Z", "2026-12-05T02:30:00.000Z", "ja")).toBe("09:00–11:30");
  });

  it("終わりが分からない・開始より前のときは、開始だけ言う。読めない値は空", () => {
    expect(japanTimeRange(START, null, "ja")).toBe("18:00");
    expect(japanTimeRange(START, undefined, "en")).toBe("6 PM");
    expect(japanTimeRange(START, "2026-12-05T08:00:00.000Z", "en")).toBe("6 PM");
    expect(japanTimeRange("not a date", END, "en")).toBe("");
  });

  it("日にちと合わせて、日本語は時差の名前なし、英語は「Japan time」を付ける", () => {
    expect(bookingWhenLabel({ date: "2026-12-05", startAt: START, endAt: END }, "ja")).toBe("12月5日(土) 18:00–20:00");
    expect(bookingWhenLabel({ date: "2026-12-05", startAt: START, endAt: END }, "en")).toBe("Sat 5 Dec, 6–8 PM Japan time");
    expect(bookingWhenLabel({ date: "2026-12-05", startAt: START, endAt: END }, "en", { zone: false })).toBe("Sat 5 Dec, 6–8 PM");
  });

  it("ブラウザーの時区に左右されない（日本時間で数える）", () => {
    // 日本時間の日付をまたぐ瞬間: UTC 12/4 16:00 = 日本時間 12/5 01:00。
    expect(japanDayKey(Date.parse("2026-12-04T16:00:00.000Z"))).toBe("2026-12-05");
    expect(japanDayKey(Date.parse("2026-12-04T14:59:59.000Z"))).toBe("2026-12-04");
  });

  it("締め切りの時刻と、席を確保している時刻を、日本時間で書く", () => {
    expect(japanMomentLabel(Date.parse("2026-12-04T09:00:00.000Z"), "en")).toBe("Fri 4 Dec, 6 PM");
    expect(japanMomentLabel(Date.parse("2026-12-04T09:00:00.000Z"), "ja")).toBe("12月4日(金) 18:00");
    expect(japanClockLabel(Date.parse("2026-12-04T11:40:00.000Z"), "en")).toBe("8:40 PM (Japan time)");
    expect(japanClockLabel(Date.parse("2026-12-04T11:40:00.000Z"), "ja")).toBe("20:40（日本時間）");
  });
});
