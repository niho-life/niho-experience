import { describe, expect, it } from "vitest";
import type { Occurrence } from "@niho-experience/api-client";
import { listDateSearches } from "./date-search";

const occurrence = (date: string, bookable: boolean, seatsLeft: number, offerId = "offer"): Occurrence => ({
  offerId, date, bookable, seatsLeft, reason: bookable ? null : "FULL", startAt: `${date}T09:00:00Z`, endAt: `${date}T11:00:00Z`, bookingClosesAt: null,
} as Occurrence);
const offers = [{ id: "offer", minimumParticipants: 1, maxPartySize: 6 }];

describe("一覧で日付を絞り込んだときに数えるもの（#965）", () => {
  const cards = [
    { slug: "tea-walk", offers },
    { slug: "dinner", offers },
    { slug: "full-day", offers },
    { slug: "big-group", offers: [{ id: "offer", minimumParticipants: 6, maxPartySize: 10 }] },
    { slug: "niho-legacy", offers },
  ];
  const bySlug = new Map<string, Occurrence[]>([
    ["tea-walk", [occurrence("2026-12-12", true, 4)]],
    ["dinner", [occurrence("2026-12-11", true, 4)]],
    ["full-day", [occurrence("2026-12-12", false, 0)]],
    ["big-group", [occurrence("2026-12-12", true, 10)]],
    ["niho-legacy", [occurrence("2026-12-12", true, 4)]],
  ]);
  const sold = new Set(["tea-walk", "dinner", "full-day", "big-group"]);

  it("絞り込みにかけた体験それぞれに、その日の空き：あり・あるが取れない・開催なし（一覧に出なかった体験も）", () => {
    expect(listDateSearches({ cards, bySlug, sold, date: "2026-12-12", guests: null })).toEqual([
      { slug: "tea-walk", detail: "2026-12-12:open" },
      { slug: "dinner", detail: "2026-12-12:none" },
      { slug: "full-day", detail: "2026-12-12:full" },
      { slug: "big-group", detail: "2026-12-12:open" },
    ]);
  });

  it("人数を選んでいれば、人数に合わない体験は数えない。席が足りない日は「取れない」", () => {
    expect(listDateSearches({ cards, bySlug, sold, date: "2026-12-12", guests: 5 })).toEqual([
      { slug: "tea-walk", detail: "2026-12-12:full" },
      { slug: "dinner", detail: "2026-12-12:none" },
      { slug: "full-day", detail: "2026-12-12:full" },
    ]);
  });

  it("開催をまだ読んでいない体験（カテゴリーを替えた直後で、前の読み込みに無い体験）は数えない：読み込みのあとで数える", () => {
    const before = new Map([...bySlug].filter(([slug]) => slug !== "dinner"));
    expect(listDateSearches({ cards, bySlug: before, sold, date: "2026-12-12", guests: null }).map((search) => search.slug)).toEqual(["tea-walk", "full-day", "big-group"]);
    expect(listDateSearches({ cards, bySlug, sold, date: "2026-12-12", guests: null }).find((search) => search.slug === "dinner")).toEqual({ slug: "dinner", detail: "2026-12-12:none" });
  });

  it("この画面で予約を受けない体験（受け口が知らない体験）は送らない", () => {
    expect(listDateSearches({ cards, bySlug, sold: new Set(), date: "2026-12-12", guests: null })).toEqual([]);
  });
});
