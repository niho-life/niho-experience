"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { METRIC_DWELL_SECONDS, METRIC_SECTIONS, type MetricSection } from "@/lib/traveler-metrics/events";
import {
  experienceSlugOfHref, experienceSource, isMetricPlace, noteTravelerPath, placeSource, SectionTracker, sendTravelerMetric, TRAVELER_METRICS_MARK, travelerMetricsOn,
} from "@/lib/traveler-metrics/client";

/*
 * 旅行者の画面の計測（#945、docs/host-analytics.md）。旅行者には何も見せず、描画も操作も待たせない。
 * ・`TravelerMetricsSetup`：レイアウトに1つ。on/off、この画面の中の移動、体験カードの表示とクリック。
 * ・`TravelerMetricsView`：体験の詳細に1つ。開いた・見えた節・見えている時間。
 */

const CARD_PLACE = "[data-metrics-place]";
/** 体験の詳細のスマホの写真の帯（`MobileGalleryViewV1`）。 */
const MOBILE_PHOTOS = '[aria-roledescription="carousel"]';
/** 体験カード：置き場所の印の中の `article`、またはそれ自体が印の付いたカード（記事の中の体験の案内）。 */
const CARD = `${CARD_PLACE} article, [data-metrics-card]`;

/** 表示（半分以上見えたら1回）とクリックを数える体験カード：置き場所の印の中の、体験の詳細へのリンクを持つもの。 */
function observeCards(): () => void {
  const seen = new WeakSet<Element>();
  const origin = location.origin;
  const cardOf = (element: Element): { readonly slug: string; readonly place: string } | null => {
    const container = element.closest(CARD_PLACE) as HTMLElement | null;
    const place = container?.dataset.metricsPlace;
    if (!isMetricPlace(place)) return null;
    const link = element.querySelector("a[href]") as HTMLAnchorElement | null;
    const slug = link ? experienceSlugOfHref(link.getAttribute("href") ?? "", origin) : null;
    if (!slug) return null;
    // 一覧でカテゴリーを選んでいるときは「カテゴリ」。
    return { slug, place: place === "list" && new URLSearchParams(location.search).has("category") ? "category" : place };
  };
  const send = (event: "impression" | "card_click", card: { readonly slug: string; readonly place: string }) => {
    if (!isMetricPlace(card.place)) return;
    sendTravelerMetric({ event, slug: card.slug, locale: document.documentElement.lang === "ja" ? "ja" : "en", detail: card.place, source: placeSource(card.place) });
  };
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting || entry.intersectionRatio < 0.5 || seen.has(entry.target)) continue;
      seen.add(entry.target);
      observer.unobserve(entry.target);
      const card = cardOf(entry.target);
      if (card) send("impression", card);
    }
  }, { threshold: [0.5] });
  const watched = new WeakSet<Element>();
  const scan = () => {
    for (const article of document.querySelectorAll(CARD)) {
      if (watched.has(article)) continue;
      watched.add(article);
      observer.observe(article);
    }
  };
  scan();
  // 画面の書き換えのたびに探さない：まとめて、少しあとに1回。
  let pending: ReturnType<typeof setTimeout> | null = null;
  const mutations = new MutationObserver(() => { pending ??= setTimeout(() => { pending = null; scan(); }, 300); });
  mutations.observe(document.body, { childList: true, subtree: true });
  const click = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    const article = target?.closest(CARD);
    if (!article || !target?.closest("a[href]")) return;
    const card = cardOf(article);
    if (card) send("card_click", card);
  };
  document.addEventListener("click", click, { capture: true });
  return () => { if (pending) clearTimeout(pending); observer.disconnect(); mutations.disconnect(); document.removeEventListener("click", click, { capture: true }); };
}

/**
 * レイアウトに1つ。on のときだけ、ページに印（見えない要素）を描く：送る側は送るたびにこの印を読む（体験の詳細の部品は、
 * レイアウトより先に動くことがあるため、ここで設定を渡さない）。
 */
export function TravelerMetricsSetup({ enabled, embed = false }: { readonly enabled: boolean; readonly embed?: boolean }) {
  const pathname = usePathname();
  useEffect(() => { if (enabled && pathname) noteTravelerPath(pathname); }, [enabled, pathname]);
  useEffect(() => {
    if (!enabled || embed || !travelerMetricsOn() || typeof IntersectionObserver === "undefined" || typeof MutationObserver === "undefined") return;
    return observeCards();
  }, [enabled, embed]);
  return enabled ? <span hidden {...{ [TRAVELER_METRICS_MARK]: embed ? "embed" : "on" }} /> : null;
}

/** 体験の詳細を開いた・見えた節（各1回）・見えている時間（10秒・30秒・1分・3分を越えたら各1回）。 */
export function TravelerMetricsView({ slug, locale }: { readonly slug: string; readonly locale: "en" | "ja" }) {
  useEffect(() => {
    if (!travelerMetricsOn()) return;
    const source = experienceSource(slug, true);
    sendTravelerMetric({ event: "view", slug, locale, source });

    // 節が見えたか（各1回）。IntersectionObserver の閾値は節の高さに対する割合なので、長い節では割合が閾値に届かない。だから、画面に
    // 入っている節だけを覚えておき、そのあいだはスクロールのたびに（1コマに1回）位置から判定する（`sectionSeen`、節の大きさによらない）。
    const tracker = new SectionTracker<MetricSection>((name) => sendTravelerMetric({ event: "section", slug, locale, detail: name, source }));
    const nameOf = (element: Element): MetricSection | null => {
      const name = (element as HTMLElement).dataset.metricsSection ?? (element.matches(MOBILE_PHOTOS) ? "photos" : undefined);
      return name && (METRIC_SECTIONS as readonly string[]).includes(name) ? name as MetricSection : null;
    };
    const inView = new Set<Element>();
    const checkAll = () => {
      for (const element of inView) {
        const name = nameOf(element);
        if (name) tracker.check(name, element.getBoundingClientRect(), window.innerHeight);
      }
    };
    let frame = 0;
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; checkAll(); }); };
    const sectionObserver = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) inView.add(entry.target); else inView.delete(entry.target);
      }
      checkAll();
    }, { threshold: [0] });
    // スマホの写真は、表示の部品（presentation、固定）に手を入れず、その写真の帯（carousel）を写真の節として見る。
    for (const element of document.querySelectorAll(`[data-metrics-section], ${MOBILE_PHOTOS}`)) sectionObserver?.observe(element);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });

    let visibleMs = 0;
    let last = Date.now();
    const reached = new Set<number>();
    const tick = () => {
      const now = Date.now();
      if (document.visibilityState === "visible") visibleMs += Math.min(now - last, 2_000);
      last = now;
      for (const seconds of METRIC_DWELL_SECONDS) {
        if (visibleMs >= seconds * 1_000 && !reached.has(seconds)) {
          reached.add(seconds);
          sendTravelerMetric({ event: "dwell", slug, locale, detail: String(seconds), source });
        }
      }
      if (reached.size === METRIC_DWELL_SECONDS.length) clearInterval(interval);
    };
    const interval = setInterval(tick, 1_000);
    const visibility = () => { last = Date.now(); };
    document.addEventListener("visibilitychange", visibility);
    return () => {
      sectionObserver?.disconnect(); if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll);
      clearInterval(interval); document.removeEventListener("visibilitychange", visibility);
    };
  }, [slug, locale]);
  return null;
}
