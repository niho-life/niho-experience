import "server-only";
import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { TravelerMetricsRepository, type TravelerMetricRecord } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { experiencePool } from "@/lib/experience/store-server";
import { fromThisSite, publicEmpty, readPublicJsonObject } from "@/lib/experience/public-http";
import { METRIC_BODY_LIMIT, parseMetricBatch, type MetricEvent } from "./events";

/*
 * POST /api/public/metrics（#945、docs/host-analytics.md）：旅行者の画面のできごとを、人を特定せずに数える受け口。
 * 何が来ても、旅行者の画面には何も返さない（204）。捨てるもの：ほかのサイトからの送信（403）、大きすぎる本文（413）、
 * 形の違う本文（400）、トラッキングしない（DNT・GPC）の送信、ロボット、速すぎる送信、知らない体験。
 * IP アドレスは、速すぎる送信の判定のために、この処理のメモリの中で鍵つきの digest にして使うだけ。保存も記録もしない。
 */

/** 1分のうちに1つの送り元から受け取るできごとの上限。越えた分は捨てる（数えない）。 */
export const METRIC_RATE_PER_MINUTE = 120;
const RATE_WINDOW_MS = 60_000;
const RATE_KEYS_MAX = 10_000;
const SLUG_CACHE_MS = 10 * 60_000;
const SLUG_CACHE_MAX = 2_000;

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

/** 処理のメモリの中だけの、1分ごとの数え方。キーは鍵つきの digest か、タブの印。保存しない。 */
export class MetricRateLimiter {
  readonly #counts = new Map<string, { windowStart: number; count: number }>();
  constructor(private readonly limit = METRIC_RATE_PER_MINUTE, private readonly now: Clock = Date.now) {}

  /** `events` 件を受け取ってよいか（よい分だけ数に足す）。 */
  allow(key: string, events: number): boolean {
    const at = this.now();
    const current = this.#counts.get(key);
    if (!current || at - current.windowStart >= RATE_WINDOW_MS) {
      if (this.#counts.size >= RATE_KEYS_MAX) {
        for (const [stale, value] of this.#counts) if (at - value.windowStart >= RATE_WINDOW_MS) this.#counts.delete(stale);
        if (this.#counts.size >= RATE_KEYS_MAX) this.#counts.clear();
      }
      if (events > this.limit) return false;
      this.#counts.set(key, { windowStart: at, count: events });
      return true;
    }
    if (current.count + events > this.limit) return false;
    current.count += events;
    return true;
  }
}

/** Cloudflare が上書きする送り元の IP（X-Forwarded-For は使わない）から、鍵つきの digest。鍵か IP が無ければ null。 */
export function metricSenderDigest(headers: Headers, hmacKey: string): string | null {
  const address = headers.get("cf-connecting-ip")?.trim() ?? "";
  if (!address || isIP(address) === 0 || Buffer.byteLength(hmacKey, "utf8") < 32) return null;
  return createHmac("sha256", hmacKey).update("experience-metrics-sender:v1\0").update(address).digest("hex");
}

export interface MetricProductResolver {
  publicProductBySlug(slug: string): Promise<{ readonly providerId: string; readonly productId: string } | null>;
}
export interface MetricRecorder {
  record(records: readonly TravelerMetricRecord[]): Promise<number>;
}

/** slug から体験を引く。公開ページの slug は滅多に変わらないので、しばらく覚えておく（知らない slug も）。 */
export class CachedProductResolver implements MetricProductResolver {
  readonly #cache = new Map<string, { at: number; value: { readonly providerId: string; readonly productId: string } | null }>();
  constructor(private readonly inner: MetricProductResolver, private readonly now: Clock = Date.now) {}

  async publicProductBySlug(slug: string) {
    const at = this.now();
    const hit = this.#cache.get(slug);
    if (hit && at - hit.at < SLUG_CACHE_MS) return hit.value;
    const value = await this.inner.publicProductBySlug(slug);
    if (this.#cache.size >= SLUG_CACHE_MAX) this.#cache.clear();
    this.#cache.set(slug, { at, value });
    return value;
  }
}

export interface MetricsDependencies {
  readonly enabled?: boolean;
  readonly resolver?: MetricProductResolver | null;
  readonly recorder?: MetricRecorder | null;
  readonly limiter?: MetricRateLimiter;
  readonly hmacKey?: string;
}

const state = globalThis as typeof globalThis & { __nihoMetricLimiter?: MetricRateLimiter; __nihoMetricResolver?: CachedProductResolver };

function defaultDependencies(): Required<Pick<MetricsDependencies, "resolver" | "recorder" | "limiter">> {
  state.__nihoMetricLimiter ??= new MetricRateLimiter();
  const pool = experiencePool();
  if (!pool) return { resolver: null, recorder: null, limiter: state.__nihoMetricLimiter };
  const repository = new TravelerMetricsRepository(pool);
  state.__nihoMetricResolver ??= new CachedProductResolver(repository);
  return { resolver: state.__nihoMetricResolver, recorder: repository, limiter: state.__nihoMetricLimiter };
}

function recordOf(event: MetricEvent, product: { readonly providerId: string; readonly productId: string }, visitor: string): TravelerMetricRecord {
  return {
    providerId: product.providerId, productId: product.productId, locale: event.lg, source: event.s, shareLink: event.l ?? "",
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

  const defaults = dependencies.resolver === undefined || dependencies.recorder === undefined || dependencies.limiter === undefined ? defaultDependencies() : null;
  const limiter = dependencies.limiter ?? defaults!.limiter;
  const sender = metricSenderDigest(request.headers, dependencies.hmacKey ?? process.env.EXPERIENCE_CHECKOUT_IP_HMAC_KEY ?? "") ?? `visitor:${batch.v}`;
  if (!limiter.allow(sender, batch.events.length)) return publicEmpty(204);

  const resolver = dependencies.resolver === undefined ? defaults!.resolver : dependencies.resolver;
  const recorder = dependencies.recorder === undefined ? defaults!.recorder : dependencies.recorder;
  // mock mode（DB が無い）：送られたことだけを受け、何も残さない。
  if (!resolver || !recorder) return publicEmpty(config.apiMode === "mock" ? 204 : 503);
  try {
    const products = new Map<string, Awaited<ReturnType<MetricProductResolver["publicProductBySlug"]>>>();
    for (const slug of new Set(batch.events.map((event) => event.x))) products.set(slug, await resolver.publicProductBySlug(slug));
    const records = batch.events.flatMap((event) => {
      const product = products.get(event.x);
      return product ? [recordOf(event, product, batch.v)] : [];
    });
    if (records.length) await recorder.record(records);
    return publicEmpty(204);
  } catch (error) {
    // 送られた中身はログに書かない（種類だけ）。
    console.error("[traveler-metrics] could not record", error instanceof Error ? error.name : "unknown");
    return publicEmpty(503);
  }
}
