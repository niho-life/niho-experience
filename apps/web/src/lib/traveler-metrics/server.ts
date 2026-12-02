import "server-only";
import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { TravelerMetricsRepository, type TravelerMetricRecord, type TravelerMetricTargets } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { experiencePool } from "@/lib/experience/store-server";
import { fromThisSite, publicEmpty, readPublicJsonObject } from "@/lib/experience/public-http";
import { METRIC_BODY_LIMIT, METRIC_DATE_EVENTS, parseMetricBatch, type MetricEvent } from "./events";

/*
 * POST /api/public/metrics（#945、docs/host-analytics.md）：旅行者の画面のできごとを、人を特定せずに数える受け口。
 * 何が来ても、旅行者の画面には何も返さない（204）。捨てるもの：ほかのサイトからの送信（403）、大きすぎる本文（413）、
 * 形の違う本文（400）、トラッキングしない（DNT・GPC）の送信、ロボット、速すぎる送信、知らない体験、ありえない日付。
 * 無い共有リンクの印（その体験・提供者のものでない印）は、印だけを落とす（2年残る日ごとの表を、外から増やさせない）。
 * IP アドレスは、速すぎる送信の判定のために、この処理のメモリの中で鍵つきの digest にして使うだけ。保存も記録もしない。
 * DB は予約と同じ接続の pool を使うので、計測の読み書きは同時にいくつまでと決め、越えたら捨てる（予約の接続を奪わない）。
 */

/** 1分のうちに1つの送り元から受け取るできごとの上限。越えた分は捨てる（数えない）。 */
export const METRIC_RATE_PER_MINUTE = 120;
/** 送り元が分からない（Cloudflare を通っていない）送信は、全員で1つのこの上限（1分）。本番では起きない。 */
export const METRIC_RATE_UNIDENTIFIED_PER_MINUTE = 30;
/** この処理で同時に走らせる、計測の DB の読み書きの数。越えた送信は捨てる。 */
export const METRIC_DB_CONCURRENCY = 2;
/** date_pick・date_search の日付として受け取る範囲（日本時間の今日から）。 */
export const METRIC_DATE_PICK_RANGE = Object.freeze({ pastDays: 1, futureDays: 400 });
const RATE_WINDOW_MS = 60_000;
const RATE_KEYS_MAX = 10_000;
const CACHE_MS = 10 * 60_000;
const CACHE_MAX = 2_000;
const UNIDENTIFIED = "unidentified";

/** よく知られたロボット・自動の取得（ブラウザーではないもの）。 */
const ROBOT = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|embedly|curl|wget|python-|java\/|go-http|okhttp|axios|node-fetch|httpclient|phantomjs|puppeteer|playwright|selenium/i;

export function isRobotUserAgent(userAgent: string | null): boolean {
  return !userAgent || ROBOT.test(userAgent);
}

/** DNT・GPC：ブラウザーが「トラッキングしない」と言っているなら数えない。 */
export function doNotCount(headers: Headers): boolean {
  return headers.get("dnt") === "1" || headers.get("sec-gpc") === "1";
}

type Clock = () => number;

/** 処理のメモリの中だけの、1分ごとの数え方。キーは鍵つきの digest（分からなければ全員で1つ）。保存しない。 */
export class MetricRateLimiter {
  readonly #counts = new Map<string, { windowStart: number; count: number }>();
  constructor(private readonly limit = METRIC_RATE_PER_MINUTE, private readonly now: Clock = Date.now, private readonly unidentifiedLimit = METRIC_RATE_UNIDENTIFIED_PER_MINUTE) {}

  /** `events` 件を受け取ってよいか（よい分だけ数に足す）。 */
  allow(key: string, events: number): boolean {
    const limit = key === UNIDENTIFIED ? this.unidentifiedLimit : this.limit;
    const at = this.now();
    const current = this.#counts.get(key);
    if (!current || at - current.windowStart >= RATE_WINDOW_MS) {
      if (this.#counts.size >= RATE_KEYS_MAX) {
        for (const [stale, value] of this.#counts) if (at - value.windowStart >= RATE_WINDOW_MS) this.#counts.delete(stale);
        if (this.#counts.size >= RATE_KEYS_MAX) this.#counts.clear();
      }
      if (events > limit) return false;
      this.#counts.set(key, { windowStart: at, count: events });
      return true;
    }
    if (current.count + events > limit) return false;
    current.count += events;
    return true;
  }
}

/**
 * 送り元の鍵：Cloudflare が上書きする `cf-connecting-ip`（X-Forwarded-For は使わない）を、予約の `checkoutIpDigest` と同じく
 * `cf-ray` があるときだけ、鍵つきの digest に（目的の違う接頭辞）。取れなければ null（全員で1つの低い上限になる）。
 */
export function metricSenderDigest(headers: Headers, hmacKey: string): string | null {
  const address = headers.get("cf-connecting-ip")?.trim() ?? "";
  const ray = headers.get("cf-ray")?.trim() ?? "";
  if (!address || isIP(address) === 0 || !/^[a-f\d]{16,32}-[a-z\d]{3}$/i.test(ray)) return null;
  if (Buffer.byteLength(hmacKey, "utf8") < 32) return null;
  return createHmac("sha256", hmacKey).update("experience-metrics-sender:v1\0").update(address).digest("hex");
}

/** date_pick・date_search の日付が、日本時間の今日 −1日〜+400日にあるか。 */
export function datePickInRange(detail: string | undefined, now: number): boolean {
  const day = detail?.split(":")[0];
  if (!day) return false;
  const picked = Date.parse(`${day}T00:00:00.000Z`);
  const today = Date.parse(`${new Date(now + 9 * 3_600_000).toISOString().slice(0, 10)}T00:00:00.000Z`);
  return picked >= today - METRIC_DATE_PICK_RANGE.pastDays * 86_400_000 && picked <= today + METRIC_DATE_PICK_RANGE.futureDays * 86_400_000;
}

export interface MetricTargetResolver {
  resolveTargets(slugs: readonly string[], shareLinks: readonly string[]): Promise<TravelerMetricTargets>;
}
export interface MetricRecorder {
  record(records: readonly TravelerMetricRecord[]): Promise<number>;
}

/** 古い順に捨てる、時間つきの覚え書き（LRU）。 */
class LruCache<V> {
  readonly #items = new Map<string, { at: number; value: V }>();
  constructor(private readonly max: number, private readonly ttl: number, private readonly now: Clock) {}
  get(key: string): { readonly value: V } | null {
    const hit = this.#items.get(key);
    if (!hit) return null;
    if (this.now() - hit.at >= this.ttl) { this.#items.delete(key); return null; }
    this.#items.delete(key);
    this.#items.set(key, hit);
    return { value: hit.value };
  }
  set(key: string, value: V): void {
    this.#items.delete(key);
    this.#items.set(key, { at: this.now(), value });
    while (this.#items.size > this.max) this.#items.delete(this.#items.keys().next().value!);
  }
  get size(): number { return this.#items.size; }
}

/** slug と共有リンクの印を、覚えているもの以外だけ、1回の送信につき1回で引く（知らない slug・無い印も覚える）。 */
export class CachedTargetResolver implements MetricTargetResolver {
  readonly #products: LruCache<{ readonly providerId: string; readonly productId: string } | null>;
  readonly #links: LruCache<{ readonly providerId: string; readonly productId: string | null } | null>;
  constructor(private readonly inner: MetricTargetResolver, now: Clock = Date.now, max = CACHE_MAX) {
    this.#products = new LruCache(max, CACHE_MS, now);
    this.#links = new LruCache(max, CACHE_MS, now);
  }

  async resolveTargets(slugs: readonly string[], shareLinks: readonly string[]): Promise<TravelerMetricTargets> {
    const products = new Map<string, { readonly providerId: string; readonly productId: string } | null>();
    const links = new Map<string, { readonly providerId: string; readonly productId: string | null } | null>();
    const missingSlugs: string[] = [];
    const missingLinks: string[] = [];
    for (const slug of new Set(slugs)) { const hit = this.#products.get(slug); if (hit) products.set(slug, hit.value); else missingSlugs.push(slug); }
    for (const link of new Set(shareLinks)) { const hit = this.#links.get(link); if (hit) links.set(link, hit.value); else missingLinks.push(link); }
    if (missingSlugs.length || missingLinks.length) {
      const fresh = await this.inner.resolveTargets(missingSlugs, missingLinks);
      for (const slug of missingSlugs) { const value = fresh.products.get(slug) ?? null; this.#products.set(slug, value); products.set(slug, value); }
      for (const link of missingLinks) { const value = fresh.shareLinks.get(link) ?? null; this.#links.set(link, value); links.set(link, value); }
    }
    return { products, shareLinks: links };
  }

  get cached(): number { return this.#products.size + this.#links.size; }
}

/** 同時に走らせる数の上限。空きが無ければ、待たずに「走らせない」。 */
export class MetricGate {
  #running = 0;
  constructor(private readonly max = METRIC_DB_CONCURRENCY) {}
  async run<T>(work: () => Promise<T>): Promise<{ readonly ran: true; readonly value: T } | { readonly ran: false }> {
    if (this.#running >= this.max) return { ran: false };
    this.#running += 1;
    try { return { ran: true, value: await work() }; }
    finally { this.#running -= 1; }
  }
}

export interface MetricsDependencies {
  readonly enabled?: boolean;
  readonly resolver?: MetricTargetResolver | null;
  readonly recorder?: MetricRecorder | null;
  readonly limiter?: MetricRateLimiter;
  readonly gate?: MetricGate;
  readonly hmacKey?: string;
  readonly now?: Clock;
}

const state = globalThis as typeof globalThis & { __nihoMetricLimiter?: MetricRateLimiter; __nihoMetricResolver?: CachedTargetResolver; __nihoMetricGate?: MetricGate };

function defaultDependencies() {
  state.__nihoMetricLimiter ??= new MetricRateLimiter();
  state.__nihoMetricGate ??= new MetricGate();
  const pool = experiencePool();
  if (!pool) return { resolver: null, recorder: null, limiter: state.__nihoMetricLimiter, gate: state.__nihoMetricGate };
  const repository = new TravelerMetricsRepository(pool);
  state.__nihoMetricResolver ??= new CachedTargetResolver(repository);
  return { resolver: state.__nihoMetricResolver, recorder: repository, limiter: state.__nihoMetricLimiter, gate: state.__nihoMetricGate };
}

/**
 * 残す1行。共有リンクの印は、その体験の提供者の印で、体験が同じ（またはホストのページへの印）ときだけ残す。違えば印だけを落とす。
 */
function recordOf(event: MetricEvent, product: { readonly providerId: string; readonly productId: string }, links: TravelerMetricTargets["shareLinks"], visitor: string): TravelerMetricRecord {
  const link = event.l ? links.get(event.l) ?? null : null;
  const linkMatches = link !== null && link.providerId === product.providerId && (link.productId === null || link.productId === product.productId);
  return {
    providerId: product.providerId, productId: product.productId, locale: event.lg, source: event.s, shareLink: linkMatches ? event.l! : "",
    event: event.e, detail: event.d ?? "", guests: event.g ?? null, visitor,
  };
}

export async function travelerMetricsResponse(request: Request, dependencies: MetricsDependencies = {}): Promise<Response> {
  if (!(dependencies.enabled ?? config.travelerMetricsEnabled)) return publicEmpty(404);
  if (!fromThisSite(request)) return publicEmpty(403);
  // 数えないものは、中身を読まずに捨てる（旅行者の画面には何も変わらない）。
  if (doNotCount(request.headers) || isRobotUserAgent(request.headers.get("user-agent"))) return publicEmpty(204);
  const body = await readPublicJsonObject(request, METRIC_BODY_LIMIT);
  if (!body.ok) return publicEmpty(body.tooLarge ? 413 : 400);
  const batch = parseMetricBatch(body.value);
  if (!batch) return publicEmpty(400);

  const now = (dependencies.now ?? Date.now)();
  const events = batch.events.filter((event) => !(METRIC_DATE_EVENTS as readonly string[]).includes(event.e) || datePickInRange(event.d, now));
  if (!events.length) return publicEmpty(204);

  const needsDefaults = dependencies.resolver === undefined || dependencies.recorder === undefined || dependencies.limiter === undefined || dependencies.gate === undefined;
  const defaults = needsDefaults ? defaultDependencies() : null;
  const limiter = dependencies.limiter ?? defaults!.limiter;
  const sender = metricSenderDigest(request.headers, dependencies.hmacKey ?? process.env.EXPERIENCE_CHECKOUT_IP_HMAC_KEY ?? "") ?? UNIDENTIFIED;
  if (!limiter.allow(sender, events.length)) return publicEmpty(204);

  const resolver = dependencies.resolver === undefined ? defaults!.resolver : dependencies.resolver;
  const recorder = dependencies.recorder === undefined ? defaults!.recorder : dependencies.recorder;
  // mock mode（DB が無い）：送られたことだけを受け、何も残さない。
  if (!resolver || !recorder) return publicEmpty(config.apiMode === "mock" ? 204 : 503);
  const gate = dependencies.gate ?? defaults!.gate;
  try {
    // 混んでいる（予約の接続を奪わないよう、計測の同時の読み書きが上限）ときは、走らせずに捨てる（数えない）。
    await gate.run(async () => {
      const targets = await resolver.resolveTargets(events.map((event) => event.x), events.flatMap((event) => (event.l ? [event.l] : [])));
      const records = events.flatMap((event) => {
        const product = targets.products.get(event.x);
        return product ? [recordOf(event, product, targets.shareLinks, batch.v)] : [];
      });
      if (records.length) await recorder.record(records);
    });
    return publicEmpty(204);
  } catch (error) {
    // 送られた中身はログに書かない（種類だけ）。
    console.error("[traveler-metrics] could not record", error instanceof Error ? error.name : "unknown");
    return publicEmpty(503);
  }
}
