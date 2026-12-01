import { describe, expect, it, vi } from "vitest";
import type { SitePublicOffer } from "@/lib/experience/site-publications";
import { cancellationRow, knowBeforeRows } from "./booking-conditions";

vi.mock("server-only", () => ({}));

const offer = (patch: Partial<SitePublicOffer> = {}): SitePublicOffer => ({
  id: "o", name: "N", shortDescription: null,
  pricing: { currency: "JPY", taxIncluded: true, adultPriceYen: 5000, child: null },
  capacity: 8, maxPartySize: 8, minimumParticipants: 1, minimumChargeableParticipants: 1, durationMinutes: 120, startTime: "18:00", weekdays: [6],
  cancellationPolicy: { code: "FREE_UNTIL_24H", freeCancellationHoursBefore: 24 }, cancellationTerms: { cancellationWindowMinutesBeforeStart: 1440, refundBasisPoints: 10000 },
  acceptanceMode: "INSTANT", bookingQuestions: [], bookingQuestionsFingerprint: "0".repeat(64), ...patch,
} as SitePublicOffer);

// 体験: 2026-12-05 18:00 JST (= 09:00 UTC)。24時間前 = 12/4 18:00 JST。
const START = "2026-12-05T09:00:00.000Z";
const BEFORE = Date.parse("2026-12-01T00:00:00.000Z");

describe("無料で取り消せる期限（選んだ回の日時で）（#884）", () => {
  it("期限の前は、日本時間の期限と、そのあとは返金されないこと", () => {
    const en = cancellationRow(offer(), START, BEFORE, "en");
    expect(en).toMatchObject({ icon: "calendar", headline: "Free cancellation until Fri 4 Dec, 6 PM", detail: "Japan time. After that, no refund.", emphasis: true });
    const ja = cancellationRow(offer(), START, BEFORE, "ja");
    expect(ja.headline).toBe("12月4日(金) 18:00 まで、無料で取り消せます");
    expect(ja.detail).toBe("日本時間です。そのあとの取消は、返金されません。");
  });

  it("48時間前までの条件は、2日前の同じ時刻", () => {
    const row = cancellationRow(offer({ cancellationPolicy: { code: "FREE_UNTIL_48H", freeCancellationHoursBefore: 48 } as never }), START, BEFORE, "en");
    expect(row.headline).toBe("Free cancellation until Thu 3 Dec, 6 PM");
  });

  it("期限を過ぎているときは、この日時は返金されない、と言う", () => {
    const after = Date.parse("2026-12-04T09:00:01.000Z");
    expect(cancellationRow(offer(), START, after, "ja")).toMatchObject({ headline: "この日時は、予約後の取消で返金されません", emphasis: true });
    expect(cancellationRow(offer(), START, after, "en").headline).toBe("This date can’t be refunded once you’ve booked");
    expect(cancellationRow(offer(), START, after, "ja").detail).toBeUndefined();
  });

  it("一部だけ返金される条件は、その割合と期限を言う", () => {
    const half = offer({ cancellationPolicy: { code: "CUSTOM", freeCancellationHoursBefore: null } as never, cancellationTerms: { cancellationWindowMinutesBeforeStart: 1440, refundBasisPoints: 5000 } });
    expect(cancellationRow(half, START, BEFORE, "ja").headline).toBe("12月4日(金) 18:00 まで、取り消すと50%が返金されます");
    expect(cancellationRow(half, START, BEFORE, "en").headline).toBe("Cancel by Fri 4 Dec, 6 PM for a 50% refund");
    // 100% の条件は、無料で取り消せる、と同じ。
    const full = offer({ cancellationPolicy: { code: "CUSTOM", freeCancellationHoursBefore: null } as never, cancellationTerms: { cancellationWindowMinutesBeforeStart: 120, refundBasisPoints: 10000 } });
    expect(cancellationRow(full, START, BEFORE, "en").headline).toBe("Free cancellation until Sat 5 Dec, 4 PM");
  });

  it("返金されない条件は、いつでも返金されないと言う（登録されたとおり）", () => {
    expect(cancellationRow(offer({ cancellationPolicy: { code: "NONE", freeCancellationHoursBefore: null } as never }), START, BEFORE, "ja").headline).toBe("取り消しても、返金されません");
    const zero = offer({ cancellationPolicy: { code: "CUSTOM", freeCancellationHoursBefore: null } as never, cancellationTerms: { cancellationWindowMinutesBeforeStart: 1440, refundBasisPoints: 0 } });
    expect(cancellationRow(zero, START, BEFORE, "en").headline).toBe("No refund if you cancel");
  });

  it("日にちを選ぶ前は、体験の条件を、そのままの言い方で言う", () => {
    expect(cancellationRow(offer(), null, BEFORE, "en")).toMatchObject({ headline: "Free cancellation until 24 hours before the start", emphasis: false });
    expect(cancellationRow(offer(), "not a date", BEFORE, "ja").headline).toBe("開始24時間前までキャンセル無料");
  });
});

describe("知っておいてください（#884）", () => {
  const input = { offer: offer(), startAt: START, now: BEFORE, locale: "ja" as const };

  it("返金 → 参加できない条件 → 参加前の注意 の順で、ホストの文はそのまま使う", () => {
    const { rows, extra } = knowBeforeRows({ ...input, notSuitableFor: ["食物アレルギーには対応できません"], knowBeforeYouGo: ["2階・階段のみです", "エレベーターはありません"] });
    expect(rows.map((row) => row.icon)).toEqual(["calendar", "alert", "info", "info"]);
    expect(rows.slice(1).map((row) => row.headline)).toEqual(["食物アレルギーには対応できません", "2階・階段のみです", "エレベーターはありません"]);
    expect(rows.slice(1).every((row) => !row.emphasis && row.detail === undefined)).toBe(true);
    expect(extra).toEqual([]);
  });

  it("参加できない条件は、いくつあっても切らずに全部出す（来られない人が見落とさない）", () => {
    const many = Array.from({ length: 9 }, (_, index) => `条件${index + 1}`);
    const { rows, extra } = knowBeforeRows({ ...input, notSuitableFor: many, knowBeforeYouGo: [] });
    expect(rows.filter((row) => row.icon === "alert").map((row) => row.headline)).toEqual(many);
    expect(extra).toEqual([]);
  });

  it("参加前の注意が多いときは、はじめの3つを出し、残りは同じ画面で開ける形で返す（別のページへ送らない）", () => {
    const { rows, extra } = knowBeforeRows({ ...input, notSuitableFor: ["a", "b"], knowBeforeYouGo: ["c", "d", "e", "f", "g"] });
    expect(rows).toHaveLength(1 + 2 + 3);
    expect(extra.map((row) => row.headline)).toEqual(["f", "g"]);
    expect(extra.every((row) => row.icon === "info")).toBe(true);
  });

  it("空の文は行にしない。何も書かれていなくても、返金の行は出る", () => {
    const { rows } = knowBeforeRows({ ...input, notSuitableFor: ["  "], knowBeforeYouGo: [] });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.icon).toBe("calendar");
    expect(knowBeforeRows(input).rows).toHaveLength(1);
  });
});
