import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TravelerMetricRecord, TravelerMetricTargets } from "@niho-experience/experience-store";

const state = vi.hoisted(() => ({ config: { siteUrl: "https://travel.example.test", travelerMetricsEnabled: true, apiMode: "http" } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: state.config }));
vi.mock("@/lib/experience/store-server", () => ({ experiencePool: () => null }));

import {
  CachedTargetResolver, metricDateInRange, doNotCount, isRobotUserAgent, MetricGate, MetricRateLimiter, metricSenderDigest, travelerMetricsResponse,
  type MetricsDependencies, type MetricTargetResolver,
} from "./server";

const V = "0123456789abcdef";
const BROWSER = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const KEY = "k".repeat(32);
const NOW = Date.parse("2026-12-02T03:00:00.000Z"); // 12:00 JST
const CF = (address: string) => ({ "cf-connecting-ip": address, "cf-ray": "8f1e2d3c4b5a6978-NRT" });

function request(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("https://travel.example.test/api/public/metrics", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://travel.example.test", "sec-fetch-site": "same-origin", "user-agent": BROWSER, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const PRODUCT = { providerId: "provider-a", productId: "product-a" };
function fakeResolver(links: Record<string, { providerId: string; productId: string | null }> = {}) {
  const resolveTargets = vi.fn(async (slugs: readonly string[], shareLinks: readonly string[]): Promise<TravelerMetricTargets> => ({
    products: new Map(slugs.map((slug) => [slug, slug === "tea-walk" ? PRODUCT : slug === "kimono-walk" ? { providerId: "provider-a", productId: "product-b" } : null])),
    shareLinks: new Map(shareLinks.map((link) => [link, links[link] ?? null])),
  }));
  return { resolveTargets } satisfies MetricTargetResolver;
}

function deps(overrides: Partial<MetricsDependencies> = {}, links: Record<string, { providerId: string; productId: string | null }> = {}) {
  const recorded: TravelerMetricRecord[][] = [];
  const resolver = fakeResolver(links);
  const recorder = { record: vi.fn(async (records: readonly TravelerMetricRecord[]) => { recorded.push([...records]); return records.length; }) };
  return { recorded, resolver, recorder, value: { enabled: true, resolver, recorder, limiter: new MetricRateLimiter(), gate: new MetricGate(), hmacKey: KEY, now: () => NOW, ...overrides } satisfies MetricsDependencies };
}

const batch = (events: unknown[] = [{ e: "view", x: "tea-walk", lg: "ja", s: "instagram" }]) => ({ v: V, events });

beforeEach(() => {
  state.config.travelerMetricsEnabled = true;
  state.config.apiMode = "http";
});

describe("POST /api/public/metrics（#945）", () => {
  it("体験・言語・流入・できごと・区切り・印だけを、体験の提供者と商品に結んで残す", async () => {
    const d = deps({}, { ig7k2abc: PRODUCT });
    const response = await travelerMetricsResponse(request(batch([
      { e: "view", x: "tea-walk", lg: "ja", s: "share_link", l: "ig7k2abc" },
      { e: "date_pick", x: "tea-walk", lg: "ja", s: "share_link", l: "ig7k2abc", d: "2026-12-12:open", g: 2 },
    ]), CF("203.0.113.7")), d.value);
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(d.recorded).toEqual([[
      { providerId: "provider-a", productId: "product-a", locale: "ja", source: "share_link", shareLink: "ig7k2abc", event: "view", detail: "", guests: null, visitor: V },
      { providerId: "provider-a", productId: "product-a", locale: "ja", source: "share_link", shareLink: "ig7k2abc", event: "date_pick", detail: "2026-12-12:open", guests: 2, visitor: V },
    ]]);
    // IP アドレスも、その digest も、残すものに入らない
    expect(JSON.stringify(d.recorded)).not.toMatch(/203\.0\.113\.7|ip/i);
  });

  it("slug と印は、1回の送信につき1回でまとめて引く（体験が30あっても1回）", async () => {
    const d = deps();
    const events = Array.from({ length: 30 }, (_, index) => ({ e: "impression", x: `walk-${index}`, lg: "en", s: "niho_list", d: "list" }));
    await travelerMetricsResponse(request(batch(events), CF("203.0.113.7")), d.value);
    expect(d.resolver.resolveTargets).toHaveBeenCalledOnce();
    expect(d.resolver.resolveTargets.mock.calls[0]![0]).toHaveLength(30);
    // 知らない体験だけなら、何も書かない
    expect(d.recorder.record).not.toHaveBeenCalled();
  });

  it("無い共有リンクの印・ほかの提供者や体験の印は、印だけを落として数える（日ごとの表を外から増やさせない）", async () => {
    const d = deps({}, { other111: { providerId: "provider-z", productId: null }, kimono11: { providerId: "provider-a", productId: "product-b" }, hostpage: { providerId: "provider-a", productId: null } });
    await travelerMetricsResponse(request(batch([
      { e: "view", x: "tea-walk", lg: "en", s: "share_link", l: "fake1234" },
      { e: "view", x: "tea-walk", lg: "en", s: "share_link", l: "other111" },
      { e: "view", x: "tea-walk", lg: "en", s: "share_link", l: "kimono11" },
      { e: "view", x: "tea-walk", lg: "en", s: "share_link", l: "hostpage" },
    ]), CF("203.0.113.7")), d.value);
    expect(d.recorded.flat().map((record) => [record.source, record.shareLink])).toEqual([["share_link", ""], ["share_link", ""], ["share_link", ""], ["share_link", "hostpage"]]);
  });

  it("date_pick・date_search の日付は、日本時間の今日 −1日〜+400日だけ", async () => {
    expect(metricDateInRange("2026-12-01:open", NOW)).toBe(true);
    expect(metricDateInRange("2026-11-30:open", NOW)).toBe(false);
    expect(metricDateInRange("2028-01-06:open", NOW)).toBe(true);
    expect(metricDateInRange("2028-01-07:open", NOW)).toBe(false);
    const d = deps();
    await travelerMetricsResponse(request(batch([
      { e: "date_pick", x: "tea-walk", lg: "en", s: "direct", d: "2099-12-31:open" },
      { e: "date_pick", x: "tea-walk", lg: "en", s: "direct", d: "2026-12-12:full" },
      { e: "date_search", x: "tea-walk", lg: "en", s: "niho_list", d: "2099-12-31:none" },
      { e: "date_search", x: "tea-walk", lg: "en", s: "niho_list", d: "2026-12-12:none" },
    ]), CF("203.0.113.7")), d.value);
    expect(d.recorded.flat().map((record) => [record.event, record.detail])).toEqual([["date_pick", "2026-12-12:full"], ["date_search", "2026-12-12:none"]]);
  });

  it("知らない体験のできごとは数えない（ほかは数える）", async () => {
    const d = deps();
    await travelerMetricsResponse(request(batch([{ e: "view", x: "no-such-walk", lg: "en", s: "direct" }, { e: "view", x: "tea-walk", lg: "en", s: "direct" }]), CF("203.0.113.7")), d.value);
    expect(d.recorded.flat().map((record) => record.productId)).toEqual(["product-a"]);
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

  it("速すぎる送信は捨てる。送り元は Cloudflare の IP（cf-ray があるときだけ）の鍵つき digest。送る側が決める印では数えない", async () => {
    const d = deps({ limiter: new MetricRateLimiter(3, () => NOW, 2) });
    const events = [{ e: "view", x: "tea-walk", lg: "en", s: "direct" }, { e: "dwell", x: "tea-walk", lg: "en", s: "direct", d: "10" }];
    await travelerMetricsResponse(request(batch(events), CF("203.0.113.7")), d.value);
    await travelerMetricsResponse(request(batch(events), CF("203.0.113.7")), d.value);
    await travelerMetricsResponse(request(batch(events), CF("198.51.100.1")), d.value);
    expect(d.recorder.record).toHaveBeenCalledTimes(2);
    // 送り元が分からない送信は、印を変えても、全員で1つの低い上限
    const anonymous = deps({ limiter: new MetricRateLimiter(100, () => NOW, 2) });
    await travelerMetricsResponse(request({ v: "1111111111111111", events: events.slice(0, 1) }), anonymous.value);
    await travelerMetricsResponse(request({ v: "2222222222222222", events: events.slice(0, 1) }), anonymous.value);
    await travelerMetricsResponse(request({ v: "3333333333333333", events: events.slice(0, 1) }), anonymous.value);
    expect(anonymous.recorder.record).toHaveBeenCalledTimes(2);
    expect(metricSenderDigest(new Headers(CF("203.0.113.7")), KEY)).toMatch(/^[0-9a-f]{64}$/);
    expect(metricSenderDigest(new Headers({ "cf-connecting-ip": "203.0.113.7" }), KEY)).toBeNull();
    expect(metricSenderDigest(new Headers({ "x-forwarded-for": "203.0.113.7", "cf-ray": "8f1e2d3c4b5a6978-NRT" }), KEY)).toBeNull();
    expect(metricSenderDigest(new Headers(CF("203.0.113.7")), "short")).toBeNull();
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

  it("計測の DB の読み書きが同時に上限まで走っていれば、待たずに捨てる（予約の接続を奪わない）", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const d = deps({ gate: new MetricGate(1) });
    d.recorder.record.mockImplementationOnce(async (records) => { await held; return records.length; });
    const first = travelerMetricsResponse(request(batch(), CF("203.0.113.7")), d.value);
    await vi.waitFor(() => expect(d.recorder.record).toHaveBeenCalledOnce());
    expect((await travelerMetricsResponse(request(batch(), CF("198.51.100.1")), d.value)).status).toBe(204);
    expect(d.resolver.resolveTargets).toHaveBeenCalledOnce();
    release();
    expect((await first).status).toBe(204);
  });

  it("DB が無い：mock mode は受けて何も残さない、http mode は 503。残せないときは中身をログに書かない", async () => {
    state.config.apiMode = "mock";
    expect((await travelerMetricsResponse(request(batch()), { ...deps().value, resolver: null, recorder: null })).status).toBe(204);
    state.config.apiMode = "http";
    expect((await travelerMetricsResponse(request(batch()), { ...deps().value, resolver: null, recorder: null })).status).toBe(503);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const d = deps();
    d.recorder.record.mockRejectedValueOnce(Object.assign(new Error("connection lost: tea-walk ig7k2abc"), { name: "DatabaseError" }));
    expect((await travelerMetricsResponse(request(batch([{ e: "view", x: "tea-walk", lg: "en", s: "share_link", l: "ig7k2abc" }]), CF("203.0.113.7")), d.value)).status).toBe(503);
    expect(JSON.stringify(error.mock.calls)).not.toMatch(/tea-walk|ig7k2abc/);
    error.mockRestore();
  });

  it("引いたものは覚える（知らない slug・無い印も）。古い順に捨て、全部は消さない（LRU）。10分で引き直す", async () => {
    let now = 0;
    const inner = fakeResolver({ ig7k2abc: PRODUCT });
    const cached = new CachedTargetResolver(inner, () => now, 3);
    await cached.resolveTargets(["tea-walk", "no-such"], ["ig7k2abc", "fake1234"]);
    await cached.resolveTargets(["tea-walk", "no-such"], ["ig7k2abc", "fake1234"]);
    expect(inner.resolveTargets).toHaveBeenCalledOnce();
    // 覚えていないものだけを引く
    await cached.resolveTargets(["tea-walk", "kimono-walk"], []);
    expect(inner.resolveTargets.mock.calls[1]).toEqual([["kimono-walk"], []]);
    // 上限（3）を越えると、いちばん使っていないものから捨てる。全部は消えない
    await cached.resolveTargets(["walk-x", "walk-y"], []);
    expect(cached.cached).toBeLessThanOrEqual(6);
    const before = inner.resolveTargets.mock.calls.length;
    await cached.resolveTargets(["walk-y"], []);
    expect(inner.resolveTargets.mock.calls.length).toBe(before);
    now = 11 * 60_000;
    await cached.resolveTargets(["walk-y"], []);
    expect(inner.resolveTargets.mock.calls.length).toBe(before + 1);
  });
});
