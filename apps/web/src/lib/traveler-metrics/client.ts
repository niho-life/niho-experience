import { classifySource, METRIC_BATCH_LIMIT, METRIC_PLACES, type ClassifiedSource, type MetricEvent, type MetricEventName, type MetricPlace } from "./events";

/*
 * 送る側（旅行者のブラウザー、#945、docs/host-analytics.md）。描画も操作も待たせない：できごとはメモリにためて、少しあとにまとめて
 * 送る（`fetch` の keepalive。ページを離れても届く）。失敗しても何もしない。ブラウザーが「トラッキングしない」（DNT・GPC）なら、
 * 印も作らず何も送らない。cookie・localStorage は使わない。印と、体験ごとの流入の分類は、このタブの sessionStorage だけ。
 *
 * `navigator.sendBeacon` ではなく keepalive の fetch：サイト全体の `Referrer-Policy: no-referrer` のもとで sendBeacon は Origin を
 * `null` で送り、受け口の「このサイトからの送信か」が確かめられないため。fetch は referrerPolicy を `strict-origin` にでき、Origin は送り、
 * Referer は origin だけになる（ページの URL や検索語は送らない）。
 */

const ENDPOINT = "/api/public/metrics";
const VISITOR_KEY = "niho.metrics.v";
const SOURCE_KEY = "niho.metrics.s.";
/** 一覧の日付の絞り込みで、この体験について送った日（#965）。`niho.metrics.d.<slug>` に、日付を `,` でつないで。 */
const DATE_SEARCH_KEY = "niho.metrics.d.";
/** 体験ごとに覚える日の数（古い順に忘れる。一覧の暦は60日）。 */
const DATE_SEARCH_KEEP = 60;
const FLUSH_MS = 1_500;

/** レイアウトが描く印（`TravelerMetricsSetup`）。off なら無い。描画の順に左右されないよう、送るたびにページから読む。 */
export const TRAVELER_METRICS_MARK = "data-niho-traveler-metrics";

interface Setup {
  readonly embed: boolean;
}

let override: Setup | null | undefined;
let queue: MetricEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let memoryVisitor: string | null = null;
let seenPath: string | null = null;
let beforePath: string | null = null;
const memorySources = new Map<string, ClassifiedSource>();
const memoryDateSearches = new Map<string, readonly string[]>();

function setup(): Setup | null {
  if (override !== undefined) return override;
  if (typeof document === "undefined") return null;
  const mark = document.querySelector(`[${TRAVELER_METRICS_MARK}]`)?.getAttribute(TRAVELER_METRICS_MARK);
  return mark === "on" || mark === "embed" ? { embed: mark === "embed" } : null;
}

export function travelerMetricsOn(): boolean {
  return setup() !== null && !doNotTrack();
}

/** この画面の中の移動を覚える（前に開いていた NIHO Travel のページ。送らない。分類にだけ使う）。 */
export function noteTravelerPath(path: string): void {
  if (path === seenPath) return;
  beforePath = seenPath;
  seenPath = path;
}

/** ブラウザーが「トラッキングしない」と言っているか（DNT・GPC）。 */
export function doNotTrack(): boolean {
  if (typeof navigator === "undefined") return true;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  const win = typeof window === "undefined" ? undefined : (window as Window & { doNotTrack?: string });
  return nav.doNotTrack === "1" || nav.doNotTrack === "yes" || win?.doNotTrack === "1" || nav.globalPrivacyControl === true;
}

function session(): Storage | null {
  try { return window.sessionStorage; } catch { return null; }
}

function newMark(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** このタブの印。sessionStorage が使えなければ、このページのあいだだけの印。 */
function visitor(): string {
  const storage = session();
  try {
    const kept = storage?.getItem(VISITOR_KEY);
    if (kept && /^[0-9a-f]{16}$/.test(kept)) return kept;
    const mark = newMark();
    storage?.setItem(VISITOR_KEY, mark);
    if (storage) return mark;
  } catch { /* 使えないストレージは無いものとして */ }
  memoryVisitor ??= newMark();
  return memoryVisitor;
}

function previousPath(): string | null {
  if (typeof location === "undefined") return null;
  return seenPath !== null && seenPath !== location.pathname ? seenPath : beforePath;
}

function readSource(slug: string): ClassifiedSource | null {
  try {
    const raw = session()?.getItem(`${SOURCE_KEY}${slug}`);
    if (raw) {
      const [source, shareLink] = raw.split(":");
      if (source) return { source: source as ClassifiedSource["source"], ...(shareLink ? { shareLink } : {}) };
    }
  } catch { /* 読めないなら覚えていないもの */ }
  return memorySources.get(slug) ?? null;
}

function keepSource(slug: string, value: ClassifiedSource): void {
  memorySources.set(slug, value);
  try { session()?.setItem(`${SOURCE_KEY}${slug}`, value.shareLink ? `${value.source}:${value.shareLink}` : value.source); } catch { /* メモリには残る */ }
}

/**
 * この体験に来た経路。体験のページを開いたとき（`fresh`）に分類し、このタブで覚える：そのあとの日程・支払いへは、同じ経路で数える。
 * 開き直して手がかりが無い（直接）ときは、覚えている経路のまま。
 */
export function experienceSource(slug: string, fresh: boolean): ClassifiedSource {
  const kept = readSource(slug);
  if (!fresh && kept) return kept;
  const classified = classifySource({
    search: location.search,
    referrer: document.referrer,
    previousPath: previousPath(),
    embed: setup()?.embed ?? false,
    siteHost: location.hostname,
  });
  if (classified.source === "direct" && kept) return kept;
  keepSource(slug, classified);
  return classified;
}

function flush(): void {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!queue.length) return;
  const events = queue.splice(0, METRIC_BATCH_LIMIT);
  if (queue.length) timer = setTimeout(flush, 0);
  if (!travelerMetricsOn()) return;
  try {
    void fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ v: visitor(), events }),
      keepalive: true,
      credentials: "omit",
      // Origin は送り（受け口が「このサイトから」を確かめる）、Referer は origin だけ（ページの URL・?l=・utm を要求のログに残さない）。
      referrerPolicy: "strict-origin",
      cache: "no-store",
    }).catch(() => undefined);
  } catch { /* 送れなくても何もしない */ }
}

let listening = false;
function listenForLeave(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
}

/** できごとを1つ送る（まとめて少しあとに）。off・DNT・GPC なら何もしない。 */
export function sendTravelerMetric(input: { readonly event: MetricEventName; readonly slug: string; readonly locale: "en" | "ja"; readonly detail?: string; readonly guests?: number; readonly source?: ClassifiedSource }): void {
  if (!travelerMetricsOn() || typeof window === "undefined") return;
  try {
    const source = input.source ?? experienceSource(input.slug, false);
    queue.push({
      e: input.event, x: input.slug, lg: input.locale, s: source.source,
      ...(source.source === "share_link" && source.shareLink ? { l: source.shareLink } : {}),
      ...(input.detail ? { d: input.detail } : {}),
      ...(input.guests === undefined ? {} : { g: input.guests }),
    });
    listenForLeave();
    if (queue.length >= METRIC_BATCH_LIMIT) flush();
    else if (!timer) timer = setTimeout(flush, FLUSH_MS);
  } catch { /* 数えられなくても、画面は何も変わらない */ }
}

/**
 * 一覧で日付を絞り込んだことを送る（#965、`date_search`）。体験と日ごとに、このタブで1回だけ：人数を替えても、一覧を開き直しても
 * 送り直さない（1つの送り元の1分の上限で、閲覧などのほかのできごとまで捨てられないように）。送った日は、流入と同じくこのタブの
 * sessionStorage だけに覚える（off・DNT・GPC なら何も覚えず、送らない）。
 */
export function sendDateSearch(input: { readonly slug: string; readonly date: string; readonly detail: string; readonly locale: "en" | "ja"; readonly guests: number | null }): void {
  if (!travelerMetricsOn() || typeof window === "undefined") return;
  let sent: readonly string[] = memoryDateSearches.get(input.slug) ?? [];
  try {
    const kept = session()?.getItem(`${DATE_SEARCH_KEY}${input.slug}`);
    if (kept) sent = kept.split(",");
  } catch { /* 読めないならメモリの分 */ }
  if (sent.includes(input.date)) return;
  const next = [...sent, input.date].slice(-DATE_SEARCH_KEEP);
  memoryDateSearches.set(input.slug, next);
  try { session()?.setItem(`${DATE_SEARCH_KEY}${input.slug}`, next.join(",")); } catch { /* メモリには残る */ }
  sendTravelerMetric({ event: "date_search", slug: input.slug, locale: input.locale, detail: input.detail, ...(input.guests === null ? {} : { guests: input.guests }), source: placeSource("list") });
}

/**
 * 節が「見えた」か：画面に入っている高さが、画面の高さの半分以上、または節の高さの半分以上（短い方）。
 * 節の大きさによらない（画面の何倍も長い説明やレビューでも、画面の半分を占めれば見えた）。
 */
export function sectionSeen(rect: { readonly top: number; readonly bottom: number; readonly height: number }, viewportHeight: number): boolean {
  const visible = Math.max(0, Math.min(rect.bottom, viewportHeight) - Math.max(rect.top, 0));
  return visible > 0 && visible >= Math.min(viewportHeight, rect.height) / 2;
}

/** 節ごとに1回だけ「見えた」と知らせる。 */
export class SectionTracker<Name extends string> {
  readonly #seen = new Set<Name>();
  constructor(private readonly onSeen: (name: Name) => void) {}

  /** いまの位置で見えていれば、まだなら1回だけ知らせる。知らせたら true。 */
  check(name: Name, rect: { readonly top: number; readonly bottom: number; readonly height: number }, viewportHeight: number): boolean {
    if (this.#seen.has(name) || !sectionSeen(rect, viewportHeight)) return false;
    this.#seen.add(name);
    this.onSeen(name);
    return true;
  }

  get done(): number { return this.#seen.size; }
}

/** 体験カードの置き場所から、その場の流入（一覧・記事・ホストのページ）。 */
export function placeSource(place: MetricPlace): ClassifiedSource {
  return { source: place === "article" ? "niho_article" : place === "host" ? "niho_host" : "niho_list" };
}

export function isMetricPlace(value: string | undefined): value is MetricPlace {
  return typeof value === "string" && (METRIC_PLACES as readonly string[]).includes(value);
}

/** 体験の詳細のリンク（`/experiences/<slug>`・`/ja/experiences/<slug>`）から slug。ほかは null。 */
export function experienceSlugOfHref(href: string, origin: string): string | null {
  try {
    const url = new URL(href, origin);
    if (url.origin !== origin) return null;
    const match = /^(?:\/ja)?\/experiences\/([^/]+)\/?$/.exec(url.pathname);
    return match ? decodeURIComponent(match[1]!) : null;
  } catch { return null; }
}

/** テスト用：on/off をページの印の代わりに決める（undefined でページの印に戻す）。ためたものと覚えたものも消す。 */
export function resetTravelerMetricsForTest(options?: { readonly enabled: boolean; readonly embed?: boolean }): void {
  override = options === undefined ? undefined : options.enabled ? { embed: options.embed ?? false } : null;
  queue = []; if (timer) clearTimeout(timer); timer = null; memoryVisitor = null; seenPath = null; beforePath = null; memorySources.clear(); memoryDateSearches.clear();
}
