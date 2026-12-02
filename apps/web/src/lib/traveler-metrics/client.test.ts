import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { experienceSlugOfHref, experienceSource, noteTravelerPath, resetTravelerMetricsForTest, sectionSeen, SectionTracker, sendDateSearch, sendTravelerMetric } from "./client";

class MemoryStorage {
  readonly items = new Map<string, string>();
  getItem(key: string) { return this.items.get(key) ?? null; }
  setItem(key: string, value: string) { this.items.set(key, value); }
  removeItem(key: string) { this.items.delete(key); }
}

let storage: MemoryStorage;
let fetchMock: ReturnType<typeof vi.fn>;
let nav: { doNotTrack: string | null; globalPrivacyControl?: boolean };

function page(url: string, referrer = "") {
  const parsed = new URL(url);
  vi.stubGlobal("location", { origin: parsed.origin, hostname: parsed.hostname, pathname: parsed.pathname, search: parsed.search });
  vi.stubGlobal("document", { referrer, visibilityState: "visible", addEventListener: vi.fn(), querySelector: () => null });
}

beforeEach(() => {
  vi.useFakeTimers();
  storage = new MemoryStorage();
  fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
  nav = { doNotTrack: null };
  vi.stubGlobal("window", { sessionStorage: storage, addEventListener: vi.fn() });
  vi.stubGlobal("navigator", nav);
  vi.stubGlobal("fetch", fetchMock);
  page("https://travel.niho.life/experiences/tea-walk?l=ig7k2abc", "https://l.instagram.com/?u=secret-path");
  resetTravelerMetricsForTest({ enabled: true });
});

afterEach(() => {
  resetTravelerMetricsForTest();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const sent = () => fetchMock.mock.calls.map((call) => ({ url: call[0] as string, init: call[1] as RequestInit, body: JSON.parse((call[1] as RequestInit).body as string) }));

describe("送る側（#945）", () => {
  it("まとめて少しあとに、このサイトの受け口へ。keepalive・cookie なし・同じサイトの Origin", async () => {
    sendTravelerMetric({ event: "view", slug: "tea-walk", locale: "en" });
    sendTravelerMetric({ event: "dwell", slug: "tea-walk", locale: "en", detail: "10" });
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_500);
    const [call] = sent();
    expect(call!.url).toBe("/api/public/metrics");
    expect(call!.init).toMatchObject({ method: "POST", keepalive: true, credentials: "omit", referrerPolicy: "strict-origin" });
    expect(call!.body.v).toMatch(/^[0-9a-f]{16}$/);
    expect(call!.body.events).toEqual([
      { e: "view", x: "tea-walk", lg: "en", s: "share_link", l: "ig7k2abc" },
      { e: "dwell", x: "tea-walk", lg: "en", s: "share_link", l: "ig7k2abc", d: "10" },
    ]);
    // URL のパス・検索語・referrer のホスト名は、送るものに入らない
    expect(JSON.stringify(call!.body)).not.toMatch(/instagram\.com|secret|\/experiences|https?:/);
  });

  it("印はこのタブの sessionStorage に1つ（cookie・localStorage は使わない）。同じタブなら同じ印", async () => {
    sendTravelerMetric({ event: "view", slug: "tea-walk", locale: "en" });
    await vi.advanceTimersByTimeAsync(1_500);
    sendTravelerMetric({ event: "dates_open", slug: "tea-walk", locale: "en" });
    await vi.advanceTimersByTimeAsync(1_500);
    const [first, second] = sent();
    expect(first!.body.v).toBe(second!.body.v);
    expect(storage.items.get("niho.metrics.v")).toBe(first!.body.v);
  });

  it("DNT・GPC・off なら、印も作らず何も送らない", async () => {
    nav.doNotTrack = "1";
    sendTravelerMetric({ event: "view", slug: "tea-walk", locale: "en" });
    nav.doNotTrack = null;
    nav.globalPrivacyControl = true;
    sendTravelerMetric({ event: "view", slug: "tea-walk", locale: "en" });
    nav.globalPrivacyControl = false;
    resetTravelerMetricsForTest({ enabled: false });
    sendTravelerMetric({ event: "view", slug: "tea-walk", locale: "en" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(storage.items.size).toBe(0);
  });

  it("送れなくても何もしない（例外を出さない）", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    sendTravelerMetric({ event: "view", slug: "tea-walk", locale: "en" });
    await expect(vi.advanceTimersByTimeAsync(1_500)).resolves.not.toThrow();
  });

  it("体験に来た経路は、開いたときに決めてこのタブで覚える。日程や支払いへは同じ経路で数える。手がかりの無い開き直しでは変えない", () => {
    expect(experienceSource("tea-walk", true)).toEqual({ source: "share_link", shareLink: "ig7k2abc" });
    page("https://travel.niho.life/experiences/tea-walk/book");
    expect(experienceSource("tea-walk", false)).toEqual({ source: "share_link", shareLink: "ig7k2abc" });
    page("https://travel.niho.life/experiences/tea-walk");
    expect(experienceSource("tea-walk", true)).toEqual({ source: "share_link", shareLink: "ig7k2abc" });
    // この画面の中で、一覧から来た別の体験
    noteTravelerPath("/experiences");
    page("https://travel.niho.life/experiences/kimono-walk");
    expect(experienceSource("kimono-walk", true)).toEqual({ source: "niho_list" });
    // 埋め込み：パートナー
    resetTravelerMetricsForTest({ enabled: true, embed: true });
    page("https://travel.niho.life/embed/experiences/tea-walk/book");
    expect(experienceSource("tea-walk", true)).toEqual({ source: "partner" });
  });

  it("体験の詳細のリンクから slug（ほかのサイト・ほかのページは null）", () => {
    expect(experienceSlugOfHref("/experiences/tea-walk?date=2026-12-12", "https://travel.niho.life")).toBe("tea-walk");
    expect(experienceSlugOfHref("/ja/experiences/tea-walk", "https://travel.niho.life")).toBe("tea-walk");
    expect(experienceSlugOfHref("/experiences/tea-walk/book", "https://travel.niho.life")).toBeNull();
    expect(experienceSlugOfHref("/guides/a", "https://travel.niho.life")).toBeNull();
    expect(experienceSlugOfHref("https://evil.example/experiences/tea-walk", "https://travel.niho.life")).toBeNull();
  });
});

describe("節が見えたか（#945）：節の大きさによらない", () => {
  const VH = 800;
  const at = (top: number, height: number) => ({ top, bottom: top + height, height });

  it("画面の3倍以上長い節でも、画面の半分が入れば見えた（割合では届かない長さ）", () => {
    const tall = 3_000; // 画面の 3.75 倍：割合の最大は 0.267
    expect(sectionSeen(at(VH - 400, tall), VH)).toBe(true); // 400px 入った
    expect(sectionSeen(at(VH - 399, tall), VH)).toBe(false);
    expect(sectionSeen(at(-1_000, tall), VH)).toBe(true); // 画面いっぱい
    expect(sectionSeen(at(-(tall - 400), tall), VH)).toBe(true); // 終わりの 400px
    expect(sectionSeen(at(-20_000, 40_000), VH)).toBe(true); // とても長い節
  });

  it("短い節は、節の半分が入れば見えた。画面の外は見えていない", () => {
    expect(sectionSeen(at(VH - 100, 200), VH)).toBe(true);
    expect(sectionSeen(at(VH - 99, 200), VH)).toBe(false);
    expect(sectionSeen(at(-100, 200), VH)).toBe(true);
    expect(sectionSeen(at(VH + 10, 200), VH)).toBe(false);
    expect(sectionSeen(at(-300, 200), VH)).toBe(false);
  });

  it("節ごとに1回だけ知らせる（スクロールで何度判定しても）", () => {
    const seen: string[] = [];
    const tracker = new SectionTracker<"description" | "reviews">((name) => seen.push(name));
    const tall = 3_000;
    for (let top = VH; top > -tall; top -= 50) tracker.check("description", at(top, tall), VH);
    tracker.check("reviews", at(VH - 50, 600), VH);
    tracker.check("reviews", at(VH - 400, 600), VH);
    tracker.check("reviews", at(0, 600), VH);
    expect(seen).toEqual(["description", "reviews"]);
    expect(tracker.done).toBe(2);
  });
});

describe("一覧で日付を絞り込んだ（#965）", () => {
  it("体験と日ごとに、このタブで1回だけ：人数を替えても、一覧を開き直しても送り直さない。送った日はこのタブの sessionStorage だけに", async () => {
    page("https://travel.niho.life/experiences?date=2026-12-12");
    sendDateSearch({ slug: "tea-walk", date: "2026-12-12", detail: "2026-12-12:none", locale: "ja", guests: null });
    sendDateSearch({ slug: "tea-walk", date: "2026-12-12", detail: "2026-12-12:full", locale: "ja", guests: 5 });
    sendDateSearch({ slug: "dinner", date: "2026-12-12", detail: "2026-12-12:open", locale: "ja", guests: 2 });
    sendDateSearch({ slug: "tea-walk", date: "2026-12-13", detail: "2026-12-13:open", locale: "ja", guests: null });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(sent().flatMap((call) => call.body.events)).toEqual([
      { e: "date_search", x: "tea-walk", lg: "ja", s: "niho_list", d: "2026-12-12:none" },
      { e: "date_search", x: "dinner", lg: "ja", s: "niho_list", d: "2026-12-12:open", g: 2 },
      { e: "date_search", x: "tea-walk", lg: "ja", s: "niho_list", d: "2026-12-13:open" },
    ]);
    expect(storage.items.get("niho.metrics.d.tea-walk")).toBe("2026-12-12,2026-12-13");
    // 一覧を開き直しても（メモリが消えても）、このタブで送った日は送らない
    resetTravelerMetricsForTest({ enabled: true });
    sendDateSearch({ slug: "tea-walk", date: "2026-12-12", detail: "2026-12-12:open", locale: "ja", guests: null });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(sent()).toHaveLength(1);
  });

  it("off・DNT では送らず、何も覚えない", async () => {
    nav.doNotTrack = "1";
    sendDateSearch({ slug: "tea-walk", date: "2026-12-12", detail: "2026-12-12:none", locale: "en", guests: null });
    resetTravelerMetricsForTest({ enabled: false });
    sendDateSearch({ slug: "dinner", date: "2026-12-12", detail: "2026-12-12:none", locale: "en", guests: null });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(fetchMock).not.toHaveBeenCalled();
    expect([...storage.items.keys()]).toEqual([]);
  });
});
