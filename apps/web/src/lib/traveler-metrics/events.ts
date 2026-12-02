/*
 * 旅行者の画面のできごと（#945、docs/host-analytics.md）：送る側（ブラウザー）と受け取る側（/api/public/metrics）が同じ決まりを使う。
 * 送るのは、できごとの名前・体験の slug・ページの言語・流入の分類・決まった形の区切りだけ。URL のパス・検索語・referrer のホスト名・
 * 名前やメールは、送る形に入れる場所が無い。store の表（migration 0115）と同じ語（テストで揃っていることを確かめる）。
 */

export const METRIC_EVENTS = ["view", "dates_open", "date_pick", "checkout_start", "section", "dwell", "impression", "card_click", "date_search"] as const;
export type MetricEventName = (typeof METRIC_EVENTS)[number];
/** 区切りが「日付:空き具合」のできごと：体験のページで日付を選んだ（`date_pick`）、体験の一覧で日付を絞り込んだ（`date_search`、#965）。 */
export const METRIC_DATE_EVENTS = ["date_pick", "date_search"] as const satisfies readonly MetricEventName[];

export const METRIC_SOURCES = [
  "niho_list", "niho_article", "niho_host", "search", "instagram", "x", "facebook", "line", "tiktok",
  "other_social", "share_link", "partner", "direct", "other",
] as const;
export type MetricSource = (typeof METRIC_SOURCES)[number];

/** 見えた節（各1回）。 */
export const METRIC_SECTIONS = ["photos", "description", "price", "reviews"] as const;
export type MetricSection = (typeof METRIC_SECTIONS)[number];
/** 見えている時間の区切り（秒。各1回）。 */
export const METRIC_DWELL_SECONDS = [10, 30, 60, 180] as const;
/** 体験カードの置き場所。 */
export const METRIC_PLACES = ["list", "category", "top", "article", "related", "host"] as const;
export type MetricPlace = (typeof METRIC_PLACES)[number];
/** 選んだ日の空き具合：空きあり・満席・開催なし。 */
export const METRIC_DATE_RESULTS = ["open", "full", "none"] as const;
export type MetricDateResult = (typeof METRIC_DATE_RESULTS)[number];

/** 1回の送信のできごとの上限（store と同じ）。 */
export const METRIC_BATCH_LIMIT = 30;
/** 受け取る本文の上限（バイト）。 */
export const METRIC_BODY_LIMIT = 8_192;

const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/;
const VISITOR = /^[0-9a-f]{16,32}$/;
const SHARE_LINK = /^[a-z0-9]{6,16}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** 送る1件。キーは短く（送信が小さい）。 */
export interface MetricEvent {
  /** できごと。 */
  readonly e: MetricEventName;
  /** 体験の slug。 */
  readonly x: string;
  /** ページの言語。 */
  readonly lg: "en" | "ja";
  /** 流入の分類。 */
  readonly s: MetricSource;
  /** 共有リンクの印（s が share_link のときだけ）。 */
  readonly l?: string;
  /** 区切り（date_pick・date_search：日付:空き具合、section：節、dwell：秒、impression・card_click：置き場所）。 */
  readonly d?: string;
  /** date_pick・date_search の人数。 */
  readonly g?: number;
}

export interface MetricBatch {
  /** タブの中だけの使い捨ての印。 */
  readonly v: string;
  readonly events: readonly MetricEvent[];
}

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === "string" && (list as readonly string[]).includes(value);

function validDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** できごとごとの区切りの形。これ以外は受け取らない。 */
export function metricDetailValid(event: MetricEventName, detail: string | undefined, guests: number | undefined): boolean {
  if (isOneOf(METRIC_DATE_EVENTS, event)) {
    if (typeof detail !== "string") return false;
    const [day, result, extra] = detail.split(":");
    return extra === undefined && typeof day === "string" && validDay(day) && isOneOf(METRIC_DATE_RESULTS, result)
      && (guests === undefined || (Number.isSafeInteger(guests) && guests >= 1 && guests <= 99));
  }
  if (guests !== undefined) return false;
  if (event === "section") return isOneOf(METRIC_SECTIONS, detail);
  if (event === "dwell") return (METRIC_DWELL_SECONDS as readonly number[]).map(String).includes(detail ?? "");
  if (event === "impression" || event === "card_click") return isOneOf(METRIC_PLACES, detail);
  return detail === undefined || detail === "";
}

function parseEvent(value: unknown): MetricEvent | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (Object.keys(item).some((key) => !["e", "x", "lg", "s", "l", "d", "g"].includes(key))) return null;
  if (!isOneOf(METRIC_EVENTS, item.e) || typeof item.x !== "string" || !SLUG.test(item.x) || (item.lg !== "en" && item.lg !== "ja") || !isOneOf(METRIC_SOURCES, item.s)) return null;
  if (item.l !== undefined && (item.s !== "share_link" || typeof item.l !== "string" || !SHARE_LINK.test(item.l))) return null;
  if (item.d !== undefined && typeof item.d !== "string") return null;
  if (item.g !== undefined && typeof item.g !== "number") return null;
  if (!metricDetailValid(item.e, item.d as string | undefined, item.g as number | undefined)) return null;
  return {
    e: item.e, x: item.x, lg: item.lg, s: item.s,
    ...(item.l === undefined ? {} : { l: item.l as string }),
    ...(item.d === undefined || item.d === "" ? {} : { d: item.d as string }),
    ...(item.g === undefined ? {} : { g: item.g as number }),
  };
}

/**
 * 送られてきた本文。印が形どおりで、できごとが1〜上限件のときだけ。形の違うできごとは、その1件だけを捨てる（ほかは数える）。
 */
export function parseMetricBatch(value: unknown): MetricBatch | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some((key) => key !== "v" && key !== "events")) return null;
  if (typeof body.v !== "string" || !VISITOR.test(body.v) || !Array.isArray(body.events) || body.events.length < 1 || body.events.length > METRIC_BATCH_LIMIT) return null;
  const events = body.events.map(parseEvent).filter((event): event is MetricEvent => event !== null);
  return events.length ? { v: body.v, events } : null;
}

/* ───────────── 流入の分類 ───────────── */

const SEARCH_HOSTS = [/(^|\.)google\.[a-z.]+$/, /(^|\.)bing\.com$/, /(^|\.)yahoo\.(co\.jp|com)$/, /(^|\.)duckduckgo\.com$/, /(^|\.)ecosia\.org$/, /(^|\.)baidu\.com$/, /(^|\.)naver\.com$/, /(^|\.)yandex\.[a-z.]+$/, /(^|\.)search\.brave\.com$/];
const SOCIAL_HOSTS: readonly (readonly [RegExp, MetricSource])[] = [
  [/(^|\.)instagram\.com$/, "instagram"],
  [/(^|\.)(x\.com|twitter\.com|t\.co)$/, "x"],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/, "facebook"],
  [/(^|\.)(line\.me|line-apps\.com)$/, "line"],
  [/(^|\.)tiktok\.com$/, "tiktok"],
  [/(^|\.)(youtube\.com|youtu\.be|threads\.net|threads\.com|pinterest\.[a-z.]+|reddit\.com|linkedin\.com|lnkd\.in|note\.com|xiaohongshu\.com|weibo\.com|bsky\.app)$/, "other_social"],
];
const UTM_SOURCES: readonly (readonly [RegExp, MetricSource])[] = [
  [/^(instagram|ig)$/, "instagram"],
  [/^(x|twitter)$/, "x"],
  [/^(facebook|fb|meta)$/, "facebook"],
  [/^line$/, "line"],
  [/^tiktok$/, "tiktok"],
  [/^(youtube|threads|pinterest|reddit|linkedin|note|xiaohongshu|rednote|weibo|bluesky)$/, "other_social"],
  [/^(google|bing|yahoo|duckduckgo|ecosia|baidu|naver|yandex)$/, "search"],
  [/^partner$/, "partner"],
];

/** referrer のホスト名だけから（パス・検索語は見ない）。 */
export function sourceOfReferrerHost(host: string, siteHost: string): MetricSource | null {
  const name = host.toLowerCase().replace(/\.$/, "");
  if (!name) return null;
  if (name === siteHost) return "niho_list";
  if (SEARCH_HOSTS.some((pattern) => pattern.test(name))) return "search";
  for (const [pattern, source] of SOCIAL_HOSTS) if (pattern.test(name)) return source;
  return "other";
}

/** utm の値から（予約の流入と同じ許可リストの形 `^[a-z0-9_-]{1,64}$`）。 */
export function sourceOfUtm(utm: { readonly source?: string | null; readonly medium?: string | null }): MetricSource | null {
  const source = utm.source?.toLowerCase() ?? "";
  const medium = utm.medium?.toLowerCase() ?? "";
  if (!source && !medium) return null;
  // ホストの予約リンク（provider/referral）と、ホストのサイトへの埋め込み（provider/embed）。共有リンクの印を予約に残した形（share/share_link）。
  if (source === "provider") return medium === "embed" ? "partner" : "share_link";
  if (medium === "share_link") return "share_link";
  if (medium === "partner" || medium === "affiliate") return "partner";
  for (const [pattern, mapped] of UTM_SOURCES) if (pattern.test(source)) return mapped;
  return "other";
}

/** この画面の中で、前に開いていた NIHO Travel のページ（パスは送らない。分類だけ）。 */
export function sourceOfInternalPath(path: string): MetricSource {
  const bare = path.replace(/^\/ja(?=\/|$)/, "") || "/";
  if (/^\/guides(\/|$)/.test(bare)) return "niho_article";
  if (/^\/people(\/|$)/.test(bare)) return "niho_host";
  return "niho_list";
}

export interface ClassifiedSource {
  readonly source: MetricSource;
  readonly shareLink?: string;
}

/**
 * 体験に来た経路：①共有リンクの印 `l=`、②utm、③この画面の中の前の NIHO Travel のページ、④referrer のホスト名、⑤埋め込みならパートナー、
 * ⑥どれも無ければ直接。
 */
export function classifySource(input: {
  readonly search: string;
  readonly referrer: string;
  readonly previousPath: string | null;
  readonly embed: boolean;
  readonly siteHost: string;
}): ClassifiedSource {
  const params = new URLSearchParams(input.search);
  const link = params.get("l");
  if (link && SHARE_LINK.test(link)) return { source: "share_link", shareLink: link };
  const utmSource = params.get("utm_source");
  const utmMedium = params.get("utm_medium");
  const safe = (value: string | null) => (value && /^[a-z0-9_-]{1,64}$/i.test(value) ? value : null);
  const fromUtm = sourceOfUtm({ source: safe(utmSource), medium: safe(utmMedium) });
  if (fromUtm) return { source: fromUtm };
  if (input.embed) return { source: "partner" };
  if (input.previousPath) return { source: sourceOfInternalPath(input.previousPath) };
  if (input.referrer) {
    try {
      const fromReferrer = sourceOfReferrerHost(new URL(input.referrer).hostname, input.siteHost);
      if (fromReferrer) return { source: fromReferrer };
    } catch { /* 読めない referrer は無いものとして */ }
  }
  return { source: "direct" };
}

/* ───────────── 予約の流入（読み取りだけ） ───────────── */

/**
 * 予約に記録している流入（utm の4つ・販売経路）を、計測と同じ分類で読む（#945。予約の表は変えない）。
 * 予約は「この画面の中の前のページ」や referrer を持たないので、それらの分類（niho_list・search など）にはならない：
 * 共有リンクの印（`utm_medium=share_link`・`utm_content`）→ 共有リンク、utm → その分類、埋め込み（販売経路 EMBED）→ パートナー、
 * どれも無ければ直接。
 */
export function bookingTrafficSource(booking: {
  readonly utm: Readonly<Partial<Record<"utm_source" | "utm_medium" | "utm_campaign" | "utm_content", string>>> | null;
  readonly salesChannel: "SITE" | "EMBED" | null;
}): ClassifiedSource {
  const utm = booking.utm ?? {};
  const safe = (value: string | undefined) => (value && /^[a-z0-9_-]{1,64}$/.test(value) ? value : null);
  const medium = safe(utm.utm_medium);
  const content = safe(utm.utm_content);
  if (medium === "share_link" && content && SHARE_LINK.test(content)) return { source: "share_link", shareLink: content };
  const fromUtm = sourceOfUtm({ source: safe(utm.utm_source), medium });
  if (fromUtm) return { source: fromUtm };
  if (booking.salesChannel === "EMBED") return { source: "partner" };
  return { source: "direct" };
}
