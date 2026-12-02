import "server-only";
import { StoreAccessDeniedError, type HostActor, type HostAnalyticsData, type HostShareLinkCreate } from "@niho-experience/experience-store";
import { hostAnalyticsRepository } from "@/lib/experience/store-server";
import type { HostProvider } from "@/lib/host/providers";
import { isHostMock } from "@/lib/host/server";
import { ANALYTICS_PRODUCT_ID } from "./analytics";
import { todayInJapan } from "./format";
import { MOCK_ANALYTICS_TODAY, mockCreateShareLink, mockDeleteShareLink, mockHostAnalytics } from "./mock/analytics";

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
