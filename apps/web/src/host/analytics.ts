import type { HostAnalyticsData, HostAnalyticsEvent, HostShareLink } from "@niho-experience/experience-store";
import { bookingTrafficSource, type MetricSource } from "@/lib/traveler-metrics/events";

/*
 * 分析タブ（#946、docs/host-analytics.md「分析タブ」）：store が返す数（日ごとの数のまとめの行・確定した予約・共有リンク）から、
 * 画面に出すもの（まとめ・ファネル・流入経路・共有リンク・体験別）を作る。ここは数を作るだけで、読み書きはしない（ブラウザーでもテストでも同じ）。
 *
 * 少ない数の決まり（Epic #944、監督の推奨でオーナー了承 2026-12-02）：
 * - 体験ごと・期間ごとの合計（まとめ・ファネルの各段・体験別）は、まとめとして正確な数を出す（新しいホストほど数が小さく、伏せると何も分からない）。
 * - 経路と組み合わせた数（流入経路の各行・共有リンクの一覧の閲覧と予約）は、1〜4 を「5未満」と書く（だれがどのリンクから来たかを、
 *   予約の一覧と照らせないように）。5人未満の流入は「少ない経路」にまとめる。伏せた数が引き算で戻らないように、伏せた経路の予約があるときは
 *   「経路の分からない予約」の件数も出さない。
 * - 割合は、元の人数が 30 人未満なら出さない（「データ不足」）。
 * - 数え始める前の日は「まだ数えていません」：0 と書かず、前の期間と比べない。
 */

export const ANALYTICS_PERIODS = [7, 30, 90] as const;
export type AnalyticsPeriodDays = (typeof ANALYTICS_PERIODS)[number];
export const ANALYTICS_DEFAULT_PERIOD: AnalyticsPeriodDays = 30;
/** 割合を出す元の人数の下限。 */
export const ANALYTICS_MIN_BASE = 30;
/** 内訳の1つの数を出す下限。 */
export const ANALYTICS_MIN_CELL = 5;
export const ANALYTICS_DATA_SHORT = "データ不足";
export const ANALYTICS_NOT_COUNTED = "まだ数えていません";
export const ANALYTICS_SMALL = "5未満";
/** 体験の id の形（store・ほかの host API と同じ）。 */
export const ANALYTICS_PRODUCT_ID = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,255}$/;

export interface AnalyticsPeriod {
  readonly days: AnalyticsPeriodDays;
  /** 期間（日本時間、両端を含む）。終わりは昨日：今日の数は、日付が変わってから集計される。 */
  readonly from: string;
  readonly to: string;
  /** 前の同じ長さの期間。 */
  readonly previousFrom: string;
  readonly previousTo: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

export function analyticsPeriodDays(value: unknown): AnalyticsPeriodDays {
  const text = Array.isArray(value) ? value[0] : value;
  const days = typeof text === "string" && /^\d{1,2}$/.test(text) ? Number(text) : NaN;
  return (ANALYTICS_PERIODS as readonly number[]).includes(days) ? (days as AnalyticsPeriodDays) : ANALYTICS_DEFAULT_PERIOD;
}

/** `today`（日本時間の YYYY-MM-DD）の前日までの `days` 日と、その前の同じ長さ。 */
export function analyticsPeriod(days: AnalyticsPeriodDays, today: string): AnalyticsPeriod {
  if (!DAY.test(today)) throw new Error("today must be YYYY-MM-DD");
  const to = addDays(today, -1);
  const from = addDays(to, -(days - 1));
  return { days, from, to, previousFrom: addDays(from, -days), previousTo: addDays(from, -1) };
}

/** "11月2日" */
export function japaneseDay(day: string): string {
  const [, month, date] = day.split("-");
  return `${Number(month)}月${Number(date)}日`;
}

const number = (value: number) => value.toLocaleString("ja-JP");

/** 内訳の1つの数：0 はそのまま、1〜4 は「5未満」。 */
export function cellCount(value: number): string {
  if (value <= 0) return "0";
  return value < ANALYTICS_MIN_CELL ? ANALYTICS_SMALL : number(value);
}

/** 割合（0〜1）。元が 30 未満なら null。100% を越える分（日をまたいだ人数のずれ）は 100% にする。 */
export function rateOf(part: number, base: number): number | null {
  if (base < ANALYTICS_MIN_BASE) return null;
  return Math.min(1, Math.max(0, part / base));
}

/** "33%"・"0.7%"（10% 未満は小数1桁）。null は「データ不足」。 */
export function rateText(rate: number | null): string {
  if (rate === null) return ANALYTICS_DATA_SHORT;
  const percent = rate * 100;
  return percent < 10 ? `${percent.toFixed(1)}%` : `${Math.round(percent)}%`;
}

const signed = (value: number, unit = "") => value > 0 ? `+${number(value)}${unit}` : value < 0 ? `−${number(-value)}${unit}` : `±0${unit}`;

export type CountingState =
  /** 期間のどの日も、まだ数えていない。 */
  | { readonly kind: "none"; readonly since: string | null }
  /** 期間の途中から数えている（`since` より前の日は、まだ数えていない）。 */
  | { readonly kind: "partial"; readonly since: string }
  | { readonly kind: "full"; readonly since: string };

export function countingState(since: string | null, period: Pick<AnalyticsPeriod, "from" | "to">): CountingState {
  if (!since || since > period.to) return { kind: "none", since };
  return since > period.from ? { kind: "partial", since } : { kind: "full", since };
}

export interface AnalyticsKpi {
  readonly key: "views" | "dates" | "bookings" | "rate";
  readonly label: string;
  readonly value: string;
  /** 前の期間との違い（"+18%"・"−1"・"前 1.0%"）。比べられないときは、その理由（"前：まだ数えていません" など）。 */
  readonly delta: string;
  /** 比べられた違いのとき true（比べられないときは、薄い字で出す）。 */
  readonly compared: boolean;
}

export interface AnalyticsFunnelStep {
  readonly key: HostAnalyticsEvent | "booking";
  readonly label: string;
  readonly count: number;
  readonly countText: string;
  /** 前の段からの割合。1段目は null。 */
  readonly rate: number | null;
  /** 1段目は ""。 */
  readonly rateText: string;
  /** 1段目を 100 とした棒の長さ（0〜100）。 */
  readonly width: number;
  readonly worst: boolean;
}

export interface AnalyticsSourceRow {
  readonly key: string;
  readonly name: string;
  readonly detail: string;
  readonly views: number;
  readonly viewsText: string;
  readonly datesText: string;
  /** 予約に経路が残らない流入（一覧・検索・直接など）は "—"。 */
  readonly bookingsText: string;
  readonly width: number;
}

export interface AnalyticsShareLinkRow {
  readonly id: string;
  readonly placement: string;
  readonly target: string;
  readonly locale: "en" | "ja";
  readonly localeLabel: string;
  /** 体験のページが公開されていなければ null（コピーも QR も出さない）。 */
  readonly url: string | null;
  readonly viewsText: string;
  readonly bookingsText: string;
  readonly createdAt: string;
}

export interface AnalyticsExperienceRow {
  readonly id: string;
  readonly title: string;
  readonly views: number;
  readonly viewsText: string;
  readonly bookingsText: string;
  readonly rateText: string;
}

export interface AnalyticsExperienceOption {
  readonly id: string;
  readonly title: string;
  /** 共有リンクの先にできる（公開中のページがある）。 */
  readonly shareable: boolean;
}

export interface AnalyticsView {
  readonly period: AnalyticsPeriod;
  /** "11月2日〜12月1日（30日）" */
  readonly periodLabel: string;
  /** "前の30日と比べています"。前の期間を数えていなければ null。 */
  readonly comparisonLabel: string | null;
  readonly counting: CountingState;
  readonly experiences: readonly AnalyticsExperienceOption[];
  /** 選んだ体験（すべてなら null）。 */
  readonly selected: AnalyticsExperienceOption | null;
  readonly kpis: readonly AnalyticsKpi[];
  readonly funnel: readonly AnalyticsFunnelStep[];
  readonly sources: readonly AnalyticsSourceRow[];
  /**
   * 予約に経路が残っていない予約の数（一覧・検索・直接などから来た予約。流入経路の表には入らない）。
   * 伏せた経路（5未満・少ない経路）の予約があるときは null（件数を出すと、まとめの予約から引き算で戻るため）。
   */
  readonly unattributedBookings: number | null;
  /** 前の期間の数え方（途中からなら、比べない理由を書く）。 */
  readonly previousCounting: CountingState;
  readonly shareLinks: readonly AnalyticsShareLinkRow[];
  /** すべての体験のときだけ。 */
  readonly byExperience: readonly AnalyticsExperienceRow[];
}

const FUNNEL: readonly { readonly key: HostAnalyticsEvent; readonly label: string }[] = [
  { key: "view", label: "閲覧" },
  { key: "dates_open", label: "日程の確認" },
  { key: "date_pick", label: "日付の選択" },
  { key: "checkout_start", label: "支払いへ" },
];

/** 流入の名前と説明（#946 の設計）。予約に経路が残る流入（共有リンク・utm・埋め込み）だけ、予約の数を出す。 */
const SOURCE_LABELS: Readonly<Record<MetricSource, { readonly name: string; readonly detail: string; readonly bookings: boolean }>> = {
  niho_list: { name: "NIHO Travel", detail: "一覧・カテゴリ・ほかの体験", bookings: false },
  niho_article: { name: "NIHO Travel の記事", detail: "", bookings: false },
  niho_host: { name: "NIHO Travel の人のページ", detail: "", bookings: false },
  search: { name: "検索エンジン", detail: "Google ほか", bookings: false },
  instagram: { name: "Instagram", detail: "", bookings: true },
  x: { name: "X", detail: "", bookings: true },
  facebook: { name: "Facebook", detail: "", bookings: true },
  line: { name: "LINE", detail: "", bookings: true },
  tiktok: { name: "TikTok", detail: "", bookings: true },
  other_social: { name: "その他の SNS", detail: "YouTube・Threads など", bookings: true },
  share_link: { name: "そのほかの共有リンク", detail: "予約リンク・消したリンク", bookings: true },
  partner: { name: "パートナー", detail: "ほかのサイトへの埋め込み", bookings: true },
  direct: { name: "直接", detail: "ブックマーク・URL の入力など", bookings: false },
  other: { name: "その他のサイト", detail: "", bookings: false },
};

const LOCALE_LABELS = { en: "英語", ja: "日本語" } as const;

/** 共有リンクの URL：英語は `/experiences/<slug>?l=<印>`、日本語は `/ja/experiences/…`。 */
export function shareLinkUrl(origin: string, slug: string, link: Pick<HostShareLink, "id" | "locale">): string {
  return `${origin.replace(/\/+$/, "")}${link.locale === "ja" ? "/ja" : ""}/experiences/${encodeURIComponent(slug)}?l=${link.id}`;
}

/** 予約の utm（予約の表のキー）を、計測と同じ分類で読む。 */
function bookingSource(row: HostAnalyticsData["bookings"][number]) {
  const utm = row.utm;
  return bookingTrafficSource({
    utm: utm ? { utm_source: utm.utmSource, utm_medium: utm.utmMedium, utm_campaign: utm.utmCampaign, utm_content: utm.utmContent } : null,
    salesChannel: row.salesChannel,
  });
}

function width(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0;
  return Math.max(0.5, Math.min(100, (value / max) * 100));
}

export function analyticsView(data: HostAnalyticsData, input: {
  readonly period: AnalyticsPeriod;
  /** 選んだ体験の id（すべては null）。このホストの体験でなければ、すべてにする。 */
  readonly productId: string | null;
  readonly origin: string;
}): AnalyticsView {
  const { period } = input;
  const counting = countingState(data.countingSince, period);
  const previousCounting = countingState(data.countingSince, { from: period.previousFrom, to: period.previousTo });
  const titles = new Map(data.products.map((product) => [product.id, product.title]));
  const metricProducts = new Set(data.metrics.filter((row) => row.period === "current").map((row) => row.productId));
  const bookingProducts = new Set(data.bookings.filter((row) => row.period === "current").map((row) => row.productId));
  // 選んだ体験は、このホストの体験なら（アーカイブ済みで、この期間に数が無くても）選んだまま：store も、このホストの体験なら
  // その体験だけを読むので、画面が「すべての体験」と出しながら1つの体験の数を出すことがないように、同じ一覧（`data.products`）で決める。
  // このホストの体験でない id だけ「すべて」に戻す（そのとき store は絞らずに読んでいる）。
  const chosen = data.products.find((product) => product.id === input.productId) ?? null;
  const experiences: AnalyticsExperienceOption[] = data.products
    .filter((product) => product.status !== "ARCHIVED" || product.id === chosen?.id || metricProducts.has(product.id) || bookingProducts.has(product.id))
    .map((product) => ({ id: product.id, title: product.title, shareable: product.slug !== null }));
  const selected = chosen ? experiences.find((product) => product.id === chosen.id) ?? null : null;
  const inScope = (productId: string) => selected === null || productId === selected.id;

  const total = (event: HostAnalyticsEvent, when: "current" | "previous") =>
    data.metrics.reduce((sum, row) => row.period === when && row.source === "all" && row.event === event && inScope(row.productId) ? sum + row.visitors : sum, 0);
  const bookingsIn = (when: "current" | "previous") =>
    data.bookings.reduce((sum, row) => row.period === when && inScope(row.productId) ? sum + row.bookings : sum, 0);
  // ファネル・予約率・内訳の予約は、数えている日（数え始めた日から）に作られた予約だけ（閲覧と同じ日々で割る）。
  const countedBookings = data.bookings.filter((row) => row.period === "current" && row.counted);

  const views = total("view", "current");
  const dates = total("dates_open", "current");
  const bookings = bookingsIn("current");
  const previousViews = total("view", "previous");
  const previousDates = total("dates_open", "previous");
  const previousBookings = bookingsIn("previous");
  const counted = counting.kind !== "none";
  // 前の期間を全部数えているときだけ比べる（そのとき今の期間も全部数えている）。
  const comparable = previousCounting.kind === "full";
  const notCountedPrevious = previousCounting.kind === "partial" ? "前：途中から数えています" : "前：まだ数えていません";

  const percentDelta = (now: number, before: number): Pick<AnalyticsKpi, "delta" | "compared"> => {
    if (!comparable) return { delta: notCountedPrevious, compared: false };
    if (before < ANALYTICS_MIN_BASE) return { delta: `前：${ANALYTICS_DATA_SHORT}`, compared: false };
    return { delta: signed(Math.round(((now - before) / before) * 100), "%"), compared: true };
  };
  const funnelBookings = countedBookings.reduce((sum, row) => inScope(row.productId) ? sum + row.bookings : sum, 0);
  const rate = rateOf(funnelBookings, views);
  const previousRate = rateOf(previousBookings, previousViews);
  const kpis: AnalyticsKpi[] = [
    { key: "views", label: "閲覧", value: counted ? number(views) : ANALYTICS_NOT_COUNTED, ...percentDelta(views, previousViews) },
    { key: "dates", label: "日程の確認", value: counted ? number(dates) : ANALYTICS_NOT_COUNTED, ...percentDelta(dates, previousDates) },
    // 予約は予約の表から数えるので、数え始める前の期間とも比べられる。
    { key: "bookings", label: "予約", value: number(bookings), delta: `前 ${number(previousBookings)}（${signed(bookings - previousBookings)}）`, compared: true },
    {
      key: "rate", label: "予約率",
      value: counted ? rateText(rate) : ANALYTICS_NOT_COUNTED,
      ...(!comparable ? { delta: notCountedPrevious, compared: false } : previousRate === null ? { delta: `前：${ANALYTICS_DATA_SHORT}`, compared: false } : { delta: `前 ${rateText(previousRate)}`, compared: true }),
    },
  ];

  // ファネル：閲覧 → 日程の確認 → 日付の選択 → 支払いへ → 予約。前の段から割合（元が 30 未満は「データ不足」）。
  // いちばん低い段（`worst`）は、画面には印を付けず（ファクトに判定を付けない、#947）、末尾のインサイトの順を決めるのに使う。
  const counts = [...FUNNEL.map((step) => total(step.key, "current")), funnelBookings];
  const labels = [...FUNNEL.map((step) => step.label), "予約"];
  const keys: AnalyticsFunnelStep["key"][] = [...FUNNEL.map((step) => step.key), "booking"];
  const rates = counts.map((count, index) => (index === 0 ? null : rateOf(count, counts[index - 1]!)));
  const comparableRates = rates.flatMap((value, index) => (value === null ? [] : [{ value, index }]));
  const worst = comparableRates.length >= 2 ? comparableRates.reduce((low, entry) => (entry.value < low.value ? entry : low)).index : -1;
  const funnel: AnalyticsFunnelStep[] = counted
    ? counts.map((count, index) => ({
      key: keys[index]!, label: labels[index]!, count, countText: number(count),
      rate: rates[index] ?? null, rateText: index === 0 ? "" : rateText(rates[index] ?? null),
      width: width(count, counts[0]!), worst: index === worst,
    }))
    : [];

  // 流入経路：流入ごと（共有リンクは印ごと）の閲覧・日程・予約。予約は、予約に経路が残るものだけ。
  const links = new Map(data.shareLinks.map((link) => [link.id, link]));
  const sourceKey = (source: MetricSource, shareLink: string) => source === "share_link" && shareLink && links.has(shareLink) ? `share_link:${shareLink}` : source;
  const rows = new Map<string, { views: number; dates: number; bookings: number }>();
  const entry = (key: string) => rows.get(key) ?? rows.set(key, { views: 0, dates: 0, bookings: 0 }).get(key)!;
  for (const row of data.metrics) {
    if (row.period !== "current" || row.source === "all" || !inScope(row.productId)) continue;
    if (row.event !== "view" && row.event !== "dates_open") continue;
    const target = entry(sourceKey(row.source, row.shareLink));
    if (row.event === "view") target.views += row.visitors;
    else target.dates += row.visitors;
  }
  let unattributed = 0;
  const linkBookings = new Map<string, number>();
  for (const row of countedBookings) {
    if (!inScope(row.productId)) continue;
    const source = bookingSource(row);
    if (source.source === "share_link" && source.shareLink) linkBookings.set(source.shareLink, (linkBookings.get(source.shareLink) ?? 0) + row.bookings);
    if (!SOURCE_LABELS[source.source].bookings) {
      unattributed += row.bookings;
      continue;
    }
    entry(sourceKey(source.source, source.shareLink ?? "")).bookings += row.bookings;
  }
  const named = [...rows.entries()].map(([key, value]) => {
    const link = key.startsWith("share_link:") ? links.get(key.slice("share_link:".length)) : undefined;
    const label = link
      ? { name: `共有リンク：${link.placement}`, detail: link.productId === null ? "ホストのページ" : titles.get(link.productId) ?? "消した体験", bookings: true }
      : SOURCE_LABELS[key as MetricSource];
    return { key, name: label.name, detail: label.detail, countable: label.bookings, views: value.views, dates: value.dates, bookings: value.bookings };
  });
  const shown = named.filter((row) => row.views >= ANALYTICS_MIN_CELL).sort((a, b) => b.views - a.views || a.name.localeCompare(b.name, "ja"));
  const small = named.filter((row) => row.views < ANALYTICS_MIN_CELL);
  const smallSum = small.reduce((sum, row) => ({ views: sum.views + row.views, dates: sum.dates + row.dates, bookings: sum.bookings + row.bookings }), { views: 0, dates: 0, bookings: 0 });
  const smallCountable = small.some((row) => row.countable);
  const smallShown = smallSum.views >= ANALYTICS_MIN_CELL;
  const topViews = shown[0]?.views ?? 0;
  // 予約を数える経路（共有リンク・utm・埋め込み）は 0 も「0」。「—」は、予約に経路が残らない流入だけ。
  const bookingsCell = (countable: boolean, value: number) => (countable ? cellCount(value) : "—");
  const sources: AnalyticsSourceRow[] = counted
    ? [
      ...shown.map((row) => ({
        key: row.key, name: row.name, detail: row.detail, views: row.views, viewsText: cellCount(row.views), datesText: cellCount(row.dates),
        bookingsText: bookingsCell(row.countable, row.bookings), width: width(row.views, topViews),
      })),
      ...(smallShown
        ? [{
          key: "small", name: "少ない経路", detail: `${small.length}つの経路（それぞれ5人未満）`, views: smallSum.views, viewsText: cellCount(smallSum.views),
          datesText: cellCount(smallSum.dates), bookingsText: bookingsCell(smallCountable, smallSum.bookings), width: width(smallSum.views, Math.max(topViews, smallSum.views)),
        }]
        : []),
    ]
    : [];
  // 伏せた予約の数（1〜4 の行・少ない経路・出さない行）があれば、経路の分からない予約の件数は出さない（引き算で戻るため）。
  const masked = (value: number) => value > 0 && value < ANALYTICS_MIN_CELL;
  const bookingsHidden = shown.some((row) => masked(row.bookings)) || (smallShown ? masked(smallSum.bookings) : smallSum.bookings > 0);
  const unattributedBookings = bookingsHidden ? null : unattributed;

  // 共有リンク：選んだ体験のリンク（すべてなら全部）。閲覧は印の数、予約は予約に残った印の数。
  const slugs = new Map(data.products.map((product) => [product.id, product.slug]));
  const linkViews = new Map<string, number>();
  for (const row of data.metrics) {
    if (row.period === "current" && row.source === "share_link" && row.shareLink && row.event === "view") linkViews.set(row.shareLink, (linkViews.get(row.shareLink) ?? 0) + row.visitors);
  }
  const shareLinks: AnalyticsShareLinkRow[] = data.shareLinks
    .filter((link) => selected === null || link.productId === selected.id)
    .map((link) => {
      const slug = link.productId === null ? null : slugs.get(link.productId) ?? null;
      return {
        id: link.id, placement: link.placement, locale: link.locale, localeLabel: LOCALE_LABELS[link.locale],
        target: link.productId === null ? "ホストのページ" : titles.get(link.productId) ?? "消した体験",
        url: slug ? shareLinkUrl(input.origin, slug, link) : null,
        viewsText: counted ? cellCount(linkViews.get(link.id) ?? 0) : ANALYTICS_NOT_COUNTED,
        bookingsText: cellCount(linkBookings.get(link.id) ?? 0),
        createdAt: link.createdAt,
      };
    });

  // 体験別：すべての体験のときだけ。閲覧の多い順。
  const byExperience: AnalyticsExperienceRow[] = selected === null && counted
    ? experiences
      .map((product) => {
        const productViews = data.metrics.reduce((sum, row) => row.period === "current" && row.source === "all" && row.event === "view" && row.productId === product.id ? sum + row.visitors : sum, 0);
        const productBookings = countedBookings.reduce((sum, row) => row.productId === product.id ? sum + row.bookings : sum, 0);
        return { product, productViews, productBookings };
      })
      .filter(({ product, productViews, productBookings }) => product.shareable || productViews > 0 || productBookings > 0)
      .sort((a, b) => b.productViews - a.productViews || a.product.title.localeCompare(b.product.title, "ja"))
      .map(({ product, productViews, productBookings }) => ({
        // 体験ごとの合計はまとめなので、正確な数（5未満と伏せない）。
        id: product.id, title: product.title, views: productViews, viewsText: number(productViews), bookingsText: number(productBookings),
        rateText: rateText(rateOf(productBookings, productViews)),
      }))
    : [];

  return {
    period,
    periodLabel: `${japaneseDay(period.from)}〜${japaneseDay(period.to)}（${period.days}日）`,
    comparisonLabel: comparable ? `前の${period.days}日と比べています` : null,
    counting, previousCounting, experiences, selected, kpis, funnel, sources, unattributedBookings, shareLinks, byExperience,
  };
}
