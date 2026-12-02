import type { HostAnalyticsBookingRow, HostAnalyticsData, HostAnalyticsDetailRow, HostAnalyticsLocaleRow, HostAnalyticsMetricRow, HostAnalyticsProduct, HostSearchSummary, HostShareLink, HostShareLinkCreate } from "@niho-experience/experience-store";
import type { DayState } from "../analytics-insights";
import type { MetricSource } from "@/lib/traveler-metrics/events";
import { MOCK_TODAY } from "./bookings";

/*
 * 分析タブ（#946）の合成データ（mock mode の画面と e2e だけ。実データではない）。今日は MOCK_TODAY（2026-10-21）。
 * 数え始めた日は 2026-08-01：30日は前の期間と比べられ、90日は途中から数えている表示になる。
 * 共有リンクは、この処理のメモリにだけ置く（作る・消すを画面で試せる。再起動で戻る）。
 * 診断・日程の需要（#947）：夕食は火・木・金に開催（10月30日は満席）。暦で選べるのは空きのある日だけなので、選ばれる日はほとんど開催のある日で、
 * 開催なし・満席の日は「近い日が表示のあとに埋まった・消えた」程度に少しだけ。日程を開いても日付を選ばない人が多い（日程 要改善）。
 * 金継ぎは、すぐ離れる人が多い（魅力 要改善）。
 */

export const MOCK_ANALYTICS_TODAY = MOCK_TODAY;
const COUNTING_SINCE = "2026-08-01";
/** サンプル工房（EDITOR）は、まだ数え始めていない（自前の計測の節は「まだ数えていません」、検索だけ出る：#950）。 */
const NOT_COUNTED: ReadonlySet<string> = new Set(["sample-provider-studio"]);
const DAY_MS = 86_400_000;

const PRODUCTS: Readonly<Record<string, readonly HostAnalyticsProduct[]>> = {
  "sample-provider-kitchen": [
    { id: "community-dinner", title: "鎌倉の地元の人と囲むコミュニティディナー", status: "PUBLISHED", slug: "kamakura-community-dinner" },
    // いまは非公開の下書き（前に公開していた期間の数がある）
    { id: "kintsugi", title: "鎌倉の修復師と、割れた器を金継ぎで直す", status: "DRAFT", slug: null },
    { id: "coffee", title: "鎌倉の家で、自分のコーヒーを焙煎する", status: "DRAFT", slug: null },
  ],
  "sample-provider-studio": [
    { id: "calligraphy", title: "鎌倉の書家と、自分の漢字を書く", status: "DRAFT", slug: null },
  ],
};

/** 1日あたりの閲覧（体験 × 流入、共有リンクは印）。 */
const DAILY_VIEWS: readonly { productId: string; source: MetricSource; shareLink?: string; perDay: number }[] = [
  { productId: "community-dinner", source: "niho_list", perDay: 17 },
  { productId: "community-dinner", source: "search", perDay: 7.6 },
  { productId: "community-dinner", source: "niho_article", perDay: 5.3 },
  { productId: "community-dinner", source: "instagram", perDay: 1.5 },
  { productId: "community-dinner", source: "share_link", shareLink: "igprofile7k", perDay: 3.2 },
  { productId: "community-dinner", source: "share_link", shareLink: "flyer3qr9z", perDay: 0.4 },
  { productId: "community-dinner", source: "direct", perDay: 3 },
  // 30日でそれぞれ5人未満（「少ない経路」にまとまる）
  { productId: "community-dinner", source: "line", perDay: 0.12 },
  { productId: "community-dinner", source: "x", perDay: 0.05 },
  { productId: "community-dinner", source: "tiktok", perDay: 0.04 },
  { productId: "kintsugi", source: "niho_list", perDay: 6 },
  { productId: "kintsugi", source: "search", perDay: 1.4 },
];

/** 前の段からの割合（日程の確認・日付の選択・支払いへ）。 */
const STEPS: readonly { event: HostAnalyticsMetricRow["event"]; ratio: number }[] = [
  { event: "dates_open", ratio: 0.33 },
  { event: "date_pick", ratio: 0.22 },
  { event: "checkout_start", ratio: 0.45 },
];

/** 閲覧に対する、節を読んだ人・見ていた時間を越えた人の割合、一覧での表示（閲覧あたり）とクリック率、英語のページの割合。 */
const ENGAGEMENT: Readonly<Record<string, { sections: Readonly<Record<string, number>>; dwell: Readonly<Record<string, number>>; impressionsPerView: number; ctr: number; english: number }>> = {
  "community-dinner": { sections: { photos: 0.96, description: 0.74, price: 0.55, reviews: 0.29 }, dwell: { 10: 0.72, 30: 0.6, 60: 0.53, 180: 0.2 }, impressionsPerView: 6, ctr: 0.09, english: 0.78 },
  kintsugi: { sections: { photos: 0.9, description: 0.41, price: 0.22, reviews: 0.08 }, dwell: { 10: 0.35, 30: 0.22, 60: 0.15, 180: 0.05 }, impressionsPerView: 9, ctr: 0.04, english: 0.64 },
};
/** 選ばれる日の重み（月〜日。開催のある火・木・金）。開催なし・満席の日は、下の数だけ（少し）。 */
const PICK_WEIGHTS = [0, 1, 0, 1.2, 1.6, 0, 0] as const;
const UNAVAILABLE_PICKS: Readonly<Record<string, number>> = { "2026-10-24": 1, "2026-10-31": 1, [`2026-10-30`]: 2 };
/** 一覧で日付を探した人（#965）の曜日の重み（月〜日）：一覧ではどの日も探され、土日が多い。 */
const SEARCH_WEIGHTS = [1, 0.8, 0.8, 1, 1.4, 3, 2.4] as const;
const FULL_DAY = "2026-10-30";

/** 合成の開催枠：夕食だけ公開中。火・木・金に開催、10月30日は満席、ほかは開催なし（今日から 90 日）。 */
export function mockAvailability(providerId: string, today: string = MOCK_TODAY): ReadonlyMap<string, ReadonlyMap<string, DayState>> {
  if (providerId !== "sample-provider-kitchen") return new Map();
  const days = new Map<string, DayState>();
  for (let index = 0; index < 90; index += 1) {
    const date = new Date(Date.parse(`${today}T00:00:00Z`) + index * DAY_MS).toISOString().slice(0, 10);
    const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
    days.set(date, date === FULL_DAY ? "full" : [1, 3, 4].includes(weekday) ? "open" : "none");
  }
  return new Map([["community-dinner", days]]);
}

const SEEDED_LINKS: Readonly<Record<string, readonly HostShareLink[]>> = {
  "sample-provider-kitchen": [
    { id: "igprofile7k", productId: "community-dinner", placement: "Instagram のプロフィール", locale: "en", createdAt: "2026-08-03T01:00:00.000Z" },
    { id: "flyer3qr9z", productId: "community-dinner", placement: "店頭のチラシ（QR）", locale: "ja", createdAt: "2026-09-10T03:00:00.000Z" },
  ],
};

const store = globalThis as typeof globalThis & { __nihoMockShareLinks?: Map<string, HostShareLink[]> };
function links(providerId: string): HostShareLink[] {
  store.__nihoMockShareLinks ??= new Map();
  let list = store.__nihoMockShareLinks.get(providerId);
  if (!list) {
    list = [...(SEEDED_LINKS[providerId] ?? [])];
    store.__nihoMockShareLinks.set(providerId, list);
  }
  return list;
}

const dayNumber = (day: string) => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);

/** `from`〜`to` のうち数え始めた日からの日数。 */
function countedDays(from: string, to: string): number {
  const start = Math.max(dayNumber(from), dayNumber(COUNTING_SINCE));
  return Math.max(0, dayNumber(to) - start + 1);
}

export function mockHostAnalytics(providerId: string, period: { readonly from: string; readonly to: string; readonly previousFrom: string; readonly productId?: string }): HostAnalyticsData {
  const products = PRODUCTS[providerId] ?? [];
  // store と同じ：このホストの体験を選んでいれば、その体験の数だけ。
  const ids = products.map((product) => product.id);
  const known = new Set(period.productId !== undefined && ids.includes(period.productId) ? [period.productId] : ids);
  const previousTo = new Date(Date.parse(`${period.from}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
  const metrics: HostAnalyticsMetricRow[] = [];
  const add = (row: HostAnalyticsMetricRow) => {
    if (row.visitors <= 0) return;
    const same = metrics.find((entry) => entry.period === row.period && entry.productId === row.productId && entry.source === row.source && entry.shareLink === row.shareLink && entry.event === row.event);
    if (same) metrics.splice(metrics.indexOf(same), 1, { ...same, visitors: same.visitors + row.visitors });
    else metrics.push(row);
  };
  for (const [when, days, growth] of [["current", countedDays(period.from, period.to), 1.15], ["previous", countedDays(period.previousFrom, previousTo), 1]] as const) {
    for (const entry of DAILY_VIEWS) {
      if (!known.has(entry.productId)) continue;
      let count = Math.floor(entry.perDay * days * growth);
      const shareLink = entry.shareLink ?? "";
      add({ period: when, productId: entry.productId, source: entry.source, shareLink, event: "view", visitors: count });
      add({ period: when, productId: entry.productId, source: "all", shareLink: "", event: "view", visitors: count });
      for (const step of STEPS) {
        count = Math.floor(count * step.ratio);
        if (step.event === "dates_open") add({ period: when, productId: entry.productId, source: entry.source, shareLink, event: step.event, visitors: count });
        add({ period: when, productId: entry.productId, source: "all", shareLink: "", event: step.event, visitors: count });
      }
    }
  }
  const bookings: HostAnalyticsBookingRow[] = known.has("community-dinner")
    ? [
      { period: "current", productId: "community-dinner", utm: { utmSource: "share", utmMedium: "share_link", utmContent: "igprofile7k" }, salesChannel: "SITE", counted: true, bookings: 2 },
      { period: "current", productId: "community-dinner", utm: { utmSource: "instagram", utmMedium: "social" }, salesChannel: "SITE", counted: true, bookings: 1 },
      { period: "current", productId: "community-dinner", utm: null, salesChannel: "SITE", counted: true, bookings: Math.max(1, Math.round(countedDays(period.from, period.to) / 2.5)) },
      { period: "previous", productId: "community-dinner", utm: null, salesChannel: "SITE", counted: true, bookings: Math.max(1, Math.round(countedDays(period.previousFrom, previousTo) / 4)) },
    ]
    : [];
  // 診断・日程の需要・エンゲージメント（#947）：今の期間の閲覧・日付の選択から
  const details: HostAnalyticsDetailRow[] = [];
  const locales: HostAnalyticsLocaleRow[] = [];
  const states = mockAvailability(providerId);
  for (const productId of known) {
    const shape = ENGAGEMENT[productId];
    const views = metrics.find((row) => row.period === "current" && row.source === "all" && row.event === "view" && row.productId === productId)?.visitors ?? 0;
    if (!shape || views === 0) continue;
    const people = (value: number) => ({ visitors: value, events: value });
    for (const [section, ratio] of Object.entries(shape.sections)) details.push({ productId, event: "section", detail: section, ...people(Math.floor(views * ratio)) });
    for (const [seconds, ratio] of Object.entries(shape.dwell)) details.push({ productId, event: "dwell", detail: seconds, ...people(Math.floor(views * ratio)) });
    const impressions = Math.floor(views * shape.impressionsPerView);
    // カードは回数（events）で数える：1人が何度か見る（人数は回数の3分の1ほど）
    details.push(
      { productId, event: "impression", detail: "list", visitors: Math.floor(impressions / 3), events: impressions },
      { productId, event: "card_click", detail: "list", visitors: Math.floor((impressions * shape.ctr) / 1.2), events: Math.floor(impressions * shape.ctr) },
    );
    locales.push({ productId, locale: "en", visitors: Math.round(views * shape.english) }, { productId, locale: "ja", visitors: views - Math.round(views * shape.english) });
    // 選ばれた日：明日から5週間、土日が多い
    const picks = metrics.find((row) => row.period === "current" && row.source === "all" && row.event === "date_pick" && row.productId === productId)?.visitors ?? 0;
    const dates = Array.from({ length: 35 }, (_, index) => new Date(Date.parse(`${MOCK_TODAY}T00:00:00Z`) + (index + 1) * DAY_MS).toISOString().slice(0, 10));
    const weight = (date: string) => PICK_WEIGHTS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]!;
    const sum = dates.reduce((total, date) => total + weight(date), 0);
    for (const date of dates) {
      const state = states.get(productId)?.get(date) ?? "none";
      const visitors = state === "open" ? Math.round((picks * 1.1 * weight(date)) / sum) : productId === "community-dinner" ? UNAVAILABLE_PICKS[date] ?? 0 : 0;
      if (visitors > 0) details.push({ productId, event: "date_pick", detail: `${date}:${state === "open" ? "open" : state}`, visitors, events: visitors });
    }
    // 一覧で探された日（#965）：夕食だけ（開催の有無が分かる体験）。探したときの空きのまま：土日は開催が無いが、よく探される。
    if (productId === "community-dinner") {
      const searchWeight = (date: string) => SEARCH_WEIGHTS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]!;
      for (const date of dates) {
        const state = states.get(productId)?.get(date);
        const visitors = Math.round(searchWeight(date) * 3);
        if (state && state !== "unknown" && visitors > 0) details.push({ productId, event: "date_search", detail: `${date}:${state}`, visitors, events: visitors });
      }
    }
  }
  return { countingSince: NOT_COUNTED.has(providerId) ? null : COUNTING_SINCE, products, metrics, bookings, shareLinks: [...links(providerId)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), details, locales };
}

/** 合成の Search Console（#950）：取り込みは今日の3日前まで。体験ごとの1日あたりの表示・クリック・平均順位と、主な検索語（表示の割合）。 */
const SEARCH_THROUGH = "2026-10-18";
const SEARCH_DAILY: Readonly<Record<string, { impressions: number; clicks: number; position: number; queries: readonly [string, number][] }>> = {
  "community-dinner": { impressions: 110, clicks: 4.4, position: 11.4, queries: [["kamakura cooking class", 0.3], ["鎌倉 料理 体験", 0.2], ["kamakura dinner with locals", 0.12], ["things to do in kamakura at night", 0.1], ["鎌倉 夜 体験", 0.06]] },
  kintsugi: { impressions: 30, clicks: 0.6, position: 24.2, queries: [["kintsugi workshop kamakura", 0.4]] },
  calligraphy: { impressions: 9, clicks: 0.3, position: 18.5, queries: [["japanese calligraphy kamakura", 0.5]] },
};

export function mockSearchSummary(providerId: string, period: { readonly from: string; readonly to: string; readonly productId: string | null }): HostSearchSummary {
  const ids = (PRODUCTS[providerId] ?? []).map((product) => product.id).filter((id) => period.productId === null || id === period.productId);
  const to = period.to < SEARCH_THROUGH ? period.to : SEARCH_THROUGH;
  const days = Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${period.from}T00:00:00Z`)) / DAY_MS) + 1);
  const totals = (impressions: number, clicks: number, positionSum: number) => ({
    impressions, clicks, ctr: impressions >= 30 ? clicks / impressions : null, position: impressions >= 30 ? positionSum / impressions : null,
  });
  const products = ids.flatMap((productId) => {
    const daily = SEARCH_DAILY[productId];
    if (!daily || days === 0) return [];
    const impressions = Math.round(daily.impressions * days);
    return [{ productId, ...totals(impressions, Math.round(daily.clicks * days), daily.position * impressions) }];
  });
  const sum = (pick: (row: (typeof products)[number]) => number) => products.reduce((total, row) => total + pick(row), 0);
  const queries = products.flatMap((product) => (SEARCH_DAILY[product.productId]?.queries ?? []).map(([query, share]) => {
    const impressions = Math.round(product.impressions * share);
    return { query, ...totals(impressions, Math.round(product.clicks * share * 1.1), (product.position ?? 20) * impressions) };
  }))
    .filter((query) => query.impressions >= 5)
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, 10);
  return {
    connection: { status: "CONNECTED", detail: null, dataThrough: SEARCH_THROUGH, lastSuccessAtUtc: "2026-10-21T05:00:00.000Z" },
    totals: totals(sum((row) => row.impressions), sum((row) => row.clicks), sum((row) => (row.position ?? 0) * row.impressions)),
    products,
    topQueries: queries,
  };
}

export function mockCreateShareLink(providerId: string, input: { readonly productId: string; readonly placement: string; readonly locale: "en" | "ja" }): HostShareLinkCreate {
  const product = (PRODUCTS[providerId] ?? []).find((entry) => entry.id === input.productId);
  if (!product?.slug) return { status: "not_public" };
  const list = links(providerId);
  if (list.length >= 100) return { status: "limit" };
  const link: HostShareLink = {
    id: Array.from({ length: 10 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)]).join(""),
    productId: product.id, placement: input.placement, locale: input.locale, createdAt: new Date().toISOString(),
  };
  list.push(link);
  return { status: "created", link };
}

export function mockDeleteShareLink(providerId: string, id: string): boolean {
  const list = links(providerId);
  const at = list.findIndex((link) => link.id === id);
  if (at < 0) return false;
  list.splice(at, 1);
  return true;
}
