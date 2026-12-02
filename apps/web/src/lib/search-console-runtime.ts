/*
 * 検索での見つかり方（#950）の取り込み job の、固定の行き先。Cloud Scheduler はこの URL を、Experience の job 用サービスアカウントの
 * OIDC token（audience はこの完全な URL）で呼ぶ。取り込むプロパティは、サイトの正規 origin の URL プレフィックス（`https://travel.niho.life/`）。
 */
export const SEARCH_CONSOLE_JOB_PATH = "/internal/search-console/v1/run";

export function searchConsoleJobAudience(origin: string): string {
  return origin + SEARCH_CONSOLE_JOB_PATH;
}

/** Search Console の URL プレフィックスのプロパティ（正規 origin と末尾の `/`）。 */
export function searchConsoleProperty(origin: string): string {
  return `${origin}/`;
}
