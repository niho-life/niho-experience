import type { SearchConsoleRepository, SearchIngestionDetail, SearchPageRow, SearchQueryRow } from "@niho-experience/experience-store";

/*
 * 検索での見つかり方の取り込み（#950、docs/host-analytics.md）。Google Search Console の Search Analytics API から、毎日1回：
 * 1. サイト全体の日ごとの数（日だけ）で、GSC に数のある最後の日（データの新しさ）を知る。
 * 2. 体験のページ（`/experiences/<slug>`・`/ja/experiences/<slug>`）× 日 の、表示・クリック・掲載順位。
 * 3. 体験のページ × 日 × 検索語。
 * を、昨日までの数日分（GSC は2〜3日遅れて確定する）取り、その日々を置き換える（二重に数えない）。2年より古い日は消す。
 * GSC がこのアカウントに読ませない（Search Console に足されていない、API が有効でない）あいだは「まだつながっていません」として、
 * 成功で終える（ログは1日1回まで）。この取り込みは公開ページ・予約から切り離されていて、失敗しても、それらに影響しない。
 */

/** 毎回取り直す日数（昨日まで）。GSC は2〜3日遅れて確定するので、数日前までを取り直す。 */
export const SEARCH_IMPORT_DAYS = 10;
/** 1回の問い合わせの行の上限（API の上限）。 */
export const SEARCH_ROW_LIMIT = 25_000;
/** 1つの問い合わせで、続きを読む回数の上限（読みすぎない）。 */
const MAX_PAGES_PER_QUERY = 20;
const RETENTION_DAYS = 730;

export interface SearchAnalyticsRow {
  readonly keys: readonly string[];
  readonly clicks: number;
  readonly impressions: number;
  readonly position: number;
}

/** Search Analytics API の1回の答え。読ませてもらえない（not_connected）と、答えが得られない（failed）を分ける。 */
export type SearchAnalyticsAnswer =
  | { readonly kind: "rows"; readonly rows: readonly SearchAnalyticsRow[] }
  | { readonly kind: "not_connected"; readonly detail: Extract<SearchIngestionDetail, "PERMISSION" | "API_DISABLED"> }
  | { readonly kind: "failed"; readonly detail: Extract<SearchIngestionDetail, "UNAVAILABLE" | "INVALID_RESPONSE"> };

export type SearchAnalyticsQuery = (body: Readonly<Record<string, unknown>>) => Promise<SearchAnalyticsAnswer>;

export type SearchImportOutcome =
  | { readonly status: "imported"; readonly from: string; readonly to: string; readonly dataThrough: string | null; readonly pageRows: number; readonly queryRows: number; readonly deleted: number }
  | { readonly status: "not_connected"; readonly detail: "PERMISSION" | "API_DISABLED" }
  | { readonly status: "failed"; readonly detail: "UNAVAILABLE" | "INVALID_RESPONSE" };

const day = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (value: string, days: number) => day(new Date(Date.parse(`${value}T00:00:00Z`) + days * 86_400_000));

/** 取り直す日々（`from`〜`to`、昨日まで）と、残す最初の日（2年前）。日付は UTC。 */
export function searchImportWindow(now: Date): { readonly from: string; readonly to: string; readonly keepFrom: string } {
  const today = day(now);
  const to = addDays(today, -1);
  return { from: addDays(to, -(SEARCH_IMPORT_DAYS - 1)), to, keepFrom: addDays(today, -RETENTION_DAYS) };
}

/** 体験のページだけを読む GSC のフィルター（RE2）。プロパティの origin に限る。 */
export function experiencePageFilter(property: string): string {
  const origin = property.replace(/\/$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return `^${origin}/(ja/)?experiences/[a-z0-9-]+/?([?#].*)?$`;
}

async function allRows(query: SearchAnalyticsQuery, body: Readonly<Record<string, unknown>>): Promise<SearchAnalyticsAnswer> {
  const rows: SearchAnalyticsRow[] = [];
  for (let page = 0; page < MAX_PAGES_PER_QUERY; page++) {
    const answer = await query({ ...body, rowLimit: SEARCH_ROW_LIMIT, startRow: page * SEARCH_ROW_LIMIT });
    if (answer.kind !== "rows") return answer;
    rows.push(...answer.rows);
    if (answer.rows.length < SEARCH_ROW_LIMIT) break;
  }
  return { kind: "rows", rows };
}

export async function runSearchConsoleImport(input: {
  readonly repository: Pick<SearchConsoleRepository, "replaceDays" | "markUnavailable" | "deleteBefore">;
  readonly query: SearchAnalyticsQuery;
  readonly property: string;
  readonly now: Date;
  /** その日（UTC）に初めての「つながっていない」・失敗のときだけ呼ばれる。 */
  readonly log: (event: "search_console_not_connected" | "search_console_failed", detail: SearchIngestionDetail) => void;
}): Promise<SearchImportOutcome> {
  const { from, to, keepFrom } = searchImportWindow(input.now);
  const nowUtc = input.now.toISOString();
  const common = { startDate: from, endDate: to, type: "web", dataState: "final" } as const;
  const filter = { dimensionFilterGroups: [{ filters: [{ dimension: "page", operator: "includingRegex", expression: experiencePageFilter(input.property) }] }] };

  const stop = async (answer: Exclude<SearchAnalyticsAnswer, { kind: "rows" }>): Promise<SearchImportOutcome> => {
    const marked = await input.repository.markUnavailable({ property: input.property, status: answer.kind === "not_connected" ? "NOT_CONNECTED" : "FAILED", detail: answer.detail, nowUtc });
    if (marked.firstToday) input.log(answer.kind === "not_connected" ? "search_console_not_connected" : "search_console_failed", answer.detail);
    return answer.kind === "not_connected" ? { status: "not_connected", detail: answer.detail } : { status: "failed", detail: answer.detail };
  };

  const days = await allRows(input.query, { ...common, dimensions: ["date"] });
  if (days.kind !== "rows") return stop(days);
  const pages = await allRows(input.query, { ...common, dimensions: ["date", "page"], ...filter });
  if (pages.kind !== "rows") return stop(pages);
  const queries = await allRows(input.query, { ...common, dimensions: ["date", "page", "query"], ...filter });
  if (queries.kind !== "rows") return stop(queries);

  const inWindow = (value: string | undefined): value is string => typeof value === "string" && value >= from && value <= to;
  const dataThrough = days.rows.map((row) => row.keys[0]).filter(inWindow).sort().at(-1) ?? null;
  const pageRows: SearchPageRow[] = pages.rows.flatMap((row) => (inWindow(row.keys[0]) && row.keys[1]
    ? [{ day: row.keys[0], page: row.keys[1], impressions: row.impressions, clicks: row.clicks, position: row.position }] : []));
  const queryRows: SearchQueryRow[] = queries.rows.flatMap((row) => (inWindow(row.keys[0]) && row.keys[1] && row.keys[2]
    ? [{ day: row.keys[0], page: row.keys[1], query: row.keys[2], impressions: row.impressions, clicks: row.clicks, position: row.position }] : []));
  const stored = await input.repository.replaceDays({ property: input.property, from, to, pages: pageRows, queries: queryRows, dataThrough, nowUtc });
  const deleted = await input.repository.deleteBefore(keepFrom);
  return { status: "imported", from, to, dataThrough, pageRows: stored.pageRows, queryRows: stored.queryRows, deleted };
}

/** API の答えの本文から行を読む。形が違えば null（行を言い当てたように扱わない）。行が無い答え（`rows` が無い）は、0行。 */
export function searchAnalyticsRowsOf(body: unknown): SearchAnalyticsRow[] | null {
  if (typeof body !== "object" || body === null) return null;
  const rows = (body as { rows?: unknown }).rows;
  if (rows === undefined) return [];
  if (!Array.isArray(rows)) return null;
  const read: SearchAnalyticsRow[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) return null;
    const { keys, clicks, impressions, position } = row as Record<string, unknown>;
    if (!Array.isArray(keys) || !keys.every((key) => typeof key === "string")) return null;
    if (![clicks, impressions, position].every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0)) return null;
    read.push({ keys, clicks: clicks as number, impressions: impressions as number, position: position as number });
  }
  return read;
}

/** 読ませてもらえない理由：API が有効でない（プロジェクトで Search Console API を有効にする）か、アカウントが足されていない。 */
export function notConnectedDetail(body: unknown): "PERMISSION" | "API_DISABLED" {
  const text = typeof body === "string" ? body : JSON.stringify(body ?? "");
  return /SERVICE_DISABLED|accessNotConfigured|has not been used in project|is disabled/i.test(text) ? "API_DISABLED" : "PERMISSION";
}
