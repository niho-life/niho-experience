import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TravelerMetricRecord } from "@niho-experience/experience-store";

const state = vi.hoisted(() => ({ config: { siteUrl: "https://travel.example.test", travelerMetricsEnabled: true, apiMode: "http" } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: state.config }));
vi.mock("@/lib/experience/store-server", () => ({ experiencePool: () => null }));

import { CachedProductResolver, doNotCount, isRobotUserAgent, MetricRateLimiter, metricSenderDigest, travelerMetricsResponse, type MetricsDependencies } from "./server";

const V = "0123456789abcdef";
const BROWSER = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const KEY = "k".repeat(32);

function request(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("https://travel.example.test/api/public/metrics", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://travel.example.test", "sec-fetch-site": "same-origin", "user-agent": BROWSER, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function deps(overrides: Partial<MetricsDependencies> = {}) {
  const recorded: TravelerMetricRecord[][] = [];
  const resolver = { publicProductBySlug: vi.fn(async (slug: string) => (slug === "tea-walk" ? { providerId: "provider-a", productId: "product-a" } : null)) };
  const recorder = { record: vi.fn(async (records: readonly TravelerMetricRecord[]) => { recorded.push([...records]); return records.length; }) };
  return { recorded, resolver, recorder, value: { enabled: true, resolver, recorder, limiter: new MetricRateLimiter(), hmacKey: KEY, ...overrides } satisfies MetricsDependencies };
}

const batch = (events: unknown[] = [{ e: "view", x: "tea-walk", lg: "ja", s: "instagram" }]) => ({ v: V, events });

beforeEach(() => {
  state.config.travelerMetricsEnabled = true;
  state.config.apiMode = "http";
});

describe("POST /api/public/metrics（#945）", () => {
  it("体験・言語・流入・できごと・区切り・印だけを、体験の提供者と商品に結んで残す", async () => {
    const d = deps();
    const response = await travelerMetricsResponse(request(batch([
      { e: "view", x: "tea-walk", lg: "ja", s: "share_link", l: "ig7k2abc" },
      { e: "date_pick", x: "tea-walk", lg: "ja", s: "share_link", l: "ig7k2abc", d: "2026-12-12:open", g: 2 },
    ]), { "cf-connecting-ip": "203.0.113.7" }), d.value);
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(d.recorded).toEqual([[
      { providerId: "provider-a", productId: "product-a", locale: "ja", source: "share_link", shareLink: "ig7k2abc", event: "view", detail: "", guests: null, visitor: V },
      { providerId: "provider-a", productId: "product-a", locale: "ja", source: "share_link", shareLink: "ig7k2abc", event: "date_pick", detail: "2026-12-12:open", guests: 2, visitor: V },
    ]]);
    // IP アドレスも、その digest も、残すものに入らない
    expect(JSON.stringify(d.recorded)).not.toMatch(/203\.0\.113\.7|ip/i);
  });

  it("知らない体験のできごとは数えない（ほかは数える）", async () => {
    const d = deps();
    await travelerMetricsResponse(request(batch([{ e: "view", x: "no-such-walk", lg: "en", s: "direct" }, { e: "view", x: "tea-walk", lg: "en", s: "direct" }])), d.value);
    expect(d.recorded.flat().map((record) => record.productId)).toEqual(["product-a"]);
    const none = deps();
    expect((await travelerMetricsResponse(request(batch([{ e: "view", x: "no-such-walk", lg: "en", s: "direct" }])), none.value)).status).toBe(204);
    expect(none.recorder.record).not.toHaveBeenCalled();
  });

  it("off なら 404。ほかのサイトからの送信は 403", async () => {
    state.config.travelerMetricsEnabled = false;
    expect((await travelerMetricsResponse(request(batch()), { ...deps().value, enabled: undefined })).status).toBe(404);
    const d = deps();
    expect((await travelerMetricsResponse(request(batch(), { origin: "https://evil.example" }), d.value)).status).toBe(403);
    expect((await travelerMetricsResponse(request(batch(), { "sec-fetch-site": "cross-site" }), d.value)).status).toBe(403);
    expect(d.recorder.record).not.toHaveBeenCalled();
  });

  it("DNT・GPC・ロボットは、中身を読まずに捨てる", async () => {
    const d = deps();
    const cases: Record<string, string>[] = [{ dnt: "1" }, { "sec-gpc": "1" }, { "user-agent": "Googlebot/2.1 (+http://www.google.com/bot.html)" }, { "user-agent": "HeadlessChrome/120" }, { "user-agent": "" }];
    for (const headers of cases) {
      expect((await travelerMetricsResponse(request(batch(), headers), d.value)).status, JSON.stringify(headers)).toBe(204);
    }
    expect(d.recorder.record).not.toHaveBeenCalled();
    expect(doNotCount(new Headers({ dnt: "0" }))).toBe(false);
    expect(isRobotUserAgent(BROWSER)).toBe(false);
  });

  it("大きすぎる本文は 413、形の違う本文は 400", async () => {
    const d = deps();
    expect((await travelerMetricsResponse(request("x".repeat(9_000)), d.value)).status).toBe(413);
    expect((await travelerMetricsResponse(request("{not json"), d.value)).status).toBe(400);
    expect((await travelerMetricsResponse(request({ v: "bad", events: [] }), d.value)).status).toBe(400);
    expect(d.recorder.record).not.toHaveBeenCalled();
  });

  it("速すぎる送信は捨てる（1分に120件まで）。送り元は IP の鍵つき digest、無ければタブの印", async () => {
    const d = deps({ limiter: new MetricRateLimiter(3) });
    const events = [{ e: "view", x: "tea-walk", lg: "en", s: "direct" }, { e: "dwell", x: "tea-walk", lg: "en", s: "direct", d: "10" }];
    await travelerMetricsResponse(request(batch(events), { "cf-connecting-ip": "203.0.113.7" }), d.value);
    await travelerMetricsResponse(request(batch(events), { "cf-connecting-ip": "203.0.113.7" }), d.value);
    await travelerMetricsResponse(request(batch(events), { "cf-connecting-ip": "198.51.100.1" }), d.value);
    expect(d.recorder.record).toHaveBeenCalledTimes(2);
    expect(metricSenderDigest(new Headers({ "cf-connecting-ip": "203.0.113.7" }), KEY)).toMatch(/^[0-9a-f]{64}$/);
    expect(metricSenderDigest(new Headers({ "x-forwarded-for": "203.0.113.7" }), KEY)).toBeNull();
    expect(metricSenderDigest(new Headers({ "cf-connecting-ip": "203.0.113.7" }), "short")).toBeNull();
  });

  it("1分ごとに数え直す", () => {
    let now = 0;
    const limiter = new MetricRateLimiter(2, () => now);
    expect(limiter.allow("a", 2)).toBe(true);
    expect(limiter.allow("a", 1)).toBe(false);
    now = 60_000;
    expect(limiter.allow("a", 1)).toBe(true);
    expect(limiter.allow("b", 3)).toBe(false);
  });

  it("DB が無い：mock mode は受けて何も残さない、http mode は 503。残せないときは中身をログに書かない", async () => {
    state.config.apiMode = "mock";
    expect((await travelerMetricsResponse(request(batch()), { enabled: true, resolver: null, recorder: null, limiter: new MetricRateLimiter() })).status).toBe(204);
    state.config.apiMode = "http";
    expect((await travelerMetricsResponse(request(batch()), { enabled: true, resolver: null, recorder: null, limiter: new MetricRateLimiter() })).status).toBe(503);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const d = deps();
    d.recorder.record.mockRejectedValueOnce(Object.assign(new Error("connection lost: tea-walk ig7k2abc"), { name: "DatabaseError" }));
    expect((await travelerMetricsResponse(request(batch([{ e: "view", x: "tea-walk", lg: "en", s: "share_link", l: "ig7k2abc" }])), d.value)).status).toBe(503);
    expect(JSON.stringify(error.mock.calls)).not.toMatch(/tea-walk|ig7k2abc/);
    error.mockRestore();
  });

  it("slug から体験を引いたものは、しばらく覚える（知らない slug も）", async () => {
    let now = 0;
    const inner = { publicProductBySlug: vi.fn(async (slug: string) => (slug === "tea-walk" ? { providerId: "p", productId: "x" } : null)) };
    const cached = new CachedProductResolver(inner, () => now);
    await cached.publicProductBySlug("tea-walk");
    await cached.publicProductBySlug("tea-walk");
    await cached.publicProductBySlug("no-such");
    await cached.publicProductBySlug("no-such");
    expect(inner.publicProductBySlug).toHaveBeenCalledTimes(2);
    now = 11 * 60_000;
    await cached.publicProductBySlug("tea-walk");
    expect(inner.publicProductBySlug).toHaveBeenCalledTimes(3);
  });
});
