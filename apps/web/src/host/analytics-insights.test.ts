import { describe, expect, it } from "vitest";
import type { HostAnalyticsBookingRow, HostAnalyticsData, HostAnalyticsDetailRow, HostAnalyticsMetricRow } from "@niho-experience/experience-store";
import { analyticsPeriod, analyticsView } from "./analytics";
import type { HostSearchSummary } from "@niho-experience/experience-store";
import { analyticsInsights, analyticsSearchInput, medianDwellText, type AnalyticsSearchInput, type DayState } from "./analytics-insights";

const TODAY = "2026-12-02";
const PERIOD = analyticsPeriod(30, TODAY);
const LINKS = {
  calendar: (id: string | null) => (id ? `/host/calendar?experience=${id}` : "/host/calendar"), experiences: "/host/experiences", experience: (id: string) => `/host/experiences/${id}`,
  price: (id: string) => `/host/experiences/${id}?edit=price`, shareLinks: "#share-links",
};

const all = (productId: string, event: HostAnalyticsMetricRow["event"], visitors: number, period: "current" | "previous" = "current"): HostAnalyticsMetricRow =>
  ({ period, productId, source: "all", shareLink: "", event, visitors });
/** 体験の4段（閲覧・日程の確認・日付の選択・支払いへ）。 */
const funnel = (productId: string, [views, dates, picks, checkouts]: readonly [number, number, number, number], period: "current" | "previous" = "current") =>
  [all(productId, "view", views, period), all(productId, "dates_open", dates, period), all(productId, "date_pick", picks, period), all(productId, "checkout_start", checkouts, period)];
const detail = (productId: string, event: HostAnalyticsDetailRow["event"], value: string, visitors: number, events = visitors): HostAnalyticsDetailRow => ({ productId, event, detail: value, visitors, events });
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

function insights(source: HostAnalyticsData, options: { productId?: string | null; availability?: ReadonlyMap<string, ReadonlyMap<string, DayState>>; search?: AnalyticsSearchInput } = {}) {
  const view = analyticsView(source, { period: PERIOD, productId: options.productId ?? null, origin: "https://travel.example.test" });
  return analyticsInsights(source, view, { today: TODAY, availability: options.availability ?? new Map(), search: options.search ?? { connected: false }, links: LINKS });
}
const keys = (result: ReturnType<typeof insights>) => result.insights!.map((insight) => insight.key);
const insight = (result: ReturnType<typeof insights>, key: string) => result.insights!.find((entry) => entry.key === key);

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

describe("インサイト（#947、末尾の NIHO の読み取り。docs/host-analytics.md の表）", () => {
  it("見つかり方：閲覧が前の期間より3割以上減った・カードのクリック率が2%未満・検索のクリック率が1%未満。根拠の数が無ければ出さない", () => {
    const base = [...funnel("tea", [100, 40, 20, 10]), ...funnel("tea", [100, 40, 20, 10], "previous")];
    expect(keys(insights(data({ metrics: base })))).toEqual([]);
    expect(insight(insights(data({ metrics: [...funnel("tea", [69, 30, 20, 10]), ...funnel("tea", [100, 40, 20, 10], "previous")] })), "views_drop")).toEqual({
      key: "views_drop", fact: "閲覧が前の30日より 31% 減りました。", reading: "見つけてもらう入口（共有リンクなど）を増やすと、変わるかもしれません。", link: { label: "共有リンクを見てみる", href: "#share-links" },
    });
    const cards = (clicks: number) => [detail("tea", "impression", "list", 200), detail("tea", "card_click", "list", clicks)];
    expect(insight(insights(data({ metrics: base, details: cards(3) })), "card_ctr")?.fact).toBe("カードの表示 200回のうち、クリックは 1.5%でした。");
    expect(keys(insights(data({ metrics: base, details: cards(4) })))).toEqual([]);
    const search: AnalyticsSearchInput = { connected: true, status: "connected", dataThrough: "2026-11-30", totals: { impressions: 500, clicks: 4 }, byProduct: new Map(), topQueries: [] };
    expect(insight(insights(data({ metrics: base }), { search }), "search_ctr")?.fact).toBe("検索での表示 500回のうち、クリックは 0.8%でした。");
    // 前の期間が 30 人未満・カードの表示が 100 回未満：言わない
    expect(keys(insights(data({ metrics: [...funnel("tea", [10, 4, 2, 1]), ...funnel("tea", [29, 10, 5, 1], "previous")], details: [detail("tea", "impression", "list", 99)] })))).toEqual([]);
  });

  it("体験ページ：10秒未満で離れた人が6割以上・料金の節まで読んだ人が3割未満（閲覧30人以上）", () => {
    const metrics = funnel("tea", [100, 40, 20, 10]);
    expect(keys(insights(data({ metrics, details: reading("tea", 100) })))).toEqual([]);
    expect(insight(insights(data({ metrics, details: reading("tea", 100, { d10: 0.4 }) })), "bounce")?.fact).toBe("10秒未満で離れた人が 60%でした。");
    expect(insight(insights(data({ metrics, details: reading("tea", 100, { price: 0.29 }) })), "price_reach")?.fact).toBe("料金の節まで読んだ人は 29%でした。");
    expect(keys(insights(data({ metrics: funnel("tea", [29, 5, 1, 0]), details: reading("tea", 29, { d10: 0.1, price: 0.1 }) })))).toEqual([]);
    // 滞在・節の数が届いていなければ（区切りの行が無い）、直帰 100% とは読まない
    expect(keys(insights(data({ metrics })))).toEqual([]);
  });

  it("日程：日程を開いた人のうち日付を選んだ人が3割未満・選ばれた日の3割以上が選んだときに開催なし・満席", () => {
    expect(insight(insights(data({ metrics: funnel("tea", [200, 100, 29, 10]) })), "pick_rate")).toMatchObject({ fact: "日程を開いた人のうち、日付を選んだのは 29%でした。", link: { label: "カレンダーを見てみる", href: "/host/calendar" } });
    const picks = (unavailable: number) => [pick("tea", "2026-12-12", "none", unavailable), pick("tea", "2026-12-10", "open", 40 - unavailable)];
    expect(keys(insights(data({ metrics: funnel("tea", [200, 100, 40, 10]), details: picks(11) })))).toEqual([]);
    expect(insight(insights(data({ metrics: funnel("tea", [200, 100, 40, 10]), details: picks(12) })), "unavailable_picks")?.fact).toBe("選ばれた日の3割が、選んだときに開催なし・満席の日でした。");
  });

  it("金額：日付を選んだ人（人数）のうち支払いへ進んだ人が2割未満・支払いへ進んだ人のうち予約が25%未満", () => {
    // 分母は日付を選んだ人数（選ばれた日ごとの行の和ではない：1人が3日を選んでも1人）
    const threeDays = [pick("tea", "2026-12-10", "open", 100), pick("tea", "2026-12-11", "open", 100), pick("tea", "2026-12-12", "open", 100)];
    expect(insight(insights(data({ metrics: funnel("tea", [400, 200, 100, 19]), details: threeDays })), "proceed")?.fact).toBe("日付を選んだ人のうち、支払いへ進んだのは 19%でした。");
    expect(keys(insights(data({ metrics: funnel("tea", [400, 200, 100, 20]), details: threeDays })))).toEqual([]);
    expect(insight(insights(data({ metrics: funnel("tea", [400, 200, 100, 40]), bookings: [booking("tea", 9)] })), "completion")?.fact).toBe("支払いへ進んだ 40人のうち、予約は 9件（23%）でした。");
    expect(keys(insights(data({ metrics: funnel("tea", [400, 200, 100, 40]), bookings: [booking("tea", 10)] })))).toEqual([]);
    expect(keys(insights(data({ metrics: funnel("tea", [100, 40, 20, 12]), bookings: [booking("tea", 1)] })))).toEqual([]);
  });

  it("いちばん下がる段に関わるものを先に、ファネルの順に最大3つ。公開中の体験が1つなら、その体験のカレンダー・料金へ", () => {
    const one = { products: [{ id: "tea", title: "茶道の体験", status: "PUBLISHED" as const, slug: "kamakura-tea" }] };
    const many = insights(data({
      ...one,
      metrics: [...funnel("tea", [400, 200, 40, 30]), ...funnel("tea", [600, 200, 40, 30], "previous")],
      bookings: [booking("tea", 10)],
      details: [...reading("tea", 400, { d10: 0.3, price: 0.2 })],
    }));
    // 日程の確認 → 日付の選択（20%）がいちばん低い：日程が先、そのあとファネルの順（閲覧の減り → 直帰）で3つまで
    expect(keys(many)).toEqual(["pick_rate", "views_drop", "bounce"]);
    expect(insight(many, "pick_rate")?.link?.href).toBe("/host/calendar?experience=tea");
    const price = insights(data({ ...one, metrics: funnel("tea", [400, 200, 100, 18]) }));
    expect(insight(price, "proceed")?.link).toEqual({ label: "料金を見てみる", href: "/host/experiences/tea?edit=price" });
    // インサイトにも、判定（良好・要改善）は無い
    expect(JSON.stringify(many.insights)).not.toMatch(/良好|要改善/);
  });

  it("数え始める前は、インサイト・日程の需要・エンゲージメント・カードの数を出さない（検索は下の #950）", () => {
    expect(insights(data({ countingSince: null, metrics: funnel("tea", [400, 200, 100, 20]) }))).toEqual({ insights: null, demand: null, engagement: null, discovery: { cards: "not_counted", search: null } });
  });

  it("カードの表示・クリックは回数（events）で読む：人数（visitors）で割らない", () => {
    // 同じタブで5回表示・1回クリック：表示5回・クリック1回（人数で読むと「表示1回・100%」になってしまう）
    const once = insights(data({ metrics: funnel("tea", [100, 40, 20, 10]), details: [detail("tea", "impression", "list", 1, 5), detail("tea", "card_click", "list", 1, 1)] }));
    expect(once.discovery?.cards).toEqual({ impressions: 5, clicks: 1, rate: null });
    // クリック率もインサイトも回数で：人数では 40 人中 3 人（7.5%）でも、回数では 200 回中 3 回（1.5%）
    const many = insights(data({
      metrics: [...funnel("tea", [100, 40, 20, 10]), ...funnel("tea", [100, 40, 20, 10], "previous")],
      details: [detail("tea", "impression", "list", 40, 200), detail("tea", "card_click", "list", 3, 3)],
    }));
    expect(many.discovery?.cards).toEqual({ impressions: 200, clicks: 3, rate: "1.5%" });
    expect(insight(many, "card_ctr")?.fact).toBe("カードの表示 200回のうち、クリックは 1.5%でした。");
  });

  it("見つかり方（ファクト）：カードの表示とクリック、検索の表示とクリック（つながっていなければ null）", () => {
    const source = data({ metrics: funnel("tea", [100, 40, 20, 10]), details: [detail("tea", "impression", "list", 200), detail("tea", "card_click", "list", 14)] });
    expect(insights(source).discovery).toEqual({ cards: { impressions: 200, clicks: 14, rate: "7.0%" }, search: null });
    const few: AnalyticsSearchInput = { connected: true, status: "connected", dataThrough: "2026-11-30", totals: { impressions: 20, clicks: 1, position: null }, byProduct: new Map(), topQueries: [] };
    expect(insights(source, { search: few }).discovery?.search).toEqual({ impressions: 20, clicks: 1, rate: null, position: null, through: "〜11月30日まで", note: null, queries: [] });
    expect(insights(data({ metrics: funnel("tea", [100, 40, 20, 10]) })).discovery?.cards).toBeNull();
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
    expect(demand.unmet).toEqual(["開催の無い日に選ばれた日：12月12日（土）・1月9日（土）", "満席の日に選ばれた日：12月11日（金）"]);
    // 選ばれた日のうち、選んだときに開催なし・満席だった割合（選ばれた日が 30 未満なので出さない）
    expect(demand.unavailableShare).toBeNull();
    // スマホ：曜日の上位3つ（人数と、そのうち選んだときに開催なし・満席だった人数。判定は付けない）
    expect(demand.weekdays).toEqual([
      { label: "土曜", count: 13, unavailable: 13 },
      { label: "木曜", count: 9, unavailable: 5 },
      { label: "金曜", count: 3, unavailable: 3 },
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
    expect(demand.unmet).toEqual(["開催の無い日に選ばれた日：12月12日（土・茶道の体験）"]);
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

  // 一覧で日付を探した人 (#965)：探したときの空きのまま（いまの開催で照らし直さない）。ファクトの数だけ。
  const searched = (productId: string, date: string, result: "open" | "full" | "none", visitors: number) => detail(productId, "date_search", `${date}:${result}`, visitors);

  it("一覧で日付を探した人（#965）：1つの体験なら合計と、そのうち開催なし・満席。今日から2人以上の日を、探したときの空きで", () => {
    const withSearches = data({
      metrics: funnel("tea", [100, 50, 30, 10]),
      details: [
        pick("tea", "2026-12-10", "open", 4),
        searched("tea", "2026-12-12", "none", 8), searched("tea", "2026-12-11", "full", 3), searched("tea", "2026-12-11", "open", 2),
        searched("tea", "2026-12-10", "open", 4), searched("tea", "2026-11-28", "none", 5), searched("tea", "2026-12-19", "none", 1),
        detail("tea", "date_search", "garbage", 9),
      ],
    });
    const demand = insights(withSearches).demand!;
    expect(demand.listSearch).toEqual({
      total: { count: 23, none: 14, full: 3 },
      lines: [{ label: "開催の無い日を一覧で探した人", days: ["12月12日（土）8人"] }, { label: "満席の日を一覧で探した人", days: ["12月11日（金）3人"] }],
    });
    // 体験のページで選ばれた日（濃淡・開催の無い日に選ばれた日）には入れない
    expect(demand.total).toBe(4);
    expect(demand.unmet).toEqual([]);
    expect(demand.months[0]!.cells.find((cell) => cell?.date === "2026-12-12")?.count).toBe(0);
    // 選ばれた日が無くても、一覧で探した人は出す
    expect(insights(data({ metrics: funnel("tea", [100, 50, 30, 10]), details: [searched("tea", "2026-12-12", "none", 3)] })).demand).toMatchObject({
      total: 0, listSearch: { total: { count: 3, none: 3, full: 0 }, lines: [{ label: "開催の無い日を一覧で探した人", days: ["12月12日（土）3人"] }] },
    });
    // 一覧で探されていなければ出さない
    expect(insights(data({ metrics: funnel("tea", [100, 50, 30, 10]) })).demand!.listSearch).toBeNull();
  });

  it("一覧で日付を探した人：体験が2つ以上なら人数を足さず（1回の絞り込みは体験の数だけ数える）、（体験, 日）ごとに体験の名前を添える", () => {
    const both = data({
      metrics: [...funnel("tea", [100, 50, 30, 10]), ...funnel("zen", [100, 50, 30, 10])],
      details: [searched("tea", "2026-12-12", "none", 8), searched("zen", "2026-12-12", "none", 8), searched("zen", "2026-12-13", "open", 4)],
    });
    expect(insights(both).demand!.listSearch).toEqual({
      total: null,
      lines: [{ label: "開催の無い日を一覧で探した人", days: ["12月12日（土・茶道の体験）8人", "12月12日（土・坐禅の朝）8人"] }],
    });
    // 体験を選べば、その体験の合計
    expect(insights(both, { productId: "zen" }).demand!.listSearch).toEqual({ total: { count: 12, none: 8, full: 0 }, lines: [{ label: "開催の無い日を一覧で探した人", days: ["12月12日（土）8人"] }] });
    // 足せる行が無ければ、合計も行も無い（画面は「体験を選ぶと、人数が出ます。」）
    expect(insights(data({ metrics: [...funnel("tea", [100, 50, 30, 10]), ...funnel("zen", [100, 50, 30, 10])], details: [searched("tea", "2026-12-12", "open", 8), searched("zen", "2026-12-12", "open", 3)] })).demand!.listSearch)
      .toEqual({ total: null, lines: [] });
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
});

describe("検索（Search Console、#950）：自前の計測と関係なく出す", () => {
  const summary = (connection: Partial<HostSearchSummary["connection"]>): HostSearchSummary => ({
    connection: { status: "CONNECTED", detail: null, dataThrough: "2026-11-30", lastSuccessAtUtc: "2026-12-02T05:00:00.000Z", ...connection },
    totals: { impressions: 1_240, clicks: 37, ctr: 37 / 1_240, position: 12.34 },
    products: [{ productId: "tea", impressions: 1_000, clicks: 30, ctr: 0.03, position: 10 }, { productId: "zen", impressions: 240, clicks: 7, ctr: 7 / 240, position: 22.1 }],
    topQueries: [{ query: "kamakura tea ceremony", impressions: 400, clicks: 20, ctr: 0.05, position: 6 }, { query: "鎌倉 茶道", impressions: 90, clicks: 4, ctr: null, position: null }],
  });

  it("つながっている：表示・クリック・クリック率・平均の掲載順位と、取り込んだ最後の日、主な検索語", () => {
    const search = analyticsSearchInput(summary({}));
    expect(insights(data({ metrics: funnel("tea", [100, 40, 20, 10]) }), { search }).discovery?.search).toEqual({
      impressions: 1_240, clicks: 37, rate: "3.0%", position: "12.3位", through: "〜11月30日まで", note: null,
      queries: [{ query: "kamakura tea ceremony", impressions: 400, clicks: 20 }, { query: "鎌倉 茶道", impressions: 90, clicks: 4 }],
    });
    // 1つの体験：その体験の数
    expect(insights(data({ metrics: funnel("tea", [100, 40, 20, 10]) }), { search, productId: "zen" }).discovery?.search).toMatchObject({ impressions: 240, clicks: 7, position: "22.1位" });
  });

  it("取り込みが止まっている・つながりが切れた：最後に取り込んだ日までの数を、そうと書いて出す（隠さない）。前に取り込んだ日が無ければ、つながっていない", () => {
    const stalled = insights(data(), { search: analyticsSearchInput(summary({ status: "FAILED", detail: "UNAVAILABLE" })) }).discovery?.search;
    expect(stalled).toMatchObject({ through: "〜11月30日まで", note: "取り込みが止まっています（最後に取り込んだ日までの数です）" });
    expect(insights(data(), { search: analyticsSearchInput(summary({ status: "NOT_CONNECTED", detail: "PERMISSION" })) }).discovery?.search?.note).toBe("いまはつながっていません（最後に取り込んだ日までの数です）");
    for (const connection of [{ status: "NOT_CONNECTED" as const, dataThrough: null }, { status: "NEVER" as const, dataThrough: null }, { status: "FAILED" as const, dataThrough: null }]) {
      expect(analyticsSearchInput(summary(connection))).toEqual({ connected: false });
    }
    expect(analyticsSearchInput(null)).toEqual({ connected: false });
  });

  it("数え始める前：自前の計測の節は出さないが、検索の数は出す（カードは「まだ数えていません」）", () => {
    const result = insights(data({ countingSince: null }), { search: analyticsSearchInput(summary({})) });
    expect(result).toMatchObject({ insights: null, demand: null, engagement: null });
    expect(result.discovery).toMatchObject({ cards: "not_counted", search: { impressions: 1_240, through: "〜11月30日まで" } });
    expect(insights(data({ countingSince: null })).discovery).toEqual({ cards: "not_counted", search: null });
  });
});
