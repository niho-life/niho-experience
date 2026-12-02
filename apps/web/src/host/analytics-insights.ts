import type { HostAnalyticsData } from "@niho-experience/experience-store";
import { ANALYTICS_DATA_SHORT, ANALYTICS_MIN_BASE, ANALYTICS_NOT_COUNTED, japaneseDay, rateOf, rateText, type AnalyticsView } from "./analytics";

/*
 * 分析タブのヒント・診断・日程の需要・エンゲージメント（#947、Epic #944 の3本目、docs/host-analytics.md「診断（#947）」）。
 * `analyticsView`（#946）と同じ数（store の `read`）から作る純粋な関数。判定は控えめに：元の数が少なければ言わない（データ不足）。
 * ほかのホストとは比べない（目安は、このホストの数だけで決める固定の値）。
 *
 * 少ない数の決まり（#946 と同じ）：体験・期間の合計は正確に、割合は元が 30 人未満なら出さない、数え始める前は「まだ数えていません」。
 * 検索（Search Console、#950）は Google の表示・クリックの回数（人ではない）なので、#950 と同じく回数をそのまま出し、クリック率は表示 30 回以上のときだけ。
 */

export type LensKey = "awareness" | "appeal" | "schedule" | "price";
export type LensStatus = "good" | "improve" | "short";
export const LENS_STATUS_LABELS: Readonly<Record<LensStatus, string>> = { good: "良好", improve: "要改善", short: ANALYTICS_DATA_SHORT };

/** 判定の目安（docs/host-analytics.md に同じ表。変えるときは両方とテストを）。 */
export const LENS_THRESHOLDS = {
  /** 認知：前の期間より閲覧が3割以上減った（前の期間を全部数えていて、前が 30 人以上のとき）。 */
  viewsDrop: 0.3,
  /** 認知：カードの表示（一覧・カテゴリ・トップ・記事・ほかの体験の和）が 100 回以上あって、クリック率が 2% 未満。 */
  listImpressions: 100,
  listCtr: 0.02,
  /** 認知：検索の表示が 100 回以上あって、クリック率が 1% 未満。 */
  searchImpressions: 100,
  searchCtr: 0.01,
  /** 魅力：10秒未満で離れた人が 6割以上、または料金まで読んだ人が 3割未満。 */
  bounce: 0.6,
  priceReach: 0.3,
  /** 日程：選ばれた日の3割以上が開催なし・満席、または日程を開いた人のうち日付を選んだ人が 3割未満。 */
  unavailablePicks: 0.3,
  pickRate: 0.3,
  /** 金額：支払いへ進んだ人のうち予約が 25% 未満、または日付を選んだ（合計を見た）人のうち支払いへ進んだ人が 2割未満。 */
  completion: 0.25,
  proceed: 0.2,
  /** ヒント：いちばん下がる段で 3割以上が離れているときだけ。 */
  hintDrop: 0.3,
  /** 日程の需要：この人数以上が選んだ、開催なし・満席の日を「需要あり」と書く。 */
  demand: 2,
} as const;

/**
 * 開催の有無（体験ページの日程と同じ読み方）。open：空きのある回がある。full：回はあるがどれも満席。none：回が無い。
 * unknown：回はあるが、満席以外の理由で受け付けていない（締め切り・Google の同期の失敗・手で閉じた など）。印を付けない。
 */
export type DayState = "open" | "full" | "none" | "unknown";

export type AnalyticsSearchInput =
  | { readonly connected: true; readonly totals: SearchNumbers; readonly byProduct: ReadonlyMap<string, SearchNumbers> }
  | { readonly connected: false };
interface SearchNumbers { readonly impressions: number; readonly clicks: number }

export interface InsightLinks {
  /** カレンダー（体験を渡せば、その体験で開く）。 */
  readonly calendar: (productId: string | null) => string;
  readonly experiences: string;
  readonly experience: (productId: string) => string;
  readonly price: (productId: string) => string;
  readonly shareLinks: string;
  readonly demand: string;
}

export interface AnalyticsLens {
  readonly key: LensKey;
  readonly title: string;
  readonly status: LensStatus;
  readonly statusLabel: string;
  /** 判定の元になった数（短い事実）。 */
  readonly evidence: string;
  readonly action: { readonly label: string; readonly href: string };
}

export interface AnalyticsHint {
  readonly title: string;
  /** その理由として数が示すもの1つ（無ければ null）。 */
  readonly fact: string | null;
  readonly action: { readonly label: string; readonly href: string };
  readonly secondary: { readonly label: string; readonly href: string } | null;
}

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
  /** 「開催なしで需要あり：12月6日（土）・12月13日（土）」「満席で需要あり：…」の行。無ければ空。 */
  readonly unmet: readonly string[];
  /** スマホ：曜日の上位3つ。 */
  readonly weekdays: readonly { readonly label: string; readonly count: number; readonly note: string | null }[];
}

export interface AnalyticsEngagement {
  /** 写真・説明・料金・レビューまで読んだ割合。閲覧が 30 人未満なら pct は「データ不足」。 */
  readonly reads: readonly { readonly key: string; readonly label: string; readonly pct: string; readonly width: number }[];
  readonly medianDwell: string;
  readonly bounce: string;
  readonly english: string;
  readonly japanese: string;
}

export interface AnalyticsInsights {
  readonly hint: AnalyticsHint | null;
  readonly lenses: readonly AnalyticsLens[];
  /** 検索がつながっていないときの小さな一言。 */
  readonly searchNote: string | null;
  readonly demand: AnalyticsDemand | null;
  readonly engagement: AnalyticsEngagement | null;
  /** 体験別の一言（例：「日程 要改善」）。 */
  readonly experienceNotes: ReadonlyMap<string, { readonly text: string; readonly tone: "warn" | "moss" }>;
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
  let impressions = 0;
  let clicks = 0;
  for (const row of data.details) {
    if (!inScope(row.productId)) continue;
    if (row.event === "section") sections[row.detail] = (sections[row.detail] ?? 0) + row.visitors;
    else if (row.event === "dwell") dwell[row.detail] = (dwell[row.detail] ?? 0) + row.visitors;
    else if (row.event === "impression") impressions += row.visitors;
    else if (row.event === "card_click") clicks += row.visitors;
    else if (row.event === "date_pick") {
      const match = PICK.exec(row.detail);
      if (!match) continue;
      const [, date, result] = match as unknown as [string, string, "open" | "full" | "none"];
      pickResults[result] += row.visitors;
      const entry = picked.get(date) ?? { count: 0, unavailable: 0 };
      picked.set(date, { count: entry.count + row.visitors, unavailable: entry.unavailable + (result === "open" ? 0 : row.visitors) });
      const product = pickedByProduct.get(row.productId) ?? pickedByProduct.set(row.productId, new Map()).get(row.productId)!;
      product.set(date, (product.get(date) ?? 0) + row.visitors);
    }
  }
  const locale = (code: "en" | "ja") => data.locales.reduce((sum, row) => row.locale === code && inScope(row.productId) ? sum + row.visitors : sum, 0);
  return {
    views: total("view", "current"), previousViews: total("view", "previous"), dates: total("dates_open", "current"), picks: total("date_pick", "current"),
    checkouts: total("checkout_start", "current"),
    bookings: data.bookings.reduce((sum, row) => row.period === "current" && row.counted && inScope(row.productId) ? sum + row.bookings : sum, 0),
    sections, dwell, impressions, clicks, pickResults, picked, pickedByProduct, english: locale("en"), japanese: locale("ja"),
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

function judge(reasons: readonly boolean[], computable: boolean): LensStatus {
  if (reasons.some(Boolean)) return "improve";
  return computable ? "good" : "short";
}

function lenses(agg: Aggregate, input: { comparable: boolean; searchFor: SearchNumbers | null; links: InsightLinks; productId: string | null }): AnalyticsLens[] {
  const t = LENS_THRESHOLDS;
  const { links } = input;

  // 認知：閲覧の増減・一覧での表示とクリック率・検索の表示とクリック率
  const previousBase = input.comparable && agg.previousViews >= ANALYTICS_MIN_BASE;
  const change = previousBase ? (agg.views - agg.previousViews) / agg.previousViews : null;
  const listCtr = agg.impressions >= t.listImpressions ? agg.clicks / agg.impressions : null;
  const search = input.searchFor;
  const searchCtr = search && search.impressions >= t.searchImpressions ? search.clicks / search.impressions : null;
  const awarenessFacts = [
    change === null ? `閲覧 ${number(agg.views)}` : `閲覧 ${change >= 0 ? "+" : "−"}${Math.abs(Math.round(change * 100))}%`,
    agg.impressions ? `カードの表示 ${number(agg.impressions)}回${listCtr === null ? "" : `、クリック率 ${rateText(listCtr)}`}` : null,
    search ? `検索での表示 ${number(search.impressions)}回${search.impressions >= ANALYTICS_MIN_BASE ? `、クリック率 ${rateText(search.clicks / search.impressions)}` : ""}` : null,
  ].filter(Boolean);
  // 根拠（前の期間との比較・カードのクリック率・検索のクリック率）のどれかがあるときだけ判定する（閲覧が多いだけでは良好と言わない）
  const awareness = judge(
    [change !== null && change <= -t.viewsDrop, listCtr !== null && listCtr < t.listCtr, searchCtr !== null && searchCtr < t.searchCtr],
    change !== null || listCtr !== null || searchCtr !== null,
  );

  // 魅力：どこまで読んだか・滞在・直帰
  const readBase = agg.views >= ANALYTICS_MIN_BASE;
  const priceReach = readBase ? Math.min(1, (agg.sections.price ?? 0) / agg.views) : null;
  const bounce = readBase ? Math.max(0, 1 - (agg.dwell["10"] ?? 0) / agg.views) : null;
  const appeal = judge([bounce !== null && bounce >= t.bounce, priceReach !== null && priceReach < t.priceReach], readBase);
  const appealEvidence = !readBase
    ? `閲覧 ${number(agg.views)}。判断にはまだ少ない数です。`
    : bounce !== null && bounce >= t.bounce
      ? `10秒未満で離れた人 ${rateText(bounce)}。料金まで読んだ人 ${rateText(priceReach)}。`
      : `料金まで読んだ人 ${rateText(priceReach)}。滞在の中央値 ${medianDwellText(agg.views, agg.dwell)}。`;

  // 日程：選ばれた日のうち開催なし・満席の割合、日程を開いた人のうち日付を選んだ割合
  const pickTotal = agg.pickResults.open + agg.pickResults.full + agg.pickResults.none;
  const unavailable = pickTotal >= ANALYTICS_MIN_BASE ? (agg.pickResults.full + agg.pickResults.none) / pickTotal : null;
  const pickRate = rateOf(agg.picks, agg.dates);
  const schedule = judge([unavailable !== null && unavailable >= t.unavailablePicks, pickRate !== null && pickRate < t.pickRate], unavailable !== null || pickRate !== null);
  const busiest = busiestUnavailableWeekday(agg);
  const scheduleEvidence = unavailable !== null && unavailable >= t.unavailablePicks
    ? `選ばれた日の${share(unavailable)}が、開催なし・満席の日。${busiest ? `${busiest}に多い。` : ""}`
    : pickRate !== null
      ? `日程を開いた人のうち、日付を選んだのは ${rateText(pickRate)}。${unavailable === null ? "" : `開催なし・満席の日は ${rateText(unavailable)}。`}`
      : `日程を開いた人 ${number(agg.dates)}。判断にはまだ少ない数です。`;

  // 金額：支払いへ進んだあと・合計を見たあとの離脱
  const completion = rateOf(agg.bookings, agg.checkouts);
  // 分母は日付を選んだ人数（日ごとの数の、区切りの無い行）。選ばれた日ごとの行（人×日）では割らない
  const proceed = rateOf(agg.checkouts, agg.picks);
  const price = judge([completion !== null && completion < t.completion, proceed !== null && proceed < t.proceed], completion !== null || proceed !== null);
  const priceEvidence = completion !== null
    ? `支払いへ進んだ ${number(agg.checkouts)}人のうち、予約 ${number(agg.bookings)}件（${rateText(completion)}）。`
    : proceed !== null
      ? `日付を選んだ人のうち、支払いへ進んだのは ${rateText(proceed)}。`
      : `支払いへ進んだ人 ${number(agg.checkouts)}。判断にはまだ少ない数です。`;

  const experience = input.productId ? links.experience(input.productId) : links.experiences;
  const priceHref = input.productId ? links.price(input.productId) : links.experiences;
  const lens = (key: LensKey, title: string, status: LensStatus, evidence: string, action: AnalyticsLens["action"]): AnalyticsLens =>
    ({ key, title, status, statusLabel: LENS_STATUS_LABELS[status], evidence, action });
  return [
    lens("awareness", "認知", awareness, `${awarenessFacts.join("。")}。${awareness === "short" ? "判断にはまだ少ない数です。" : ""}`, { label: "共有リンク", href: links.shareLinks }),
    lens("appeal", "魅力", appeal, appealEvidence, { label: "体験ページ", href: experience }),
    lens("schedule", "日程", schedule, scheduleEvidence, { label: "カレンダー", href: links.calendar(input.productId) }),
    lens("price", "金額", price, priceEvidence, { label: "料金", href: priceHref }),
  ];
}

/** 開催なし・満席の日に選ばれた人の半分以上が同じ曜日なら、その曜日（「土曜」）。 */
function busiestUnavailableWeekday(agg: Aggregate): string | null {
  const byDay = Array.from({ length: 7 }, () => 0);
  let total = 0;
  for (const [date, entry] of agg.picked) {
    byDay[weekdayIndex(date)]! += entry.unavailable;
    total += entry.unavailable;
  }
  if (total < ANALYTICS_MIN_BASE) return null;
  const top = byDay.indexOf(Math.max(...byDay));
  return byDay[top]! / total >= 0.5 ? `${WEEKDAYS[top]}曜` : null;
}

const HINT_TITLES: Readonly<Record<string, (drop: string) => string>> = {
  dates_open: (drop) => `ページを見た人の${drop}が、日程を開かずに離れています`,
  date_pick: (drop) => `日程を開いた人の${drop}が、日にちを選ばずに離れています`,
  checkout_start: (drop) => `日にちを選んだ人の${drop}が、支払いへ進まずに離れています`,
  booking: (drop) => `支払いへ進んだ人の${drop}が、予約せずに離れています`,
};

/**
 * ヒントの見方と、その理由として数が示すもの1つ（段に合う事実）。ヒントは閲覧から始まるファネルの段に付くので、認知（共有リンク）は出さない。
 * 閲覧 → 日程の確認：魅力（どこまで読んだか）。日程の確認 → 日付の選択：日程。
 * 日付の選択 → 支払いへ：選ばれた日の多くが開催なし・満席なら日程、そうでなければ金額（日付を選んだあと＝合計を見たあと）。
 * 支払いへ → 予約：金額。
 * その見方が「要改善」のときだけ返す（良好・データ不足なら null：ヒントを出さない。診断と食い違わないように）。
 */
function hintReason(step: string, agg: Aggregate, lensOf: (key: LensKey) => AnalyticsLens): { lens: LensKey; fact: string } | null {
  const improve = (key: LensKey) => lensOf(key).status === "improve";
  const pickTotal = agg.pickResults.open + agg.pickResults.full + agg.pickResults.none;
  const unavailable = pickTotal >= ANALYTICS_MIN_BASE ? (agg.pickResults.full + agg.pickResults.none) / pickTotal : null;
  if (step === "dates_open") return improve("appeal") ? { lens: "appeal", fact: lensOf("appeal").evidence } : null;
  if (step === "date_pick") return improve("schedule") ? { lens: "schedule", fact: lensOf("schedule").evidence } : null;
  if (step === "checkout_start") {
    if (unavailable !== null && unavailable >= LENS_THRESHOLDS.unavailablePicks) return { lens: "schedule", fact: `選ばれた日の${share(unavailable)}が、開催なし・満席の日でした。` };
    if (!improve("price")) return null;
    const proceed = rateOf(agg.checkouts, agg.picks);
    return { lens: "price", fact: proceed === null ? lensOf("price").evidence : `日付を選んだ人のうち、支払いへ進んだのは ${rateText(proceed)}。` };
  }
  if (!improve("price")) return null;
  const completion = rateOf(agg.bookings, agg.checkouts);
  return { lens: "price", fact: completion === null ? lensOf("price").evidence : `支払いへ進んだ ${number(agg.checkouts)}人のうち、予約 ${number(agg.bookings)}件（${rateText(completion)}）。` };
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
  // 開催なし・満席で需要あり：（体験, 日）ごとに、その体験の開催で決める。今日から 90 日、LENS_THRESHOLDS.demand 人以上が選んだ日。
  // 暦で選べるのは空きのある日だけなので、今の計測ではほとんど出ない（docs/host-analytics.md）。無ければ何も出さない。
  const unmet = input.scopeIds.flatMap((productId) => [...(agg.pickedByProduct.get(productId) ?? new Map<string, number>()).entries()]
    .filter(([date, count]) => date >= input.today && count >= LENS_THRESHOLDS.demand)
    .map(([date]) => ({ date, productId, state: input.stateOf(productId, date) }))
    .filter((entry) => entry.state === "none" || entry.state === "full"))
    .sort((a, b) => a.date.localeCompare(b.date) || a.productId.localeCompare(b.productId));
  const list = (state: DayState) => unmet.filter((entry) => entry.state === state).slice(0, 5)
    .map((entry) => {
      const title = input.showTitles ? input.titleOf(entry.productId) : null;
      return `${japaneseDay(entry.date)}（${WEEKDAYS[weekdayIndex(entry.date)]}${title ? `・${title}` : ""}）`;
    }).join("・");
  const unmetLines = [list("none") && `開催なしで需要あり：${list("none")}`, list("full") && `満席で需要あり：${list("full")}`].filter((line): line is string => Boolean(line));
  const byDay = Array.from({ length: 7 }, () => ({ count: 0, unavailable: 0 }));
  for (const [date, entry] of agg.picked) {
    const day = byDay[weekdayIndex(date)]!;
    day.count += entry.count;
    day.unavailable += entry.unavailable;
  }
  const weekdays = byDay
    .map((entry, index) => ({ label: `${WEEKDAYS[index]}曜`, count: entry.count, note: entry.count >= LENS_THRESHOLDS.demand && entry.unavailable / entry.count >= 0.5 ? "開催なし・満席が多い" : null }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
  return { total, shownTotal, months, unmet: unmetLines, weekdays };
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

export function analyticsInsights(data: HostAnalyticsData, view: AnalyticsView, input: {
  readonly today: string;
  /** 体験 → 日 → 開催の有無（今日から 90 日。回の無い日は入っていない＝開催なし）。無い体験は分からない。 */
  readonly availability: ReadonlyMap<string, ReadonlyMap<string, DayState>>;
  readonly search: AnalyticsSearchInput;
  readonly links: InsightLinks;
  /** 閲覧者（VIEWER）：行き先の名前を「〜を見る」に。 */
  readonly viewer?: boolean;
}): AnalyticsInsights {
  const selectedId = view.selected?.id ?? null;
  // 1つの体験へ：選んだ体験、または公開中の体験が1つだけのとき
  const shareable = view.experiences.filter((experience) => experience.shareable);
  const focusId = selectedId ?? (shareable.length === 1 ? shareable[0]!.id : null);
  if (view.counting.kind === "none") {
    // 数え始める前：判定の字だけ（本文は空。「まだ数えていません」を2回書かない）。検索も読まない
    const short = (key: LensKey, title: string, action: AnalyticsLens["action"]): AnalyticsLens =>
      ({ key, title, status: "short", statusLabel: ANALYTICS_NOT_COUNTED, evidence: "", action });
    return {
      hint: null, searchNote: null, demand: null, engagement: null, experienceNotes: new Map(),
      lenses: [
        short("awareness", "認知", { label: "共有リンク", href: input.links.shareLinks }),
        short("appeal", "魅力", { label: "体験ページ", href: focusId ? input.links.experience(focusId) : input.links.experiences }),
        short("schedule", "日程", { label: "カレンダー", href: input.links.calendar(focusId) }),
        short("price", "金額", { label: "料金", href: focusId ? input.links.price(focusId) : input.links.experiences }),
      ],
    };
  }
  const searchNote = input.search.connected ? null : "検索のデータはまだつながっていません";
  const scopeIds = selectedId ? [selectedId] : view.experiences.map((experience) => experience.id);
  const inScope = (productId: string) => selectedId === null || productId === selectedId;
  const agg = aggregate(data, inScope);
  const comparable = view.previousCounting.kind === "full";
  const searchFor = (productId: string | null): SearchNumbers | null =>
    !input.search.connected ? null : productId === null ? input.search.totals : input.search.byProduct.get(productId) ?? { impressions: 0, clicks: 0 };
  const all = lenses(agg, { comparable, searchFor: searchFor(selectedId), links: input.links, productId: focusId });

  // ヒント：いちばん下がる段と、その理由の見方が「要改善」のときだけ、事実1つと次の一手1つ
  const worst = view.funnel.find((step) => step.worst);
  const title = worst ? HINT_TITLES[worst.key] : undefined;
  let hint: AnalyticsHint | null = null;
  const reason = worst && title && worst.rate !== null && 1 - worst.rate >= LENS_THRESHOLDS.hintDrop
    ? hintReason(worst.key, agg, (key) => all.find((entry) => entry.key === key)!)
    : null;
  if (worst && title && worst.rate !== null && reason) {
    const drop = 1 - worst.rate >= 0.95 ? "ほとんど" : share(1 - worst.rate);
    const viewer = input.viewer === true;
    const actions: Record<LensKey, AnalyticsHint["action"]> = {
      schedule: { label: viewer ? "カレンダーを見る" : "カレンダーで開催を足す", href: input.links.calendar(focusId) },
      appeal: { label: viewer ? "体験ページを見る" : "体験ページを見直す", href: focusId ? input.links.experience(focusId) : input.links.experiences },
      price: { label: viewer ? "料金を見る" : "料金を見直す", href: focusId ? input.links.price(focusId) : input.links.experiences },
      awareness: { label: "共有リンク", href: input.links.shareLinks },
    };
    hint = {
      title: title(drop),
      fact: reason.fact,
      action: actions[reason.lens],
      secondary: reason.lens === "schedule" && agg.picked.size ? { label: "選ばれた日を見る", href: input.links.demand } : null,
    };
  }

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

  // 体験別の一言：要改善があれば最初の1つ（認知・魅力・日程・金額の順）、判定できた2つ以上がみな良好なら「良好」（判定の根拠は診断と同じ）
  const experienceNotes = new Map<string, { text: string; tone: "warn" | "moss" }>();
  if (selectedId === null) {
    for (const experience of view.experiences) {
      const productLenses = lenses(aggregate(data, (productId) => productId === experience.id), {
        comparable, searchFor: searchFor(experience.id), links: input.links, productId: experience.id,
      });
      const improve = productLenses.find((entry) => entry.status === "improve");
      const judged = productLenses.filter((entry) => entry.status !== "short");
      if (improve) experienceNotes.set(experience.id, { text: `${improve.title} 要改善`, tone: "warn" });
      else if (judged.length >= 2) experienceNotes.set(experience.id, { text: "良好", tone: "moss" });
    }
  }

  return { hint, lenses: all, searchNote, demand, engagement: engagementOf(agg), experienceNotes };
}
