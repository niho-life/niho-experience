import type { HostAnalyticsBookingRow, HostAnalyticsData, HostAnalyticsMetricRow, HostAnalyticsProduct, HostShareLink, HostShareLinkCreate } from "@niho-experience/experience-store";
import type { MetricSource } from "@/lib/traveler-metrics/events";
import { MOCK_TODAY } from "./bookings";

/*
 * 分析タブ（#946）の合成データ（mock mode の画面と e2e だけ。実データではない）。今日は MOCK_TODAY（2026-10-21）。
 * 数え始めた日は 2026-08-01：30日は前の期間と比べられ、90日は途中から数えている表示になる。
 * 共有リンクは、この処理のメモリにだけ置く（作る・消すを画面で試せる。再起動で戻る）。
 */

export const MOCK_ANALYTICS_TODAY = MOCK_TODAY;
const COUNTING_SINCE = "2026-08-01";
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
  { event: "date_pick", ratio: 0.3 },
  { event: "checkout_start", ratio: 0.25 },
];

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
      { period: "current", productId: "community-dinner", utm: null, salesChannel: "SITE", counted: true, bookings: Math.max(1, Math.round(countedDays(period.from, period.to) / 5)) },
      { period: "previous", productId: "community-dinner", utm: null, salesChannel: "SITE", counted: true, bookings: Math.max(1, Math.round(countedDays(period.previousFrom, previousTo) / 4)) },
    ]
    : [];
  return { countingSince: COUNTING_SINCE, products, metrics, bookings, shareLinks: [...links(providerId)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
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
