import { describe, expect, it } from "vitest";
import type { HostAnalyticsBookingRow, HostAnalyticsData, HostAnalyticsMetricRow } from "@niho-experience/experience-store";
import { analyticsPeriod, analyticsPeriodDays, analyticsView, cellCount, countingState, rateOf, rateText, shareLinkUrl } from "./analytics";

const PERIOD = analyticsPeriod(30, "2026-12-02");
const ORIGIN = "https://travel.example.test";

type Metric = Omit<HostAnalyticsMetricRow, "period" | "shareLink"> & Partial<Pick<HostAnalyticsMetricRow, "period" | "shareLink">>;
const metric = (row: Metric): HostAnalyticsMetricRow => ({ period: "current", shareLink: "", ...row });
/** 体験の「すべての流入」と、流入ごとの行を、同じ数で作る（合成データ）。 */
function funnel(productId: string, counts: readonly [number, number, number, number], options: { period?: "current" | "previous"; source?: HostAnalyticsMetricRow["source"]; shareLink?: string } = {}): HostAnalyticsMetricRow[] {
  const events = ["view", "dates_open", "date_pick", "checkout_start"] as const;
  return events.flatMap((event, index) => {
    const base = { productId, event, visitors: counts[index]!, period: options.period ?? "current" } as const;
    return [metric({ ...base, source: "all" }), ...(options.source ? [metric({ ...base, source: options.source, shareLink: options.shareLink ?? "" })] : [])];
  });
}
const booking = (row: Partial<HostAnalyticsBookingRow> & Pick<HostAnalyticsBookingRow, "productId" | "bookings">): HostAnalyticsBookingRow => ({ period: "current", utm: null, salesChannel: "SITE", counted: true, ...row });

function data(overrides: Partial<HostAnalyticsData> = {}): HostAnalyticsData {
  return {
    countingSince: "2026-06-01",
    products: [
      { id: "tea", title: "茶道の体験", status: "PUBLISHED", slug: "kamakura-tea" },
      { id: "zen", title: "坐禅の朝", status: "PUBLISHED", slug: "kamakura-zen" },
      { id: "draft", title: "下書きの体験", status: "DRAFT", slug: null },
      { id: "old", title: "やめた体験", status: "ARCHIVED", slug: null },
    ],
    metrics: [],
    bookings: [],
    shareLinks: [],
    details: [],
    locales: [],
    ...overrides,
  };
}

describe("期間（#946）", () => {
  it("昨日まで（日本時間）の 7・30・90日と、その前の同じ長さ。ほかの値は 30日", () => {
    expect(PERIOD).toEqual({ days: 30, from: "2026-11-02", to: "2026-12-01", previousFrom: "2026-10-03", previousTo: "2026-11-01" });
    expect(analyticsPeriod(7, "2026-03-01")).toMatchObject({ from: "2026-02-22", to: "2026-02-28", previousFrom: "2026-02-15", previousTo: "2026-02-21" });
    expect(analyticsPeriodDays("7")).toBe(7);
    expect(analyticsPeriodDays(["90", "7"])).toBe(90);
    for (const value of [undefined, "", "14", "365", "30.5", "abc"]) expect(analyticsPeriodDays(value)).toBe(30);
  });

  it("数え始める前・途中から・全部", () => {
    expect(countingState(null, PERIOD)).toEqual({ kind: "none", since: null });
    expect(countingState("2026-12-02", PERIOD)).toEqual({ kind: "none", since: "2026-12-02" });
    expect(countingState("2026-11-20", PERIOD)).toEqual({ kind: "partial", since: "2026-11-20" });
    expect(countingState("2026-11-02", PERIOD)).toEqual({ kind: "full", since: "2026-11-02" });
  });
});

describe("少ない数の決まり（#944）", () => {
  it("割合は元が 30 人未満なら出さない（データ不足）。100% を越えない。10% 未満は小数1桁", () => {
    expect(rateOf(3, 29)).toBeNull();
    expect(rateText(rateOf(3, 29))).toBe("データ不足");
    expect(rateText(rateOf(9, 1240))).toBe("0.7%");
    expect(rateText(rateOf(412, 1240))).toBe("33%");
    expect(rateText(rateOf(40, 30))).toBe("100%");
  });

  it("内訳の数は 1〜4 を「5未満」と書く。0 と 5 以上はそのまま", () => {
    expect([0, 1, 4, 5, 1240].map(cellCount)).toEqual(["0", "5未満", "5未満", "5", "1,240"]);
  });
});

describe("分析の表示（#946）", () => {
  const links = [
    { id: "igprofile7k", productId: "tea", placement: "Instagram のプロフィール", locale: "en" as const, createdAt: "2026-11-01T00:00:00.000Z" },
    { id: "flyerqr123", productId: "zen", placement: "店頭のチラシ", locale: "ja" as const, createdAt: "2026-11-05T00:00:00.000Z" },
  ];
  const full = data({
    shareLinks: links,
    metrics: [
      ...funnel("tea", [1000, 330, 99, 40], { source: "niho_list" }),
      ...funnel("tea", [100, 40, 10, 5], { period: "previous" }),
      ...funnel("zen", [240, 80, 20, 10], { source: "share_link", shareLink: "igprofile7k" }),
      // 少ない経路：それぞれ 5 人未満
      metric({ productId: "zen", source: "line", event: "view", visitors: 3 }),
      metric({ productId: "zen", source: "x", event: "view", visitors: 4 }),
      metric({ productId: "zen", source: "share_link", shareLink: "flyerqr123", event: "view", visitors: 2 }),
      metric({ productId: "zen", source: "all", event: "view", visitors: 9 }),
    ],
    bookings: [
      // 共有リンクの印は予約の utm に残る（予約の表のキーは utmSource など）
      booking({ productId: "zen", utm: { utmSource: "share", utmMedium: "share_link", utmContent: "igprofile7k" }, bookings: 3 }),
      booking({ productId: "tea", utm: { utmSource: "instagram", utmMedium: "social" }, bookings: 1 }),
      booking({ productId: "tea", bookings: 6 }),
      booking({ productId: "tea", period: "previous", bookings: 2 }),
    ],
  });

  it("まとめ：閲覧・日程の確認・予約・予約率と、前の期間との違い", () => {
    const view = analyticsView(full, { period: PERIOD, productId: null, origin: ORIGIN });
    expect(view.periodLabel).toBe("11月2日〜12月1日（30日）");
    expect(view.comparisonLabel).toBe("前の30日と比べています");
    expect(view.kpis.map(({ label, value, delta }) => [label, value, delta])).toEqual([
      ["閲覧", "1,249", "+1,149%"],
      ["日程の確認", "410", "+925%"],
      ["予約", "10", "前 2（+8）"],
      ["予約率", "0.8%", "前 2.0%"],
    ]);
  });

  it("ファネル：前の段からの割合と、いちばん下がる段（画面には印を付けず、インサイトの順に使う）。予約は確定した予約", () => {
    const view = analyticsView(full, { period: PERIOD, productId: "tea", origin: ORIGIN });
    expect(view.funnel.map((step) => [step.label, step.countText, step.rateText, step.worst])).toEqual([
      ["閲覧", "1,000", "", false],
      ["日程の確認", "330", "33%", false],
      ["日付の選択", "99", "30%", false],
      ["支払いへ", "40", "40%", false],
      ["予約", "7", "18%", true],
    ]);
    expect(view.funnel[0]!.width).toBe(100);
  });

  it("流入経路：流入ごと（共有リンクは置き場所の名前）。5人未満は「少ない経路」に。予約は印が残るものだけ", () => {
    const view = analyticsView(full, { period: PERIOD, productId: null, origin: ORIGIN });
    expect(view.sources.map((row) => [row.name, row.viewsText, row.datesText, row.bookingsText])).toEqual([
      ["NIHO Travel", "1,000", "330", "—"],
      ["共有リンク：Instagram のプロフィール", "240", "80", "5未満"],
      ["少ない経路", "9", "0", "5未満"],
    ]);
    expect(view.sources[2]!.detail).toBe("4つの経路（それぞれ5人未満）");
    // 伏せた経路の予約（5未満）があるので、経路の分からない予約（一覧・直接など）の件数は出さない：
    // まとめの予約 10 から引くと、伏せた数が戻ってしまうため
    expect(view.unattributedBookings).toBeNull();
  });

  it("経路の分からない予約の件数は、伏せた経路の予約が無いときだけ出す。予約を数える経路は 0 も「0」", () => {
    const clear = data({
      shareLinks: links,
      metrics: [
        ...funnel("tea", [500, 100, 30, 10], { source: "niho_list" }),
        ...funnel("tea", [60, 20, 5, 2], { source: "share_link", shareLink: "igprofile7k" }),
        ...funnel("tea", [40, 10, 2, 1], { source: "instagram" }),
      ],
      bookings: [
        booking({ productId: "tea", utm: { utmSource: "share", utmMedium: "share_link", utmContent: "igprofile7k" }, bookings: 6 }),
        booking({ productId: "tea", bookings: 4 }),
      ],
    });
    const view = analyticsView(clear, { period: PERIOD, productId: null, origin: ORIGIN });
    expect(view.sources.map((row) => [row.name, row.bookingsText])).toEqual([
      ["NIHO Travel", "—"],
      ["共有リンク：Instagram のプロフィール", "6"],
      ["Instagram", "0"],
    ]);
    expect(view.unattributedBookings).toBe(4);
    // 表に出ない（5人未満の経路の合計も5人未満）経路の予約があっても、件数は出さない
    const hidden = analyticsView(data({
      metrics: [...funnel("tea", [500, 100, 30, 10], { source: "niho_list" }), metric({ productId: "tea", source: "line", event: "view", visitors: 2 })],
      bookings: [booking({ productId: "tea", utm: { utmSource: "line", utmMedium: "social" }, bookings: 1 }), booking({ productId: "tea", bookings: 4 })],
    }), { period: PERIOD, productId: null, origin: ORIGIN });
    expect(hidden.sources.map((row) => row.name)).toEqual(["NIHO Travel"]);
    expect(hidden.unattributedBookings).toBeNull();
  });

  it("体験の名前が引けない共有リンクは「消した体験」（流入経路も一覧も同じ）", () => {
    const gone = data({
      shareLinks: [{ id: "oldlink123", productId: "gone", placement: "昔のチラシ", locale: "ja", createdAt: "2026-11-01T00:00:00.000Z" }],
      metrics: funnel("gone", [40, 10, 2, 1], { source: "share_link", shareLink: "oldlink123" }),
    });
    const view = analyticsView(gone, { period: PERIOD, productId: null, origin: ORIGIN });
    expect(view.sources.map((row) => [row.name, row.detail])).toEqual([["共有リンク：昔のチラシ", "消した体験"]]);
    expect(view.shareLinks.map((link) => [link.target, link.url])).toEqual([["消した体験", null]]);
  });

  it("共有リンク：URL（英語・日本語）、閲覧と予約は内訳の決まりで", () => {
    const view = analyticsView(full, { period: PERIOD, productId: null, origin: ORIGIN });
    expect(view.shareLinks.map((link) => [link.placement, link.target, link.localeLabel, link.url, link.viewsText, link.bookingsText])).toEqual([
      ["Instagram のプロフィール", "茶道の体験", "英語", "https://travel.example.test/experiences/kamakura-tea?l=igprofile7k", "240", "5未満"],
      ["店頭のチラシ", "坐禅の朝", "日本語", "https://travel.example.test/ja/experiences/kamakura-zen?l=flyerqr123", "5未満", "0"],
    ]);
    expect(analyticsView(full, { period: PERIOD, productId: "zen", origin: ORIGIN }).shareLinks.map((link) => link.id)).toEqual(["flyerqr123"]);
    expect(shareLinkUrl("https://a.test/", "x y", { id: "abcdef", locale: "en" })).toBe("https://a.test/experiences/x%20y?l=abcdef");
  });

  it("体験別：すべての体験のときだけ、閲覧の多い順。体験ごとの合計はまとめなので正確な数（5未満と伏せない）。押すとその体験だけ", () => {
    const view = analyticsView(full, { period: PERIOD, productId: null, origin: ORIGIN });
    expect(view.byExperience.map((row) => [row.title, row.viewsText, row.bookingsText, row.rateText])).toEqual([
      ["茶道の体験", "1,000", "7", "0.7%"],
      ["坐禅の朝", "249", "3", "1.2%"],
    ]);
    expect(view.experiences.map((option) => [option.id, option.shareable])).toEqual([["tea", true], ["zen", true], ["draft", false]]);
    const one = analyticsView(full, { period: PERIOD, productId: "zen", origin: ORIGIN });
    expect(one.selected?.title).toBe("坐禅の朝");
    expect(one.byExperience).toEqual([]);
    // ほかのホストの体験・知らない体験は、すべての体験として読む
    expect(analyticsView(full, { period: PERIOD, productId: "someone-else", origin: ORIGIN }).selected).toBeNull();
  });

  it("アーカイブ済みの体験を選んだまま、数の無い期間に替えても選んだまま：その体験の 0 を出す（「すべて」に戻らない）", () => {
    // store は、このホストの体験を選んでいれば、その体験だけを読む（ここでは数も予約も無い）
    const archived = data({ metrics: [], bookings: [booking({ productId: "old", period: "previous", bookings: 1 })] });
    const view = analyticsView(archived, { period: PERIOD, productId: "old", origin: ORIGIN });
    expect(view.selected).toEqual({ id: "old", title: "やめた体験", shareable: false });
    expect(view.experiences.map((option) => option.id)).toEqual(["tea", "zen", "draft", "old"]);
    expect(view.kpis.map(({ key, value }) => [key, value])).toEqual([["views", "0"], ["dates", "0"], ["bookings", "0"], ["rate", "データ不足"]]);
    expect(view.funnel.map((step) => step.countText)).toEqual(["0", "0", "0", "0", "0"]);
    expect(view.byExperience).toEqual([]);
    // 選んでいないアーカイブ済みの体験は、数が無ければ選択肢に出さない
    expect(analyticsView(archived, { period: PERIOD, productId: null, origin: ORIGIN }).experiences.map((option) => option.id)).toEqual(["tea", "zen", "draft"]);
  });

  it("人数が少ないと割合を出さない。いちばん下がる段は割合が2つ以上出るときだけ", () => {
    const view = analyticsView(data({ metrics: funnel("tea", [40, 12, 3, 1]), bookings: [booking({ productId: "tea", bookings: 1 })] }), { period: PERIOD, productId: null, origin: ORIGIN });
    expect(view.funnel.map((step) => step.rateText)).toEqual(["", "30%", "データ不足", "データ不足", "データ不足"]);
    expect(view.funnel.some((step) => step.worst)).toBe(false);
    expect(view.kpis.find((kpi) => kpi.key === "rate")?.value).toBe("2.5%");
    expect(view.kpis.find((kpi) => kpi.key === "views")?.delta).toBe("前：データ不足");
  });

  it("数え始める前の期間は「まだ数えていません」：0 と書かず、比べない。予約は予約の表から数える", () => {
    const view = analyticsView(data({ countingSince: "2026-12-02", bookings: [booking({ productId: "tea", counted: false, bookings: 2 })] }), { period: PERIOD, productId: null, origin: ORIGIN });
    expect(view.counting.kind).toBe("none");
    expect(view.comparisonLabel).toBeNull();
    expect(view.kpis.map(({ value, delta }) => [value, delta])).toEqual([
      ["まだ数えていません", "前：まだ数えていません"],
      ["まだ数えていません", "前：まだ数えていません"],
      ["2", "前 0（+2）"],
      ["まだ数えていません", "前：まだ数えていません"],
    ]);
    expect(view.funnel).toEqual([]);
    expect(view.sources).toEqual([]);
    expect(view.byExperience).toEqual([]);
  });

  it("前の期間を途中から数えているときは比べず、そう書く", () => {
    const view = analyticsView(data({ countingSince: "2026-10-20", metrics: funnel("tea", [300, 100, 30, 30]) }), { period: PERIOD, productId: null, origin: ORIGIN });
    expect(view.counting.kind).toBe("full");
    expect(view.previousCounting).toEqual({ kind: "partial", since: "2026-10-20" });
    expect(view.comparisonLabel).toBeNull();
    expect(view.kpis.find((kpi) => kpi.key === "views")?.delta).toBe("前：途中から数えています");
    expect(view.kpis.find((kpi) => kpi.key === "rate")?.delta).toBe("前：途中から数えています");
  });

  it("途中から数えているときは、数えている日の予約だけでファネルと予約率を出し、前の期間と比べない", () => {
    const view = analyticsView(data({
      countingSince: "2026-11-20",
      metrics: funnel("tea", [300, 100, 30, 30]),
      bookings: [booking({ productId: "tea", bookings: 3 }), booking({ productId: "tea", counted: false, bookings: 5 })],
    }), { period: PERIOD, productId: null, origin: ORIGIN });
    expect(view.counting).toEqual({ kind: "partial", since: "2026-11-20" });
    expect(view.kpis.find((kpi) => kpi.key === "bookings")?.value).toBe("8");
    expect(view.kpis.find((kpi) => kpi.key === "rate")?.value).toBe("1.0%");
    expect(view.funnel.at(-1)?.countText).toBe("3");
    expect(view.kpis.find((kpi) => kpi.key === "views")?.compared).toBe(false);
  });
});
