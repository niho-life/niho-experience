import { describe, expect, it } from "vitest";
import { TRAVELER_METRIC_BATCH_LIMIT, TRAVELER_METRIC_EVENTS, TRAVELER_METRIC_SOURCES } from "@niho-experience/experience-store";
import { bookingTrafficSource, classifySource, METRIC_BATCH_LIMIT, METRIC_EVENTS, METRIC_SOURCES, metricDetailValid, parseMetricBatch, sourceOfInternalPath, sourceOfReferrerHost, sourceOfUtm } from "./events";

const V = "0123456789abcdef";
const view = { e: "view", x: "tea-walk", lg: "en", s: "direct" };

describe("送る形と、store の表の語が揃っている（#945）", () => {
  it("できごと・流入の分類・1回の件数の上限が同じ", () => {
    expect([...METRIC_EVENTS]).toEqual([...TRAVELER_METRIC_EVENTS]);
    expect([...METRIC_SOURCES]).toEqual([...TRAVELER_METRIC_SOURCES]);
    expect(METRIC_BATCH_LIMIT).toBe(TRAVELER_METRIC_BATCH_LIMIT);
  });
});

describe("送られてきた本文（#945）", () => {
  it("印と、形どおりのできごとだけを受け取る", () => {
    expect(parseMetricBatch({ v: V, events: [view] })).toEqual({ v: V, events: [view] });
    const all = [
      view,
      { e: "dates_open", x: "tea-walk", lg: "ja", s: "niho_list" },
      { e: "date_pick", x: "tea-walk", lg: "en", s: "instagram", d: "2026-12-12:open", g: 2 },
      { e: "date_pick", x: "tea-walk", lg: "en", s: "search", d: "2026-12-13:full" },
      { e: "checkout_start", x: "tea-walk", lg: "en", s: "share_link", l: "ig7k2abc" },
      { e: "section", x: "tea-walk", lg: "en", s: "direct", d: "reviews" },
      { e: "dwell", x: "tea-walk", lg: "en", s: "direct", d: "180" },
      { e: "impression", x: "tea-walk", lg: "en", s: "niho_list", d: "category" },
      { e: "card_click", x: "tea-walk", lg: "ja", s: "niho_article", d: "article" },
    ];
    expect(parseMetricBatch({ v: V, events: all })?.events).toHaveLength(all.length);
  });

  it("形の違うできごとは、その1件だけを捨てる。全部だめなら本文ごと受け取らない", () => {
    const bad = [
      { ...view, e: "purchase" }, { ...view, x: "../admin" }, { ...view, x: "" }, { ...view, lg: "fr" }, { ...view, s: "https://evil.example" },
      { ...view, l: "ig7k2abc" }, { ...view, s: "share_link", l: "UPPER" }, { ...view, d: "x" }, { ...view, g: 2 }, { ...view, url: "/experiences/a?q=secret" },
      { e: "date_pick", x: "a", lg: "en", s: "direct", d: "2026-13-45:open" }, { e: "date_pick", x: "a", lg: "en", s: "direct", d: "2026-12-12:sold" },
      { e: "date_pick", x: "a", lg: "en", s: "direct", d: "2026-12-12:open", g: 0 }, { e: "date_pick", x: "a", lg: "en", s: "direct", d: "2026-12-12:open:x" },
      { e: "section", x: "a", lg: "en", s: "direct", d: "footer" }, { e: "dwell", x: "a", lg: "en", s: "direct", d: "15" },
      { e: "impression", x: "a", lg: "en", s: "niho_list", d: "sidebar" }, "text", null, [],
    ];
    expect(parseMetricBatch({ v: V, events: [view, ...bad] })?.events).toEqual([view]);
    expect(parseMetricBatch({ v: V, events: bad })).toBeNull();
  });

  it("印の形・件数・ほかの項目が違う本文は受け取らない", () => {
    for (const body of [
      null, [], "x", { v: "short", events: [view] }, { v: "ZZZZZZZZZZZZZZZZ", events: [view] }, { v: V, events: [] },
      { v: V, events: Array.from({ length: 31 }, () => view) }, { v: V, events: [view], ip: "203.0.113.1" }, { v: V },
    ]) expect(parseMetricBatch(body)).toBeNull();
  });

  it("区切りの形はできごとごと", () => {
    expect(metricDetailValid("view", undefined, undefined)).toBe(true);
    expect(metricDetailValid("view", "x", undefined)).toBe(false);
    expect(metricDetailValid("date_pick", "2026-02-29:open", undefined)).toBe(false);
    expect(metricDetailValid("date_pick", "2028-02-29:none", 1)).toBe(true);
    expect(metricDetailValid("dwell", "10", undefined)).toBe(true);
  });

  it("一覧で日付を絞り込んだ（date_search、#965）も、日付を選んだと同じ形：日付:空き具合、人数は任意", () => {
    expect(metricDetailValid("date_search", "2026-12-12:none", undefined)).toBe(true);
    expect(metricDetailValid("date_search", "2026-12-12:full", 2)).toBe(true);
    expect(metricDetailValid("date_search", "2026-12-12:open", 100)).toBe(false);
    expect(metricDetailValid("date_search", "2026-12-12", undefined)).toBe(false);
    expect(metricDetailValid("date_search", undefined, undefined)).toBe(false);
    expect(parseMetricBatch({ v: "0123456789abcdef", events: [{ e: "date_search", x: "tea-walk", lg: "ja", s: "niho_list", d: "2026-12-12:none", g: 2 }] })?.events)
      .toEqual([{ e: "date_search", x: "tea-walk", lg: "ja", s: "niho_list", d: "2026-12-12:none", g: 2 }]);
  });
});

describe("流入の分類（#945）：ホスト名と utm・共有リンクの印だけから", () => {
  const base = { search: "", referrer: "", previousPath: null, embed: false, siteHost: "travel.niho.life" } as const;

  it("共有リンクの印が一番。次に utm、この画面の中の前のページ、referrer のホスト名、埋め込み、直接", () => {
    expect(classifySource({ ...base, search: "?l=ig7k2abc&utm_source=google", referrer: "https://www.google.com/" })).toEqual({ source: "share_link", shareLink: "ig7k2abc" });
    expect(classifySource({ ...base, search: "?utm_source=instagram&utm_medium=social", referrer: "https://www.google.com/" })).toEqual({ source: "instagram" });
    expect(classifySource({ ...base, previousPath: "/ja/guides/rainy-kamakura", referrer: "https://www.google.com/" })).toEqual({ source: "niho_article" });
    expect(classifySource({ ...base, referrer: "https://l.instagram.com/?u=secret" })).toEqual({ source: "instagram" });
    expect(classifySource({ ...base, embed: true })).toEqual({ source: "partner" });
    expect(classifySource(base)).toEqual({ source: "direct" });
  });

  it("形の違う印や utm は使わない", () => {
    expect(classifySource({ ...base, search: "?l=../x" })).toEqual({ source: "direct" });
    expect(classifySource({ ...base, search: "?utm_source=%3Cscript%3E" })).toEqual({ source: "direct" });
    expect(classifySource({ ...base, referrer: "not a url" })).toEqual({ source: "direct" });
  });

  it("referrer のホスト名から（パスや検索語は見ない）", () => {
    const host = (name: string) => sourceOfReferrerHost(name, "travel.niho.life");
    for (const name of ["www.google.com", "google.co.jp", "www.bing.com", "search.yahoo.co.jp", "duckduckgo.com"]) expect(host(name), name).toBe("search");
    expect(host("www.instagram.com")).toBe("instagram");
    expect(host("t.co")).toBe("x");
    expect(host("x.com")).toBe("x");
    expect(host("m.facebook.com")).toBe("facebook");
    expect(host("liff.line.me")).toBe("line");
    expect(host("www.tiktok.com")).toBe("tiktok");
    expect(host("www.youtube.com")).toBe("other_social");
    expect(host("travel.niho.life")).toBe("niho_list");
    expect(host("example.com")).toBe("other");
    expect(host("notgoogle.com")).toBe("other");
    expect(host("evilinstagram.com")).toBe("other");
  });

  it("utm：ホストの予約リンクは共有リンク、ホストのサイトへの埋め込みはパートナー", () => {
    expect(sourceOfUtm({ source: "provider", medium: "referral" })).toBe("share_link");
    expect(sourceOfUtm({ source: "provider", medium: "embed" })).toBe("partner");
    expect(sourceOfUtm({ source: "partner-site", medium: "partner" })).toBe("partner");
    expect(sourceOfUtm({ source: "ig" })).toBe("instagram");
    expect(sourceOfUtm({ source: "google", medium: "cpc" })).toBe("search");
    expect(sourceOfUtm({ source: "newsletter", medium: "email" })).toBe("other");
    expect(sourceOfUtm({})).toBeNull();
  });

  it("この画面の中の前のページ：記事・ホストのページ・それ以外（一覧・トップ・カテゴリー・ほかの体験）", () => {
    expect(sourceOfInternalPath("/guides/a")).toBe("niho_article");
    expect(sourceOfInternalPath("/ja/guides")).toBe("niho_article");
    expect(sourceOfInternalPath("/ja/people/someone")).toBe("niho_host");
    for (const path of ["/", "/ja", "/experiences", "/ja/experiences", "/experiences/other-walk"]) expect(sourceOfInternalPath(path), path).toBe("niho_list");
  });
});

describe("予約の流入を、同じ分類で読む（#945。読み取りだけ）", () => {
  it("共有リンクの印・utm・埋め込み・どれも無ければ直接", () => {
    expect(bookingTrafficSource({ utm: { utm_source: "share", utm_medium: "share_link", utm_content: "ig7k2abc" }, salesChannel: "SITE" })).toEqual({ source: "share_link", shareLink: "ig7k2abc" });
    expect(bookingTrafficSource({ utm: { utm_source: "instagram", utm_medium: "social" }, salesChannel: "SITE" })).toEqual({ source: "instagram" });
    expect(bookingTrafficSource({ utm: { utm_source: "provider", utm_medium: "referral" }, salesChannel: "SITE" })).toEqual({ source: "share_link" });
    expect(bookingTrafficSource({ utm: { utm_source: "provider", utm_medium: "embed" }, salesChannel: "EMBED" })).toEqual({ source: "partner" });
    expect(bookingTrafficSource({ utm: null, salesChannel: "EMBED" })).toEqual({ source: "partner" });
    expect(bookingTrafficSource({ utm: null, salesChannel: "SITE" })).toEqual({ source: "direct" });
    expect(bookingTrafficSource({ utm: {}, salesChannel: null })).toEqual({ source: "direct" });
  });

  it("形の違う印は共有リンクとして読まない", () => {
    expect(bookingTrafficSource({ utm: { utm_source: "share", utm_medium: "share_link", utm_content: "x" }, salesChannel: "SITE" })).toEqual({ source: "share_link" });
    expect(bookingTrafficSource({ utm: { utm_source: "Bad Value" }, salesChannel: "SITE" })).toEqual({ source: "direct" });
  });
});
