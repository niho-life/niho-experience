import { describe, expect, it } from "vitest";
import { bookingLeadHours, leadLabel } from "./booking-lead";

const at = (hoursBeforeStart: number, start = "2026-12-05T09:00:00.000Z") => ({ startAt: start, bookingClosesAt: new Date(Date.parse(start) - hoursBeforeStart * 3_600_000).toISOString() });

describe("予約の締切の時間（#886）", () => {
  it("公開されている開催の全部が同じ時間のときだけ言う", () => {
    expect(bookingLeadHours([at(48), at(48, "2026-12-06T09:00:00.000Z")])).toBe(48);
  });

  it("昼と夜で締切が違う・締切が無い回がある・時刻が分からない回があるときは言わない", () => {
    expect(bookingLeadHours([at(48), at(24, "2026-12-05T13:00:00.000Z")])).toBeNull();
    expect(bookingLeadHours([at(48), at(0)])).toBeNull();
    expect(bookingLeadHours([at(48), { startAt: "2026-12-05T09:00:00.000Z", bookingClosesAt: null }])).toBeNull();
    expect(bookingLeadHours([{ startAt: "2026-12-05T09:00:00.000Z", bookingClosesAt: null }])).toBeNull();
    expect(bookingLeadHours([])).toBeNull();
  });
});

describe("締切の言い方（#886）", () => {
  it("60分に満たなければ分で言う。1のときは単数", () => {
    expect(leadLabel(48, "en")).toBe("48 hours");
    expect(leadLabel(1, "en")).toBe("1 hour");
    expect(leadLabel(0.5, "en")).toBe("30 minutes");
    expect(leadLabel(1 / 60, "en")).toBe("1 minute");
    expect(leadLabel(48, "ja")).toBe("48時間");
    expect(leadLabel(0.5, "ja")).toBe("30分");
    expect(leadLabel(1.5, "ja")).toBe("90分");
  });
});
