import "server-only";
import { StoreAccessDeniedError, type HostActor, type HostAnalyticsData, type HostShareLinkCreate } from "@niho-experience/experience-store";
import { guestBookingRepository, hostAnalyticsRepository } from "@/lib/experience/store-server";
import type { HostProvider } from "@/lib/host/providers";
import { isHostMock } from "@/lib/host/server";
import { ANALYTICS_PRODUCT_ID } from "./analytics";
import type { AnalyticsSearchInput, DayState } from "./analytics-insights";
import { todayInJapan } from "./format";
import { MOCK_ANALYTICS_TODAY, mockAvailability, mockCreateShareLink, mockDeleteShareLink, mockHostAnalytics } from "./mock/analytics";
import { loadHostSearchSummary } from "./search-console-server";

/*
 * 分析タブ（#946）の読み取りと、共有リンクの作成・削除。読めるのは、このホストの OWNER とメンバー（store が provider_memberships で
 * 確かめる。体験の担当者 operator は読まない）。共有リンクを作る・消すのは OWNER だけ（store も OWNER を確かめる）。
 * mock mode は合成データ（`mock/analytics.ts`）。
 */

export type HostAnalyticsLoad =
  | { readonly status: "ok"; readonly data: HostAnalyticsData; readonly today: string }
  /** このアカウントは、このホストのメンバーではない。 */
  | { readonly status: "forbidden" }
  /** 読めない（DB が無い、読み取りの失敗）。画面は、数を出さずに「読み込めませんでした」。 */
  | { readonly status: "unavailable" };

type AnalyticsProvider = Pick<HostProvider, "id" | "actorId" | "memberRole">;

const actorOf = (provider: AnalyticsProvider): HostActor => ({ providerId: provider.id, actorId: provider.actorId, calendarRoleCeiling: provider.memberRole ?? undefined });

/** 日本時間の今日（mock は固定の日）。期間は、その前日まで。 */
export function analyticsToday(): string {
  return isHostMock() ? MOCK_ANALYTICS_TODAY : todayInJapan(Date.now());
}

/** `productId`（`?experience=`）は、形が合うときだけ store に渡す（このホストの体験でなければ、store がすべての体験として読む）。 */
export async function loadHostAnalytics(provider: AnalyticsProvider, input: { readonly from: string; readonly to: string; readonly previousFrom: string; readonly productId?: string | null }): Promise<HostAnalyticsLoad> {
  if (!provider.memberRole) return { status: "forbidden" };
  const today = analyticsToday();
  const period = {
    from: input.from, to: input.to, previousFrom: input.previousFrom,
    ...(input.productId && ANALYTICS_PRODUCT_ID.test(input.productId) ? { productId: input.productId } : {}),
  };
  if (isHostMock()) return { status: "ok", data: mockHostAnalytics(provider.id, period), today };
  const repository = hostAnalyticsRepository();
  if (!repository) return { status: "unavailable" };
  try {
    return { status: "ok", data: await repository.read(actorOf(provider), period), today };
  } catch (error) {
    if (error instanceof StoreAccessDeniedError) return { status: "forbidden" };
    console.error("Host analytics read failed", { error: error instanceof Error ? error.name : typeof error });
    return { status: "unavailable" };
  }
}

export type HostShareLinkWrite = HostShareLinkCreate | { readonly status: "forbidden" } | { readonly status: "unavailable" };

export async function createHostShareLink(provider: AnalyticsProvider, input: { readonly productId: string; readonly placement: string; readonly locale: "en" | "ja" }): Promise<HostShareLinkWrite> {
  if (provider.memberRole !== "OWNER") return { status: "forbidden" };
  if (isHostMock()) return mockCreateShareLink(provider.id, input);
  const repository = hostAnalyticsRepository();
  if (!repository) return { status: "unavailable" };
  try {
    return await repository.createShareLink(actorOf(provider), input);
  } catch (error) {
    if (error instanceof StoreAccessDeniedError) return { status: "forbidden" };
    console.error("Host share link create failed", { error: error instanceof Error ? error.name : typeof error });
    return { status: "unavailable" };
  }
}

export async function deleteHostShareLink(provider: AnalyticsProvider, id: string): Promise<"deleted" | "not_found" | "forbidden" | "unavailable"> {
  if (provider.memberRole !== "OWNER") return "forbidden";
  if (isHostMock()) return mockDeleteShareLink(provider.id, id) ? "deleted" : "not_found";
  const repository = hostAnalyticsRepository();
  if (!repository) return "unavailable";
  try {
    return (await repository.deleteShareLink(actorOf(provider), id)) ? "deleted" : "not_found";
  } catch (error) {
    if (error instanceof StoreAccessDeniedError) return "forbidden";
    console.error("Host share link delete failed", { error: error instanceof Error ? error.name : typeof error });
    return "unavailable";
  }
}

/** 開催の有無を読む体験の数の上限（日程の需要。選ばれた日の多い順）。 */
const AVAILABILITY_PRODUCTS = 10;

/**
 * 診断・日程の需要（#947）が、日ごとの数のほかに読むもの（数え始める前は呼ばない）：
 * - 検索（Search Console、#950 の表）。つながっていない（取り込んだことが無い・失敗している）・読めないときは `connected: false`。
 * - 開催の有無：体験ページの日程と同じ読み方（`listPublicAvailability`、開催枠の正本。今日から 90 日）。今日から先の日が選ばれた体験のうち、
 *   公開中で予約を受けている体験だけ（選ばれた日が無ければ読まない）。slug の体験が（このホスト, 体験）と違えば読まない。
 *   空きがあれば open、回がどれも満席なら full、締め切り・Google の同期の失敗・手で閉じた などは unknown（印を付けない）。回の無い日は入れない（開催なし）。
 *   外部の予約サイトの枠だけで決まる日は、ここでは区別しない。読めない体験は「分からない」（印を付けない）。
 */
export async function loadHostAnalyticsInsightInputs(
  provider: AnalyticsProvider,
  data: HostAnalyticsData,
  input: { readonly from: string; readonly to: string; readonly productId: string | null; readonly today: string },
): Promise<{ readonly availability: ReadonlyMap<string, ReadonlyMap<string, DayState>>; readonly search: AnalyticsSearchInput }> {
  if (isHostMock()) return { availability: mockAvailability(provider.id, input.today), search: { connected: false } };
  const [search, availability] = await Promise.all([searchInput(provider, input), availabilityOf(provider.id, data, input)]);
  return { availability, search };
}

async function searchInput(provider: AnalyticsProvider, input: { readonly from: string; readonly to: string; readonly productId: string | null }): Promise<AnalyticsSearchInput> {
  const load = await loadHostSearchSummary(provider, { from: input.from, to: input.to, ...(input.productId ? { productId: input.productId } : {}) });
  if (load.status !== "ok" || load.summary.connection.status !== "CONNECTED") return { connected: false };
  const pick = (totals: { readonly impressions: number; readonly clicks: number }) => ({ impressions: totals.impressions, clicks: totals.clicks });
  return { connected: true, totals: pick(load.summary.totals), byProduct: new Map(load.summary.products.map((product) => [product.productId, pick(product)])) };
}

async function availabilityOf(providerId: string, data: HostAnalyticsData, input: { readonly productId: string | null; readonly today: string }): Promise<ReadonlyMap<string, ReadonlyMap<string, DayState>>> {
  const repository = guestBookingRepository();
  if (!repository) return new Map();
  const picks = new Map<string, number>();
  for (const row of data.details) {
    if (row.event === "date_pick" && row.detail.slice(0, 10) >= input.today) picks.set(row.productId, (picks.get(row.productId) ?? 0) + row.visitors);
  }
  const products = data.products
    .filter((product) => product.slug !== null && product.status !== "ARCHIVED" && (picks.get(product.id) ?? 0) > 0 && (input.productId === null || product.id === input.productId))
    .sort((a, b) => (picks.get(b.id) ?? 0) - (picks.get(a.id) ?? 0))
    .slice(0, AVAILABILITY_PRODUCTS);
  if (products.length === 0) return new Map();
  const result = new Map<string, ReadonlyMap<string, DayState>>();
  // 1つずつ（予約と同じ pool を取り合わない）
  for (const product of products) {
    try {
      const availability = await repository.listPublicAvailability(product.slug!, { windowDays: 90, product: { providerId, productId: product.id } });
      if (!availability) continue;
      const days = new Map<string, DayState>();
      // 1日に回が2つ以上なら：空きがあれば open、分からない回があれば unknown、ほかは full
      const rank: Readonly<Record<DayState, number>> = { open: 3, unknown: 2, full: 1, none: 0 };
      for (const occurrence of availability.occurrences) {
        const state: DayState = occurrence.bookable ? "open" : occurrence.reason === "FULL" ? "full" : "unknown";
        const before = days.get(occurrence.date);
        if (before === undefined || rank[state] > rank[before]) days.set(occurrence.date, state);
      }
      result.set(product.id, days);
    } catch (error) {
      console.error("Host analytics availability read failed", { error: error instanceof Error ? error.name : typeof error });
    }
  }
  return result;
}
