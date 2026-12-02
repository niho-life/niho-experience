import { describe, expect, it } from "vitest";
import type { HostAnalyticsBookingRow, HostAnalyticsData, HostAnalyticsDetailRow, HostAnalyticsMetricRow } from "@niho-experience/experience-store";
import { analyticsPeriod, analyticsView } from "./analytics";
import { analyticsInsights, medianDwellText, type AnalyticsSearchInput, type DayState } from "./analytics-insights";

const TODAY = "2026-12-02";
const PERIOD = analyticsPeriod(30, TODAY);
const LINKS = {
  calendar: (id: string | null) => (id ? `/host/calendar?experience=${id}` : "/host/calendar"), experiences: "/host/experiences", experience: (id: string) => `/host/experiences/${id}`,
  price: (id: string) => `/host/experiences/${id}?edit=price`, shareLinks: "#share-links", demand: "#analytics-demand",
};

const all = (productId: string, event: HostAnalyticsMetricRow["event"], visitors: number, period: "current" | "previous" = "current"): HostAnalyticsMetricRow =>
  ({ period, productId, source: "all", shareLink: "", event, visitors });
/** 体験の4段（閲覧・日程の確認・日付の選択・支払いへ）。 */
const funnel = (productId: string, [views, dates, picks, checkouts]: readonly [number, number, number, number], period: "current" | "previous" = "current") =>
  [all(productId, "view", views, period), all(productId, "dates_open", dates, period), all(productId, "date_pick", picks, period), all(productId, "checkout_start", checkouts, period)];
const detail = (productId: string, event: HostAnalyticsDetailRow["event"], value: string, visitors: number): HostAnalyticsDetailRow => ({ productId, event, detail: value, visitors });
/** 読んだ節・見ていた時間（閲覧に対する割合）。 */
const reading = (productId: string, views: number, { photos = 0.9, description = 0.7, price = 0.5, reviews = 0.2, d10 = 0.7, d30 = 0.6, d60 = 0.45, d180 = 0.1 } = {}) => [
  detail(productId, "section", "photos", Math.round(views * photos)), detail(productId, "section", "description", Math.round(views * description)),
  detail(productId, "section", "price", Math.round(views * price)), detail(productId, "section", "reviews", Math.round(views * reviews)),
  detail(productId, "dwell", "10", Math.round(views * d10)), detail(productId, "dwell", "30", Math.round(views * d30)),
  detail(productId, "dwell", "60", Math.round(views * d60)), detail(productId, "dwell", "180", Math.round(views * d180)),
];
const pick = (productId: string, date: string, result: "open" | "full" | "none", visitors: number) => detail(productId, "date_pick", `${date}:${result}`, visitors);
const booking = (productId: string, bookings: number): HostAnalyticsBookingRow => ({ period: "current", productId, utm: null, salesChannel: "SITE", counted: true, bookings });

function data(overrides: Partial<HostAnalyticsData> = {}): HostAnalyticsData {
  return {
    countingSince: "2026-06-01",
    products: [
      { id: "tea", title: "茶道の体験", status: "PUBLISHED", slug: "kamakura-tea" },
      { id: "zen", title: "坐禅の朝", status: "PUBLISHED", slug: "kamakura-zen" },
    ],
    metrics: [], bookings: [], shareLinks: [], details: [], locales: [],
    ...overrides,
  };
}

function insights(source: HostAnalyticsData, options: { productId?: string | null; availability?: ReadonlyMap<string, ReadonlyMap<string, DayState>>; search?: AnalyticsSearchInput; viewer?: boolean } = {}) {
  const view = analyticsView(source, { period: PERIOD, productId: options.productId ?? null, origin: "https://travel.example.test" });
  return analyticsInsights(source, view, { today: TODAY, availability: options.availability ?? new Map(), search: options.search ?? { connected: false }, links: LINKS, viewer: options.viewer ?? false });
}
const lens = (result: ReturnType<typeof insights>, key: string) => result.lenses.find((entry) => entry.key === key)!;

describe("滞在の中央値（#947）", () => {
  it("10・30・60・180秒を越えた人の割合から、中央値の入る幅。閲覧が30人未満はデータ不足", () => {
    expect(medianDwellText(29, { 10: 29 })).toBe("データ不足");
    expect(medianDwellText(100, { 10: 49 })).toBe("10秒未満");
    expect(medianDwellText(100, { 10: 80, 30: 49 })).toBe("10〜30秒");
    expect(medianDwellText(100, { 10: 80, 30: 50, 60: 49 })).toBe("30秒〜1分");
    expect(medianDwellText(100, { 10: 80, 30: 60, 60: 50, 180: 20 })).toBe("1〜3分");
    expect(medianDwellText(100, { 10: 90, 30: 80, 60: 70, 180: 50 })).toBe("3分以上");
  });
});

describe("診断の判定（#947、docs/host-analytics.md の表）", () => {
  it("認知：閲覧が前の期間より3割以上減った・一覧のクリック率が2%未満・検索のクリック率が1%未満なら要改善。閲覧30人未満はデータ不足", () => {
    const base = [...funnel("tea", [100, 40, 20, 10]), ...funnel("tea", [100, 40, 20, 10], "previous")];
    expect(lens(insights(data({ metrics: base })), "awareness").status).toBe("good");
    expect(lens(insights(data({ metrics: [...funnel("tea", [69, 30, 20, 10]), ...funnel("tea", [100, 40, 20, 10], "previous")] })), "awareness")).toMatchObject({ status: "improve", evidence: expect.stringContaining("閲覧 −31%") });
    const cards = (clicks: number) => [detail("tea", "impression", "list", 200), detail("tea", "card_click", "list", clicks)];
    expect(lens(insights(data({ metrics: base, details: cards(3) })), "awareness")).toMatchObject({ status: "improve", evidence: expect.stringContaining("カードの表示 200回、クリック率 1.5%") });
    expect(lens(insights(data({ metrics: base, details: cards(4) })), "awareness").status).toBe("good");
    const search: AnalyticsSearchInput = { connected: true, totals: { impressions: 500, clicks: 4 }, byProduct: new Map() };
    expect(lens(insights(data({ metrics: base }), { search }), "awareness")).toMatchObject({ status: "improve", evidence: expect.stringContaining("検索での表示 500回、クリック率 0.8%") });
    expect(lens(insights(data({ metrics: funnel("tea", [29, 10, 5, 1]) })), "awareness")).toMatchObject({ status: "short", statusLabel: "データ不足" });
    // 閲覧が多くても、根拠（前の期間との比較・カード・検索のクリック率）が無ければ良好と言わない
    expect(lens(insights(data({ metrics: funnel("tea", [500, 100, 40, 20]) })), "awareness")).toMatchObject({ status: "short", evidence: "閲覧 500。判断にはまだ少ない数です。" });
    expect(lens(insights(data({ metrics: funnel("tea", [500, 100, 40, 20]), details: cards(10) })), "awareness").status).toBe("good");
  });

  it("魅力：10秒未満で離れた人が6割以上、または料金まで読んだ人が3割未満なら要改善", () => {
    const metrics = funnel("tea", [100, 40, 20, 10]);
    expect(lens(insights(data({ metrics, details: reading("tea", 100) })), "appeal")).toMatchObject({ status: "good", evidence: "料金まで読んだ人 50%。滞在の中央値 30秒〜1分。" });
    expect(lens(insights(data({ metrics, details: reading("tea", 100, { d10: 0.4 }) })), "appeal")).toMatchObject({ status: "improve", evidence: expect.stringContaining("10秒未満で離れた人 60%") });
    expect(lens(insights(data({ metrics, details: reading("tea", 100, { price: 0.29 }) })), "appeal").status).toBe("improve");
    expect(lens(insights(data({ metrics: funnel("tea", [20, 5, 1, 0]), details: reading("tea", 20) })), "appeal").status).toBe("short");
  });

  it("日程：選ばれた日の3割以上が開催なし・満席、または日程を開いた人のうち日付を選んだ人が3割未満なら要改善", () => {
    const metrics = funnel("tea", [200, 100, 40, 10]);
    const picks = (unavailable: number) => [pick("tea", "2026-12-12", "none", unavailable), pick("tea", "2026-12-10", "open", 40 - unavailable)];
    expect(lens(insights(data({ metrics, details: picks(11) })), "schedule").status).toBe("good");
    expect(lens(insights(data({ metrics, details: picks(12) })), "schedule")).toMatchObject({ status: "improve", evidence: "選ばれた日の3割が、開催なし・満席の日。" });
    expect(lens(insights(data({ metrics: funnel("tea", [200, 100, 29, 10]) })), "schedule")).toMatchObject({ status: "improve", evidence: "日程を開いた人のうち、日付を選んだのは 29%。" });
    expect(lens(insights(data({ metrics: funnel("tea", [100, 29, 10, 1]) })), "schedule").status).toBe("short");
  });

  it("金額：支払いへ進んだ人のうち予約が25%未満、または日付を選んだ人（人数）のうち支払いへ進んだ人が2割未満なら要改善", () => {
    const metrics = funnel("tea", [400, 200, 100, 40]);
    expect(lens(insights(data({ metrics, bookings: [booking("tea", 10)] })), "price")).toMatchObject({ status: "good", evidence: "支払いへ進んだ 40人のうち、予約 10件（25%）。" });
    expect(lens(insights(data({ metrics, bookings: [booking("tea", 9)] })), "price").status).toBe("improve");
    // 分母は日付を選んだ人数（選ばれた日ごとの行の和ではない：1人が3日を選んでも1人）
    expect(lens(insights(data({ metrics: funnel("tea", [400, 200, 100, 19]), details: [pick("tea", "2026-12-10", "open", 100), pick("tea", "2026-12-11", "open", 100), pick("tea", "2026-12-12", "open", 100)] })), "price"))
      .toMatchObject({ status: "improve", evidence: "日付を選んだ人のうち、支払いへ進んだのは 19%。" });
    expect(lens(insights(data({ metrics: funnel("tea", [400, 200, 100, 20]), details: [pick("tea", "2026-12-10", "open", 300)] })), "price").status).toBe("good");
    expect(lens(insights(data({ metrics: funnel("tea", [100, 40, 20, 12]) })), "price")).toMatchObject({ status: "short", evidence: "支払いへ進んだ人 12。判断にはまだ少ない数です。" });
  });
});

describe("ヒント（#947）", () => {
  it("いちばん下がる段（3割以上が離れる）と、段に合う事実1つ、次の一手1つ", () => {
    // 日付の選択 → 支払いへ が最も低く、選ばれた日の多くが開催なし → 日程（カレンダー）
    const scheduleHint = insights(data({
      metrics: funnel("tea", [400, 200, 100, 20]), bookings: [booking("tea", 10)],
      details: [pick("tea", "2026-12-12", "none", 60), pick("tea", "2026-12-10", "open", 40)],
    }));
    expect(scheduleHint.hint).toEqual({
      title: "日にちを選んだ人の8割が、支払いへ進まずに離れています",
      fact: "選ばれた日の6割が、開催なし・満席の日でした。",
      action: { label: "カレンダーで開催を足す", href: "/host/calendar" },
      secondary: { label: "選ばれた日を見る", href: "#analytics-demand" },
    });
    // 同じ段でも、選ばれた日に空きがあれば金額（公開中の体験が1つなら、その体験の料金へ・カレンダーもその体験で）
    const one = { products: [{ id: "tea", title: "茶道の体験", status: "PUBLISHED" as const, slug: "kamakura-tea" }] };
    const priceHint = insights(data({ ...one, metrics: funnel("tea", [400, 200, 100, 18]), bookings: [booking("tea", 10)], details: [pick("tea", "2026-12-10", "open", 100)] }));
    expect(priceHint.hint).toMatchObject({ fact: "日付を選んだ人のうち、支払いへ進んだのは 18%。", action: { label: "料金を見直す", href: "/host/experiences/tea?edit=price" }, secondary: null });
    expect(lens(priceHint, "schedule").action.href).toBe("/host/calendar?experience=tea");
    // 閲覧 → 日程の確認 がいちばん低く、魅力が要改善：体験ページ
    const appealHint = insights(data({ metrics: funnel("tea", [400, 40, 30, 30]), bookings: [booking("tea", 20)], details: reading("tea", 400, { d10: 0.3 }) }));
    expect(appealHint.hint).toMatchObject({ title: "ページを見た人の9割が、日程を開かずに離れています", fact: "10秒未満で離れた人 70%。料金まで読んだ人 50%。", action: { label: "体験ページを見直す", href: "/host/experiences" } });
    // 閲覧者（VIEWER）には「見る」
    expect(insights(data({ metrics: funnel("tea", [400, 40, 30, 30]), bookings: [booking("tea", 20)], details: reading("tea", 400, { d10: 0.3 }) }), { viewer: true }).hint?.action.label).toBe("体験ページを見る");
  });

  it("いちばん下がる段の見方が良好・データ不足なら、ヒントを出さない（診断と食い違わない）", () => {
    // 閲覧 → 日程の確認 がいちばん低いが、魅力は良好
    expect(insights(data({ metrics: funnel("tea", [400, 40, 30, 30]), bookings: [booking("tea", 20)], details: reading("tea", 400) })).hint).toBeNull();
    // 支払いへ → 予約 がいちばん低い（27%）が、金額は良好（予約 25% 以上、日付を選んだ人の 30% が支払いへ）
    expect(insights(data({ metrics: funnel("tea", [400, 300, 200, 60]), bookings: [booking("tea", 16)] })).hint).toBeNull();
  });

  it("数が少ない（割合が2つ未満）・離れる人が3割未満なら出さない", () => {
    expect(insights(data({ metrics: funnel("tea", [40, 20, 5, 1]) })).hint).toBeNull();
    expect(insights(data({ metrics: funnel("tea", [100, 80, 64, 52]), bookings: [booking("tea", 40)] })).hint).toBeNull();
  });

  it("数え始める前は、ヒント・日程の需要・エンゲージメント・検索の一言を出さず、診断はみな「まだ数えていません」（本文は空）", () => {
    const result = insights(data({ countingSince: null, metrics: funnel("tea", [400, 200, 100, 20]) }));
    expect(result.hint).toBeNull();
    expect(result.demand).toBeNull();
    expect(result.engagement).toBeNull();
    expect(result.searchNote).toBeNull();
    expect(result.lenses.map((entry) => [entry.title, entry.statusLabel, entry.evidence])).toEqual([
      ["認知", "まだ数えていません", ""], ["魅力", "まだ数えていません", ""], ["日程", "まだ数えていません", ""], ["金額", "まだ数えていません", ""],
    ]);
  });

  it("検索がつながっていないときは小さな一言（ほかの診断は出す）", () => {
    const result = insights(data({ metrics: [...funnel("tea", [100, 40, 20, 10]), ...funnel("tea", [100, 40, 20, 10], "previous")] }));
    expect(result.searchNote).toBe("検索のデータはまだつながっていません");
    expect(lens(result, "awareness").status).toBe("good");
    expect(insights(data(), { search: { connected: true, totals: { impressions: 0, clicks: 0 }, byProduct: new Map() } }).searchNote).toBeNull();
  });
});

describe("日程の需要とエンゲージメント（#947）", () => {
  // 回の無い日は入っていない（開催なし）。12月13日は回があるが受け付けていない（Google の同期の失敗など）：分からない
  const availability = new Map([["tea", new Map<string, DayState>([["2026-12-10", "open"], ["2026-12-11", "full"], ["2026-12-13", "unknown"]])]]);
  const source = data({
    metrics: funnel("tea", [100, 50, 30, 10]),
    details: [
      pick("tea", "2026-12-12", "none", 8), pick("tea", "2026-12-11", "full", 3), pick("tea", "2026-12-10", "open", 4),
      pick("tea", "2026-12-19", "none", 1), pick("tea", "2027-01-09", "none", 2), pick("tea", "2027-04-01", "none", 5),
      pick("tea", "2026-11-28", "none", 2), detail("tea", "date_pick", "garbage", 9),
      ...reading("tea", 100),
    ],
    locales: [{ productId: "tea", locale: "en", visitors: 78 }, { productId: "tea", locale: "ja", visitors: 22 }],
  });

  it("今月と来月の、選ばれた日の濃淡（日ごとの人数）と開催の有無。開催なし・満席で需要のある日（2人以上、今日から90日）", () => {
    const demand = insights(source, { availability }).demand!;
    expect(demand.total).toBe(25);
    expect(demand.shownTotal).toBe(18);
    expect(demand.months.map((month) => month.label)).toEqual(["12月", "1月"]);
    const december = demand.months[0]!.cells;
    expect(december.slice(0, 2)).toEqual([null, expect.objectContaining({ date: "2026-12-01", past: true, state: null })]); // 12月1日は火曜
    const day = (date: string) => demand.months.flatMap((month) => month.cells).find((cell) => cell?.date === date)!;
    expect(day("2026-12-12")).toMatchObject({ count: 8, level: 4, state: "none", label: "12月12日（土）：8人・開催なし" });
    expect(day("2026-12-11")).toMatchObject({ count: 3, level: 2, state: "full" });
    expect(day("2026-12-10")).toMatchObject({ count: 4, level: 2, state: "open" });
    expect(day("2026-12-13")).toMatchObject({ count: 0, level: 0, state: null });
    // 選ばれていない日は、公開中の体験みなの開催が分かるときだけ印（坐禅は選ばれた日が無いので読んでいない：印なし）
    expect(day("2026-12-14")).toMatchObject({ count: 0, level: 0, state: null });
    const teaOnly = insights(source, { availability, productId: "tea" }).demand!;
    expect(teaOnly.months.flatMap((month) => month.cells).find((cell) => cell?.date === "2026-12-14")?.state).toBe("none");
    // 4月1日は90日より先（分からない）、12月19日は1人、11月28日は過ぎた日
    expect(demand.unmet).toEqual(["開催なしで需要あり：12月12日（土）・1月9日（土）", "満席で需要あり：12月11日（金）"]);
    // スマホ：曜日の上位3つ（選ばれた日の半分以上が開催なし・満席なら、そう書く）
    expect(demand.weekdays).toEqual([
      { label: "土曜", count: 13, note: "開催なし・満席が多い" },
      { label: "木曜", count: 9, note: "開催なし・満席が多い" },
      { label: "金曜", count: 3, note: "開催なし・満席が多い" },
    ]);
  });

  it("すべての体験では、開催の有無を（体験, 日）ごとに、その日を選ばれた体験の開催で決める（ほかの体験の開催で隠さない）", () => {
    const both = data({
      metrics: [...funnel("tea", [100, 50, 30, 10]), ...funnel("zen", [100, 50, 30, 10])],
      details: [pick("tea", "2026-12-12", "none", 3), pick("zen", "2026-12-10", "open", 5)],
    });
    const mixed = new Map([
      ["tea", new Map<string, DayState>([["2026-12-10", "open"]])],
      ["zen", new Map<string, DayState>([["2026-12-10", "open"], ["2026-12-12", "open"]])],
    ]);
    const demand = insights(both, { availability: mixed }).demand!;
    const day = (date: string) => demand.months.flatMap((month) => month.cells).find((cell) => cell?.date === date)!;
    // 12月12日は茶道だけが選ばれ、茶道には回が無い（坐禅は開催があるが、選ばれていない）
    expect(day("2026-12-12").state).toBe("none");
    expect(demand.unmet).toEqual(["開催なしで需要あり：12月12日（土・茶道の体験）"]);
    // 選ばれていない日は、範囲の体験で：どれかが開催していれば開催あり
    expect(day("2026-12-19").state).toBe("none");
    expect(day("2026-12-10").state).toBe("open");
  });

  it("選ばれた日が無い・開催の有無が分からない体験（予約を受けていない）は印も一言も出さない", () => {
    expect(insights(data({ metrics: funnel("tea", [100, 50, 30, 10]) })).demand).toMatchObject({ total: 0, unmet: [] });
    const demand = insights(source).demand!;
    expect(demand.months[0]!.cells.find((cell) => cell?.date === "2026-12-12")?.state).toBeNull();
    expect(demand.unmet).toEqual([]);
  });

  it("エンゲージメント：節まで読んだ割合・滞在の中央値・直帰・言語。閲覧30人未満は割合を出さない", () => {
    expect(insights(source).engagement).toEqual({
      reads: [
        { key: "photos", label: "写真", pct: "90%", width: 90 }, { key: "description", label: "説明", pct: "70%", width: 70 },
        { key: "price", label: "料金", pct: "50%", width: 50 }, { key: "reviews", label: "レビュー", pct: "20%", width: 20 },
      ],
      medianDwell: "30秒〜1分", bounce: "30%", english: "78%", japanese: "22%",
    });
    const few = insights(data({ metrics: funnel("tea", [20, 5, 1, 0]), details: reading("tea", 20) })).engagement!;
    expect(few.reads.map((read) => read.pct)).toEqual(["データ不足", "データ不足", "データ不足", "データ不足"]);
    expect([few.medianDwell, few.bounce, few.english]).toEqual(["データ不足", "データ不足", "データ不足"]);
  });

  it("体験別の一言：要改善の見方1つ（認知・魅力・日程・金額の順）、判定できた2つ以上がみな良好なら「良好」", () => {
    const result = insights(data({
      metrics: [...funnel("tea", [200, 100, 40, 20]), ...funnel("zen", [100, 40, 20, 10])],
      bookings: [booking("tea", 6), booking("zen", 2)],
      details: [...reading("tea", 200), ...reading("zen", 100, { d10: 0.3 })],
    }));
    expect(result.experienceNotes.get("tea")).toEqual({ text: "良好", tone: "moss" });
    expect(result.experienceNotes.get("zen")).toEqual({ text: "魅力 要改善", tone: "warn" });
    expect(insights(data({ metrics: funnel("tea", [200, 100, 40, 20]) }), { productId: "tea" }).experienceNotes.size).toBe(0);
  });
});
