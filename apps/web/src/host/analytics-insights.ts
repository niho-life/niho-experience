import type { HostAnalyticsData, HostSearchSummary } from "@niho-experience/experience-store";
import { ANALYTICS_DATA_SHORT, ANALYTICS_MIN_BASE, japaneseDay, rateOf, rateText, type AnalyticsView } from "./analytics";

/*
 * 分析タブの日程の需要・エンゲージメント・見つかり方（ファクト）と、ページの末尾の「インサイト」（NIHO の読み取り）（#947、Epic #944 の3本目、
 * docs/host-analytics.md「ファクトとインサイト（#947）」）。`analyticsView`（#946）と同じ数（store の `read`）から作る純粋な関数。
 *
 * ファクトと意見を分ける（オーナー方針 2026-12-02）：ページの上から下までは数と割合だけ（良好・要改善・目安・色の判定を付けない）。
 * NIHO の読み取りは、末尾の「インサイト」にだけ、事実 → 読み取り（言い切らない）→ 見てみる先、の形で最大3つ。根拠の数が少なければ出さない。
 * ほかのホストとは比べない（目安は、このホストの数だけで決める固定の値）。
 * 少ない数の決まり（#946 と同じ）：体験・期間の合計は正確に、割合は元が 30 人未満なら出さない、数え始める前は「まだ数えていません」。
 * 検索（Search Console、#950）は Google の表示・クリックの回数（人ではない）なので、#950 と同じく回数をそのまま出し、クリック率は表示 30 回以上のときだけ。
 */

/** インサイトを出す目安（docs/host-analytics.md に同じ表。変えるときは両方とテストを）。どれも、元の数が足りるときだけ見る。 */
export const INSIGHT_THRESHOLDS = {
  /** 閲覧が前の期間より3割以上減った（前の期間を全部数えていて、前が 30 人以上）。 */
  viewsDrop: 0.3,
  /** カードの表示（一覧・カテゴリ・トップ・記事・ほかの体験の和）が 100 回以上あって、クリック率が 2% 未満。 */
  cardImpressions: 100,
  cardCtr: 0.02,
  /** 検索の表示が 100 回以上あって、クリック率が 1% 未満。 */
  searchImpressions: 100,
  searchCtr: 0.01,
  /** 10秒未満で離れた人が 6割以上（閲覧 30 人以上）。 */
  bounce: 0.6,
  /** 料金の節まで読んだ人が 3割未満（閲覧 30 人以上）。 */
  priceReach: 0.3,
  /** 選ばれた日の3割以上が、選んだときに開催なし・満席（選ばれた日 30 以上）。 */
  unavailablePicks: 0.3,
  /** 日程を開いた人のうち日付を選んだ人が 3割未満（日程の確認 30 人以上）。 */
  pickRate: 0.3,
  /** 日付を選んだ（合計を見た）人のうち支払いへ進んだ人が 2割未満（日付の選択 30 人以上。分母は人数）。 */
  proceed: 0.2,
  /** 支払いへ進んだ人のうち予約が 25% 未満（支払いへ 30 人以上）。 */
  completion: 0.25,
} as const;
/** 開催の無い日・満席の日に選ばれた日として書く、1日の人数の下限。 */
const DEMAND_MIN = 2;
/** インサイトの最大の数。 */
export const INSIGHTS_MAX = 3;

/**
 * 開催の有無（体験ページの日程と同じ読み方）。open：空きのある回がある。full：回はあるがどれも満席。none：回が無い。
 * unknown：回はあるが、満席以外の理由で受け付けていない（締め切り・Google の同期の失敗・手で閉じた など）。印を付けない。
 */
export type DayState = "open" | "full" | "none" | "unknown";

/**
 * 検索（Search Console、#950）の数。自前の計測の状態（数え始める前か）に関係なく、期間と体験に合わせて読む（過去の分もあるので）。
 * `connected: true` は、出せる数があるとき：取り込めている（`connected`）、または止まっている・つながりが切れたが前に取り込んだ日がある
 * （`stalled`・`disconnected`。#950「隠さない」：最後に取り込んだ日を添えて出す）。
 */
export type AnalyticsSearchInput =
  | {
    readonly connected: true;
    readonly status: "connected" | "stalled" | "disconnected";
    /** GSC に数のある最後の日（画面の「〜11月30日まで」）。 */
    readonly dataThrough: string | null;
    readonly totals: SearchNumbers;
    readonly byProduct: ReadonlyMap<string, SearchNumbers>;
    /** 主な検索語（クリック・表示の多い順に最大10。表示 5 以上のものだけ。#950）。 */
    readonly topQueries: readonly (SearchNumbers & { readonly query: string })[];
  }
  | { readonly connected: false };
interface SearchNumbers {
  readonly impressions: number;
  readonly clicks: number;
  /** 平均の掲載順位（表示 30 未満なら null。#950）。 */
  readonly position?: number | null;
}

/** #950 の要約（`loadHostSearchSummary`）を、画面の検索の数に。読めない・つながったことが無い（前に取り込んだ日も無い）なら、つながっていない。 */
export function analyticsSearchInput(summary: HostSearchSummary | null): AnalyticsSearchInput {
  if (!summary) return { connected: false };
  const { status, dataThrough } = summary.connection;
  if (status !== "CONNECTED" && dataThrough === null) return { connected: false };
  const numbers = (totals: { readonly impressions: number; readonly clicks: number; readonly position: number | null }): SearchNumbers =>
    ({ impressions: totals.impressions, clicks: totals.clicks, position: totals.position });
  return {
    connected: true,
    status: status === "CONNECTED" ? "connected" : status === "FAILED" ? "stalled" : "disconnected",
    dataThrough,
    totals: numbers(summary.totals),
    byProduct: new Map(summary.products.map((product) => [product.productId, numbers(product)])),
    topQueries: summary.topQueries.map((query) => ({ query: query.query, ...numbers(query) })),
  };
}

export interface InsightLinks {
  /** カレンダー（体験を渡せば、その体験で開く）。 */
  readonly calendar: (productId: string | null) => string;
  readonly experiences: string;
  readonly experience: (productId: string) => string;
  readonly price: (productId: string) => string;
  readonly shareLinks: string;
}

/** インサイト1つ：事実（数）→ 読み取り（言い切らない）→ 見てみる先。 */
export interface AnalyticsInsight {
  readonly key: InsightKey;
  readonly fact: string;
  readonly reading: string;
  readonly link: { readonly label: string; readonly href: string } | null;
}
export type InsightKey = "views_drop" | "card_ctr" | "search_ctr" | "bounce" | "price_reach" | "pick_rate" | "unavailable_picks" | "proceed" | "completion";

export interface DemandDay {
  readonly date: string;
  readonly day: number;
  /** 期間に、その日を選んだ人数の和。 */
  readonly count: number;
  /** 0（なし）〜4（いちばん多い）。 */
  readonly level: 0 | 1 | 2 | 3 | 4;
  /** 開催の有無（今日から 90 日、開催枠の正本）。過ぎた日・分からない日は null。 */
  readonly state: Exclude<DayState, "unknown"> | null;
  readonly past: boolean;
  readonly label: string;
}

export interface DemandMonth {
  readonly key: string;
  readonly label: string;
  /** 月曜はじまり。前の月の分は null。 */
  readonly cells: readonly (DemandDay | null)[];
}

export interface AnalyticsDemand {
  readonly total: number;
  /** 今月と来月に選ばれた人数（0 なら、暦に一言）。 */
  readonly shownTotal: number;
  readonly months: readonly DemandMonth[];
  /** 「開催の無い日に選ばれた日：12月6日（土）・12月13日（土）」「満席の日に選ばれた日：…」の行。無ければ空。 */
  readonly unmet: readonly string[];
  /** スマホ：曜日の上位3つ（人数と、そのうち選んだときに開催なし・満席だった人数）。 */
  readonly weekdays: readonly { readonly label: string; readonly count: number; readonly unavailable: number }[];
  /** 選ばれた日のうち、選んだときに開催なし・満席だった割合（選ばれた日が 30 未満なら null）。 */
  readonly unavailableShare: string | null;
  /** 一覧で日付を探した人（`date_search`、#965。ファクト）。範囲の体験が一覧で探されていなければ null。 */
  readonly listSearch: AnalyticsListSearch | null;
}

/**
 * 一覧で日付を探した人（#965）：一覧で日付を絞り込んだ人を、絞り込みにかけた体験ごとに、探したときのその日の空きと一緒に数えたもの。
 * 1回の絞り込みは体験の数だけ数えるので、体験をまたいで人数を足さない。
 */
export interface AnalyticsListSearch {
  /** 期間に一覧で日付を探した人（日ごとの人数の和）と、そのうち探した日に開催が無かった人・満席だった人。数えた体験が1つのときだけ（ほかは null）。 */
  readonly total: { readonly count: number; readonly none: number; readonly full: number } | null;
  /**
   * 「開催の無い日を一覧で探した人」「満席の日を一覧で探した人」と、その（体験, 日）：「12月6日（土）8人」。今日から、2人以上の（体験, 日）を
   * 日付の順に5つまで。無ければ空。画面は日と日のあいだで折り返す。
   */
  readonly lines: readonly { readonly label: string; readonly days: readonly string[] }[];
}

export interface AnalyticsEngagement {
  /** 写真・説明・料金・レビューまで読んだ割合。閲覧が 30 人未満なら pct は「データ不足」。 */
  readonly reads: readonly { readonly key: string; readonly label: string; readonly pct: string; readonly width: number }[];
  readonly medianDwell: string;
  readonly bounce: string;
  readonly english: string;
  readonly japanese: string;
}

/** 見つかり方（流入経路の下のファクト）：カードの表示とクリック、検索の表示とクリック。 */
export interface AnalyticsDiscovery {
  /** カード（自前の計測）。数え始める前は "not_counted"、表示が無ければ null。 */
  readonly cards: { readonly impressions: number; readonly clicks: number; readonly rate: string | null } | null | "not_counted";
  /** 検索（Search Console）。つながっていなければ null（「検索のデータはまだつながっていません」）。 */
  readonly search: {
    readonly impressions: number;
    readonly clicks: number;
    /** クリック率（表示 30 回未満なら null）。 */
    readonly rate: string | null;
    /** 平均の掲載順位（「12.3位」。表示 30 回未満なら null）。 */
    readonly position: string | null;
    /** 「〜11月30日まで」。取り込んだ日が無ければ null。 */
    readonly through: string | null;
    /** 取り込みが止まっている・つながりが切れたとき（最後に取り込んだ日までの数を出している）。 */
    readonly note: string | null;
    readonly queries: readonly { readonly query: string; readonly impressions: number; readonly clicks: number }[];
  } | null;
}

export interface AnalyticsInsights {
  /** 末尾の「インサイト」（最大3つ。無ければ空）。数え始める前は null。 */
  readonly insights: readonly AnalyticsInsight[] | null;
  readonly demand: AnalyticsDemand | null;
  readonly engagement: AnalyticsEngagement | null;
  readonly discovery: AnalyticsDiscovery | null;
}

const SECTIONS = [
  { key: "photos", label: "写真" },
  { key: "description", label: "説明" },
  { key: "price", label: "料金" },
  { key: "reviews", label: "レビュー" },
] as const;
const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"] as const;
const PICK = /^(\d{4}-\d{2}-\d{2}):(open|full|none)$/;
const DAY_MS = 86_400_000;

const number = (value: number) => value.toLocaleString("ja-JP");
const share = (value: number) => `${Math.round(value * 10)}割`;
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
/** 0=月 … 6=日 */
const weekdayIndex = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

interface SearchedDay { readonly count: number; readonly none: number; readonly full: number }

/** 範囲（体験の集まり）の数。 */
interface Aggregate {
  readonly views: number;
  readonly previousViews: number;
  readonly dates: number;
  readonly picks: number;
  readonly checkouts: number;
  readonly bookings: number;
  readonly sections: Readonly<Record<string, number>>;
  readonly dwell: Readonly<Record<string, number>>;
  readonly impressions: number;
  readonly clicks: number;
  readonly pickResults: Readonly<Record<"open" | "full" | "none", number>>;
  /** 選ばれた日 → 人数・結果。 */
  readonly picked: ReadonlyMap<string, { readonly count: number; readonly unavailable: number }>;
  /** 体験 → 選ばれた日 → 人数（開催の有無は体験ごとに照らす）。 */
  readonly pickedByProduct: ReadonlyMap<string, ReadonlyMap<string, number>>;
  /** 体験 → 一覧で探された日 → 人数と、そのうち探したときに開催なし・満席だった人数（#965）。 */
  readonly searched: ReadonlyMap<string, ReadonlyMap<string, SearchedDay>>;
  readonly english: number;
  readonly japanese: number;
}

function aggregate(data: HostAnalyticsData, inScope: (productId: string) => boolean): Aggregate {
  const total = (event: string, period: "current" | "previous") =>
    data.metrics.reduce((sum, row) => row.period === period && row.source === "all" && row.event === event && inScope(row.productId) ? sum + row.visitors : sum, 0);
  const sections: Record<string, number> = {};
  const dwell: Record<string, number> = {};
  const pickResults = { open: 0, full: 0, none: 0 };
  const picked = new Map<string, { count: number; unavailable: number }>();
  const pickedByProduct = new Map<string, Map<string, number>>();
  const searched = new Map<string, Map<string, SearchedDay>>();
  let impressions = 0;
  let clicks = 0;
  for (const row of data.details) {
    if (!inScope(row.productId)) continue;
    if (row.event === "section") sections[row.detail] = (sections[row.detail] ?? 0) + row.visitors;
    else if (row.event === "dwell") dwell[row.detail] = (dwell[row.detail] ?? 0) + row.visitors;
    // カードの表示・クリックは回数（events）：画面は「表示 N回・クリック N」と書き、クリック率もこの回数で割る（人数で割ると、
    // 同じタブで5回表示・1回クリックが「表示1回・100%」になる）。節・見ていた時間・選ばれた日は人数（visitors）のまま。
    else if (row.event === "impression") impressions += row.events;
    else if (row.event === "card_click") clicks += row.events;
    else if (row.event === "date_pick") {
      const match = PICK.exec(row.detail);
      if (!match) continue;
      const [, date, result] = match as unknown as [string, string, "open" | "full" | "none"];
      pickResults[result] += row.visitors;
      const entry = picked.get(date) ?? { count: 0, unavailable: 0 };
      picked.set(date, { count: entry.count + row.visitors, unavailable: entry.unavailable + (result === "open" ? 0 : row.visitors) });
      const product = pickedByProduct.get(row.productId) ?? pickedByProduct.set(row.productId, new Map()).get(row.productId)!;
      product.set(date, (product.get(date) ?? 0) + row.visitors);
    } else if (row.event === "date_search") {
      // 一覧で探された日（#965）：探したときの空き（開催なし・満席）は、記録した区切りのまま（いまの開催では照らし直さない）。
      const match = PICK.exec(row.detail);
      if (!match) continue;
      const [, date, result] = match as unknown as [string, string, "open" | "full" | "none"];
      const product = searched.get(row.productId) ?? searched.set(row.productId, new Map()).get(row.productId)!;
      const entry = product.get(date) ?? { count: 0, none: 0, full: 0 };
      product.set(date, { count: entry.count + row.visitors, none: entry.none + (result === "none" ? row.visitors : 0), full: entry.full + (result === "full" ? row.visitors : 0) });
    }
  }
  const locale = (code: "en" | "ja") => data.locales.reduce((sum, row) => row.locale === code && inScope(row.productId) ? sum + row.visitors : sum, 0);
  return {
    views: total("view", "current"), previousViews: total("view", "previous"), dates: total("dates_open", "current"), picks: total("date_pick", "current"),
    checkouts: total("checkout_start", "current"),
    bookings: data.bookings.reduce((sum, row) => row.period === "current" && row.counted && inScope(row.productId) ? sum + row.bookings : sum, 0),
    sections, dwell, impressions, clicks, pickResults, picked, pickedByProduct, searched, english: locale("en"), japanese: locale("ja"),
  };
}

/** 見ていた時間の中央値の幅（10・30・60・180秒を越えた人の割合から）。閲覧が 30 人未満なら「データ不足」。 */
export function medianDwellText(views: number, dwell: Readonly<Record<string, number>>): string {
  if (views < ANALYTICS_MIN_BASE) return ANALYTICS_DATA_SHORT;
  const over = (seconds: "10" | "30" | "60" | "180") => (dwell[seconds] ?? 0) / views >= 0.5;
  if (!over("10")) return "10秒未満";
  if (!over("30")) return "10〜30秒";
  if (!over("60")) return "30秒〜1分";
  if (!over("180")) return "1〜3分";
  return "3分以上";
}

/** 体験ごとの開催の有無（分からない・読んでいない体験は null）。今日から 90 日の外も null。 */
type StateOf = (productId: string, date: string) => Exclude<DayState, "unknown"> | null;

function demandOf(agg: Aggregate, input: { today: string; scopeIds: readonly string[]; publicIds: readonly string[]; stateOf: StateOf; titleOf: (productId: string) => string | null; showTitles: boolean }): AnalyticsDemand {
  const total = [...agg.picked.values()].reduce((sum, entry) => sum + entry.count, 0);
  const firstOfMonth = `${input.today.slice(0, 7)}-01`;
  const monthStarts = [firstOfMonth, addMonth(firstOfMonth)];
  const lastShown = addDays(addMonth(monthStarts[1]!), -1);
  const shownEntries = [...agg.picked.entries()].filter(([date]) => date >= firstOfMonth && date <= lastShown);
  const shownMax = Math.max(0, ...shownEntries.map(([, entry]) => entry.count));
  const shownTotal = shownEntries.reduce((sum, [, entry]) => sum + entry.count, 0);
  const level = (count: number): DemandDay["level"] => (count <= 0 || shownMax <= 0 ? 0 : (Math.max(1, Math.ceil((count / shownMax) * 4)) as DemandDay["level"]));
  // 日の印：その日を選ばれた体験それぞれの開催で決めてから合わせる（ほかの体験の開催で、選ばれた体験の不足を隠さない）。
  // 選ばれていない日は、範囲の公開中の体験みなで（開催の有無は選ばれた日のある体験しか読まないので、分からない体験があれば印なし）。
  // どれかに空きがあれば開催あり、分からない体験があれば印なし、どれかが満席なら満席、みな回が無ければ開催なし。
  const dayState = (date: string): Exclude<DayState, "unknown"> | null => {
    const picked = input.scopeIds.filter((productId) => (agg.pickedByProduct.get(productId)?.get(date) ?? 0) > 0);
    const states = (picked.length ? picked : input.publicIds).map((productId) => input.stateOf(productId, date));
    if (states.includes("open")) return "open";
    if (!states.length || states.includes(null)) return null;
    return states.includes("full") ? "full" : "none";
  };
  const months: DemandMonth[] = monthStarts.map((start) => {
    const days: DemandDay[] = [];
    for (let date = start; date.slice(0, 7) === start.slice(0, 7); date = addDays(date, 1)) {
      const count = agg.picked.get(date)?.count ?? 0;
      const past = date < input.today;
      const state = past ? null : dayState(date);
      const stateText = state === "none" ? "・開催なし" : state === "full" ? "・満席" : "";
      days.push({ date, day: Number(date.slice(8)), count, level: level(count), state, past, label: `${japaneseDay(date)}（${WEEKDAYS[weekdayIndex(date)]}）：${number(count)}人${stateText}` });
    }
    return { key: start.slice(0, 7), label: `${Number(start.slice(5, 7))}月`, cells: [...Array.from({ length: weekdayIndex(start) }, () => null), ...days] };
  });
  // 開催の無い日・満席の日に選ばれた日（事実）：（体験, 日）ごとに、その体験の開催で決める。今日から 90 日、DEMAND_MIN 人以上が選んだ日。
  // 暦で選べるのは空きのある日だけなので、今の計測ではほとんど出ない（docs/host-analytics.md）。無ければ何も出さない。
  const unmet = input.scopeIds.flatMap((productId) => [...(agg.pickedByProduct.get(productId) ?? new Map<string, number>()).entries()]
    .filter(([date, count]) => date >= input.today && count >= DEMAND_MIN)
    .map(([date]) => ({ date, productId, state: input.stateOf(productId, date) }))
    .filter((entry) => entry.state === "none" || entry.state === "full"))
    .sort((a, b) => a.date.localeCompare(b.date) || a.productId.localeCompare(b.productId));
  const list = (state: DayState) => unmet.filter((entry) => entry.state === state).slice(0, 5)
    .map((entry) => {
      const title = input.showTitles ? input.titleOf(entry.productId) : null;
      return `${japaneseDay(entry.date)}（${WEEKDAYS[weekdayIndex(entry.date)]}${title ? `・${title}` : ""}）`;
    }).join("・");
  const unmetLines = [list("none") && `開催の無い日に選ばれた日：${list("none")}`, list("full") && `満席の日に選ばれた日：${list("full")}`].filter((line): line is string => Boolean(line));
  const byDay = Array.from({ length: 7 }, () => ({ count: 0, unavailable: 0 }));
  for (const [date, entry] of agg.picked) {
    const day = byDay[weekdayIndex(date)]!;
    day.count += entry.count;
    day.unavailable += entry.unavailable;
  }
  const weekdays = byDay
    .map((entry, index) => ({ label: `${WEEKDAYS[index]}曜`, count: entry.count, unavailable: entry.unavailable }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
  // 選ばれた日のうち、選んだときに開催なし・満席だった割合（選ばれた日が 30 未満なら出さない）
  const pickTotal = agg.pickResults.open + agg.pickResults.full + agg.pickResults.none;
  const unavailableShare = pickTotal >= ANALYTICS_MIN_BASE ? rateText((agg.pickResults.full + agg.pickResults.none) / pickTotal) : null;
  return { total, shownTotal, months, unmet: unmetLines, weekdays, unavailableShare, listSearch: listSearchOf(agg, input) };
}

/** 一覧で日付を探した人（#965、ファクト）。体験をまたいで人数を足さない（1回の絞り込みは体験の数だけ数える）。 */
function listSearchOf(agg: Aggregate, input: { today: string; titleOf: (productId: string) => string | null }): AnalyticsListSearch | null {
  const products = [...agg.searched.entries()];
  if (!products.length) return null;
  const only = products.length === 1 ? products[0]![1] : null;
  const total = only ? [...only.values()].reduce((sum, day) => ({ count: sum.count + day.count, none: sum.none + day.none, full: sum.full + day.full }), { count: 0, none: 0, full: 0 }) : null;
  const days = products.flatMap(([productId, byDate]) => [...byDate.entries()].filter(([date]) => date >= input.today).map(([date, day]) => ({ productId, date, day })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.productId.localeCompare(b.productId));
  const list = (kind: "none" | "full") => days.filter((entry) => entry.day[kind] >= DEMAND_MIN).slice(0, 5)
    .map((entry) => {
      const title = products.length >= 2 ? input.titleOf(entry.productId) : null;
      return `${japaneseDay(entry.date)}（${WEEKDAYS[weekdayIndex(entry.date)]}${title ? `・${title}` : ""}）${number(entry.day[kind])}人`;
    });
  const lines = [{ label: "開催の無い日を一覧で探した人", days: list("none") }, { label: "満席の日を一覧で探した人", days: list("full") }].filter((line) => line.days.length > 0);
  return { total, lines };
}

function addMonth(firstOfMonth: string): string {
  const year = Number(firstOfMonth.slice(0, 4));
  const month = Number(firstOfMonth.slice(5, 7));
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

function engagementOf(agg: Aggregate): AnalyticsEngagement {
  const base = agg.views >= ANALYTICS_MIN_BASE;
  const pct = (value: number) => (base ? Math.min(1, value / agg.views) : null);
  const localeTotal = agg.english + agg.japanese;
  const localeShare = (value: number) => (localeTotal >= ANALYTICS_MIN_BASE ? rateText(value / localeTotal) : ANALYTICS_DATA_SHORT);
  return {
    reads: SECTIONS.map((section) => {
      const value = pct(agg.sections[section.key] ?? 0);
      return { key: section.key, label: section.label, pct: rateText(value), width: value === null ? 0 : Math.round(value * 1000) / 10 };
    }),
    medianDwell: medianDwellText(agg.views, agg.dwell),
    bounce: rateText(base ? Math.max(0, 1 - (agg.dwell["10"] ?? 0) / agg.views) : null),
    english: localeShare(agg.english),
    japanese: localeShare(agg.japanese),
  };
}

/** ファネルの段ごとの、インサイトの順（いちばん下がる段に関わるものを先に）。 */
const STEP_OF: Readonly<Record<InsightKey, string>> = {
  views_drop: "view", card_ctr: "view", search_ctr: "view",
  bounce: "dates_open", price_reach: "dates_open",
  pick_rate: "date_pick", unavailable_picks: "date_pick",
  proceed: "checkout_start", completion: "booking",
};
const STEP_ORDER = ["view", "dates_open", "date_pick", "checkout_start", "booking"] as const;

/**
 * インサイト（NIHO の読み取り）：目安を越え、元の数が足りるものだけ。事実（数）→ 読み取り（言い切らない）→ 見てみる先。
 * いちばん下がる段に関わるものを先に、ファネルの順に最大3つ。判定（良好・要改善）は付けない。
 */
function insightsOf(agg: Aggregate, input: { comparable: boolean; days: number; search: SearchNumbers | null; links: InsightLinks; productId: string | null; worstStep: string | null }): AnalyticsInsight[] {
  const t = INSIGHT_THRESHOLDS;
  const { links } = input;
  const experience = input.productId ? links.experience(input.productId) : links.experiences;
  const price = input.productId ? links.price(input.productId) : links.experiences;
  const calendar = links.calendar(input.productId);
  const found: AnalyticsInsight[] = [];
  const add = (key: InsightKey, fact: string, reading: string, link: AnalyticsInsight["link"]) => found.push({ key, fact, reading, link });

  // 見つかり方
  if (input.comparable && agg.previousViews >= ANALYTICS_MIN_BASE) {
    const change = (agg.views - agg.previousViews) / agg.previousViews;
    if (change <= -t.viewsDrop) add("views_drop", `閲覧が前の${input.days}日より ${Math.abs(Math.round(change * 100))}% 減りました。`, "見つけてもらう入口（共有リンクなど）を増やすと、変わるかもしれません。", { label: "共有リンクを見てみる", href: links.shareLinks });
  }
  if (agg.impressions >= t.cardImpressions && agg.clicks / agg.impressions < t.cardCtr) {
    add("card_ctr", `カードの表示 ${number(agg.impressions)}回のうち、クリックは ${rateText(agg.clicks / agg.impressions)}でした。`, "一覧での写真やタイトルが、ほかの体験に埋もれているのかもしれません。", { label: "体験ページを見てみる", href: experience });
  }
  if (input.search && input.search.impressions >= t.searchImpressions && input.search.clicks / input.search.impressions < t.searchCtr) {
    add("search_ctr", `検索での表示 ${number(input.search.impressions)}回のうち、クリックは ${rateText(input.search.clicks / input.search.impressions)}でした。`, "検索結果に出るタイトルや説明で、内容が伝わりにくいのかもしれません。", { label: "体験ページを見てみる", href: experience });
  }
  // 体験ページ（その区切りの数が届いているときだけ読む：無いのを「全員がすぐ離れた」とは読まない）
  if (agg.views >= ANALYTICS_MIN_BASE && Object.keys(agg.dwell).length) {
    const bounce = Math.max(0, 1 - (agg.dwell["10"] ?? 0) / agg.views);
    if (bounce >= t.bounce) add("bounce", `10秒未満で離れた人が ${rateText(bounce)}でした。`, "最初に目に入る写真や見出しで、どんな体験か伝わりにくいのかもしれません。", { label: "体験ページを見てみる", href: experience });
  }
  if (agg.views >= ANALYTICS_MIN_BASE && Object.keys(agg.sections).length) {
    const reach = Math.min(1, (agg.sections.price ?? 0) / agg.views);
    if (reach < t.priceReach) add("price_reach", `料金の節まで読んだ人は ${rateText(reach)}でした。`, "説明の途中で離れる人もいるのかもしれません。", { label: "体験ページを見てみる", href: experience });
  }
  // 日程
  const pickRate = rateOf(agg.picks, agg.dates);
  if (pickRate !== null && pickRate < t.pickRate) add("pick_rate", `日程を開いた人のうち、日付を選んだのは ${rateText(pickRate)}でした。`, "合う日が見つからなかった人もいるのかもしれません。", { label: "カレンダーを見てみる", href: calendar });
  const pickTotal = agg.pickResults.open + agg.pickResults.full + agg.pickResults.none;
  if (pickTotal >= ANALYTICS_MIN_BASE) {
    const unavailable = (agg.pickResults.full + agg.pickResults.none) / pickTotal;
    if (unavailable >= t.unavailablePicks) add("unavailable_picks", `選ばれた日の${share(unavailable)}が、選んだときに開催なし・満席の日でした。`, "よく選ばれる日に、開催を足せる余地があるのかもしれません。", { label: "カレンダーを見てみる", href: calendar });
  }
  // 金額（分母は人数）
  const proceed = rateOf(agg.checkouts, agg.picks);
  if (proceed !== null && proceed < t.proceed) add("proceed", `日付を選んだ人のうち、支払いへ進んだのは ${rateText(proceed)}でした。`, "合計の金額を見て、考え直す人もいるのかもしれません。", { label: "料金を見てみる", href: price });
  const completion = rateOf(agg.bookings, agg.checkouts);
  if (completion !== null && completion < t.completion) add("completion", `支払いへ進んだ ${number(agg.checkouts)}人のうち、予約は ${number(agg.bookings)}件（${rateText(completion)}）でした。`, "支払いの画面で、金額や条件を見て迷う人もいるのかもしれません。", { label: "料金を見てみる", href: price });

  const rank = (insight: AnalyticsInsight) => (STEP_OF[insight.key] === input.worstStep ? -1 : STEP_ORDER.indexOf(STEP_OF[insight.key] as (typeof STEP_ORDER)[number]));
  return found.map((insight, index) => ({ insight, index })).sort((a, b) => rank(a.insight) - rank(b.insight) || a.index - b.index).map(({ insight }) => insight).slice(0, INSIGHTS_MAX);
}

/** 検索の数（ファクト）：判定・目安・色なし。データの遅れ（最後に取り込んだ日）を添える。 */
function searchFacts(input: AnalyticsSearchInput, search: SearchNumbers | null): AnalyticsDiscovery["search"] {
  if (!input.connected || !search) return null;
  const enough = search.impressions >= ANALYTICS_MIN_BASE;
  return {
    impressions: search.impressions,
    clicks: search.clicks,
    rate: enough ? rateText(search.clicks / search.impressions) : null,
    position: enough && search.position !== null && search.position !== undefined ? `${search.position.toFixed(1)}位` : null,
    through: input.dataThrough ? `〜${japaneseDay(input.dataThrough)}まで` : null,
    note: input.status === "stalled" ? "取り込みが止まっています（最後に取り込んだ日までの数です）" : input.status === "disconnected" ? "いまはつながっていません（最後に取り込んだ日までの数です）" : null,
    queries: input.topQueries.map((query) => ({ query: query.query, impressions: query.impressions, clicks: query.clicks })),
  };
}

/** 範囲の検索の数：すべての体験なら合計、1つの体験ならその体験（読むときに体験で絞っているので、どちらも合う）。 */
function searchFor(input: AnalyticsSearchInput, selectedId: string | null): SearchNumbers | null {
  if (!input.connected) return null;
  return selectedId === null ? input.totals : input.byProduct.get(selectedId) ?? { impressions: 0, clicks: 0, position: null };
}

function discoveryOf(agg: Aggregate, input: AnalyticsSearchInput, search: SearchNumbers | null): AnalyticsDiscovery {
  return {
    cards: agg.impressions > 0 ? { impressions: agg.impressions, clicks: agg.clicks, rate: rateOf(agg.clicks, agg.impressions) === null ? null : rateText(rateOf(agg.clicks, agg.impressions)) } : null,
    search: searchFacts(input, search),
  };
}

export function analyticsInsights(data: HostAnalyticsData, view: AnalyticsView, input: {
  readonly today: string;
  /** 体験 → 日 → 開催の有無（今日から 90 日。回の無い日は入っていない＝開催なし）。無い体験は分からない。 */
  readonly availability: ReadonlyMap<string, ReadonlyMap<string, DayState>>;
  readonly search: AnalyticsSearchInput;
  readonly links: InsightLinks;
}): AnalyticsInsights {
  const selectedId = view.selected?.id ?? null;
  // 数え始める前：自前の計測の節は「まだ数えていません」、インサイトも出さない（開催も読まない）。
  // 検索（Search Console）は自前の計測と関係なく過去の分もあるので、数え始める前でも出す（#950）
  if (view.counting.kind === "none") {
    return { insights: null, demand: null, engagement: null, discovery: { cards: "not_counted", search: searchFacts(input.search, searchFor(input.search, selectedId)) } };
  }
  // 1つの体験へ：選んだ体験、または公開中の体験が1つだけのとき
  const shareable = view.experiences.filter((experience) => experience.shareable);
  const focusId = selectedId ?? (shareable.length === 1 ? shareable[0]!.id : null);
  const scopeIds = selectedId ? [selectedId] : view.experiences.map((experience) => experience.id);
  const inScope = (productId: string) => selectedId === null || productId === selectedId;
  const agg = aggregate(data, inScope);
  const search = searchFor(input.search, selectedId);
  const worst = view.funnel.find((step) => step.worst)?.key ?? null;
  const insights = insightsOf(agg, { comparable: view.previousCounting.kind === "full", days: view.period.days, search, links: input.links, productId: focusId, worstStep: worst });

  // 日程の需要：開催の有無は（体験, 日）ごとに、その体験の開催で決める（回の無い日は開催なし、分からない回の日は印なし）
  const lastKnown = addDays(input.today, 89);
  const stateOf: StateOf = (productId, date) => {
    const days = input.availability.get(productId);
    if (!days || date < input.today || date > lastKnown) return null;
    const state = days.get(date) ?? "none";
    return state === "unknown" ? null : state;
  };
  const titles = new Map(view.experiences.map((experience) => [experience.id, experience.title]));
  const known = scopeIds.filter((productId) => input.availability.has(productId));
  const publicIds = scopeIds.filter((productId) => view.experiences.find((experience) => experience.id === productId)?.shareable);
  const demand = demandOf(agg, { today: input.today, scopeIds, publicIds, stateOf, titleOf: (productId) => titles.get(productId) ?? null, showTitles: selectedId === null && known.length >= 2 });

  return { insights, demand, engagement: engagementOf(agg), discovery: discoveryOf(agg, input.search, search) };
}
