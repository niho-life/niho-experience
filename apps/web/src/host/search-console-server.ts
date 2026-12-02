import "server-only";
import { StoreAccessDeniedError, type HostActor, type HostSearchSummary } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { searchConsoleRepository } from "@/lib/experience/store-server";
import type { HostProvider } from "@/lib/host/providers";
import { isHostMock } from "@/lib/host/server";
import { searchConsoleProperty } from "@/lib/search-console-runtime";

/*
 * 分析タブの「検索」（#950、画面は #946・#947）：このホストの体験のページの、検索結果での表示・クリック・クリック率・平均順位と、主な検索語。
 * 読めるのは、このホストの OWNER とメンバーだけ（store が provider_memberships で確かめる。体験の担当者 operator は読まない）。
 * ほかのホストの体験の数は集めない。データの新しさ（`connection.dataThrough`）と、つながっているか（`connection.status`）を必ず返すので、
 * 画面は「（2日前まで）」「検索のデータはまだつながっていません」を出せる。
 */

export type HostSearchLoad =
  | { readonly status: "ok"; readonly summary: HostSearchSummary }
  /** このアカウントは、このホストのメンバーではない。 */
  | { readonly status: "forbidden" }
  /** 読めない（mock、DB が無い、読み取りの失敗）。画面は、数を出さずに「読み込めませんでした」。 */
  | { readonly status: "unavailable" };

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function loadHostSearchSummary(
  provider: Pick<HostProvider, "id" | "actorId" | "memberRole">,
  period: { readonly from: string; readonly to: string; readonly productId?: string },
): Promise<HostSearchLoad> {
  if (isHostMock() || !provider.memberRole) return provider.memberRole ? { status: "unavailable" } : { status: "forbidden" };
  if (!DAY.test(period.from) || !DAY.test(period.to) || period.from > period.to) return { status: "unavailable" };
  const repository = searchConsoleRepository();
  if (!repository) return { status: "unavailable" };
  const actor: HostActor = { providerId: provider.id, actorId: provider.actorId, calendarRoleCeiling: provider.memberRole };
  try {
    const summary = await repository.providerSummary(actor, {
      property: searchConsoleProperty(new URL(config.siteUrl).origin), from: period.from, to: period.to,
      ...(period.productId === undefined ? {} : { productId: period.productId }),
    });
    return { status: "ok", summary };
  } catch (error) {
    if (error instanceof StoreAccessDeniedError) return { status: "forbidden" };
    console.error("Search Console read failed", { error: error instanceof Error ? error.name : typeof error });
    return { status: "unavailable" };
  }
}
