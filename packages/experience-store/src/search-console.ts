import type { Pool } from "pg";
import { StoreAccessDeniedError, StoreValidationError } from "./errors.ts";
import { calendarMembershipRole } from "./product-calendar-authorization.ts";
import type { DbRow } from "./rows.ts";
import { withTransaction } from "./transaction.ts";
import type { HostActor } from "./types.ts";
import { assertStoreIdentifier } from "./validation.ts";

/*
 * 検索での見つかり方（#950、Epic #944）。Google Search Console（GSC）から取り込んだ、体験のページごとの日ごとの数の保存と読み取り。
 * 取り込み（web の job）は、数日前までを毎回まるごと取り直す：その日々の行を消してから入れ直すので、同じ日を二重に数えない。2年で消す。
 * ホストは、自分のホストの体験の分だけを読む（OWNER とメンバー。体験の担当者 operator は読まない）。
 */

/** 2年。これより古い日の行は、取り込みのたびに消す。 */
export const SEARCH_RETENTION_DAYS = 730;
/** 表示がこれより少ないうちは、クリック率と平均順位を出さない（データ不足。#944「30人未満は割合を出さない」に合わせる）。 */
export const SEARCH_MIN_IMPRESSIONS_FOR_RATES = 30;
/** 主な検索語に出すのは、期間の表示がこの数以上のものだけ（少なすぎる組み合わせは出さない）。 */
export const SEARCH_MIN_QUERY_IMPRESSIONS = 5;
export const SEARCH_TOP_QUERIES = 10;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PROPERTY = /^https:\/\/[a-z0-9.-]+\/$/;

export type SearchLocale = "en" | "ja";
export type SearchIngestionStatus = "CONNECTED" | "NOT_CONNECTED" | "FAILED";
export type SearchIngestionDetail = "PERMISSION" | "API_DISABLED" | "UNAVAILABLE" | "INVALID_RESPONSE";

/** GSC の1行（ページ × 日）。`position` は GSC の平均掲載順位（その行の表示で重みづけされた平均）。 */
export interface SearchPageRow {
  readonly day: string;
  readonly page: string;
  readonly impressions: number;
  readonly clicks: number;
  readonly position: number;
}
/** GSC の1行（ページ × 日 × 検索語）。 */
export interface SearchQueryRow extends SearchPageRow {
  readonly query: string;
}

export interface SearchTotals {
  readonly impressions: number;
  readonly clicks: number;
  /** クリック ÷ 表示。表示が少ないうちは null（データ不足）。 */
  readonly ctr: number | null;
  /** 平均の掲載順位（1 が一番上）。表示が少ないうちは null。 */
  readonly position: number | null;
}

export interface HostSearchSummary {
  readonly connection: {
    /** NEVER：まだ一度も取り込みを試していない。 */
    readonly status: SearchIngestionStatus | "NEVER";
    readonly detail: SearchIngestionDetail | null;
    /** GSC に数のある最後の日（画面の「◯日前まで」）。 */
    readonly dataThrough: string | null;
    readonly lastSuccessAtUtc: string | null;
  };
  readonly totals: SearchTotals;
  /** 体験ごと（表示の多い順）。 */
  readonly products: readonly (SearchTotals & { readonly productId: string })[];
  /** 主な検索語（クリック、表示の多い順に最大10）。期間の表示が少ないものは出さない。 */
  readonly topQueries: readonly (SearchTotals & { readonly query: string })[];
}

/** 体験のページのパス（`/experiences/<slug>`・`/ja/experiences/<slug>`）から、slug と言語。ほかのページ・ほかのサイトは null。 */
export function experiencePageOf(page: string, property: string): { readonly slug: string; readonly locale: SearchLocale } | null {
  let url: URL;
  try { url = new URL(page); } catch { return null; }
  if (`${url.origin}/` !== property) return null;
  const match = /^\/(ja\/)?experiences\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/.exec(url.pathname);
  if (!match) return null;
  return { slug: match[2]!, locale: match[1] ? "ja" : "en" };
}

/** 検索語：前後の空白を除き、続く空白を1つにして、300文字まで。空は捨てる。 */
export function searchQueryText(value: string): string | null {
  const text = value.replace(/\s+/g, " ").trim().slice(0, 300).trim();
  return text || null;
}

const totalsOf = (impressions: number, clicks: number, positionSum: number): SearchTotals => {
  const enough = impressions >= SEARCH_MIN_IMPRESSIONS_FOR_RATES;
  return { impressions, clicks, ctr: enough ? clicks / impressions : null, position: enough ? positionSum / impressions : null };
};
const count = (value: unknown): number => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) && number > 0 ? number : 0;
};
/** A `date` read as text (`::text`): node-pg would turn a bare date into a local-midnight Date and move it a day. */
const isoDay = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const text = String(value);
  return DAY.test(text.slice(0, 10)) ? text.slice(0, 10) : null;
};

function assertDay(value: string, name: string): void {
  if (!DAY.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) throw new StoreValidationError(`${name} must be a YYYY-MM-DD day.`);
}
function assertProperty(value: string): void {
  if (!PROPERTY.test(value)) throw new StoreValidationError("property must be an https URL-prefix property ending with /.");
}
function assertRow(row: SearchPageRow): void {
  assertDay(row.day, "row.day");
  for (const value of [row.impressions, row.clicks, row.position]) {
    if (!Number.isFinite(value) || value < 0) throw new StoreValidationError("row counts must be finite and not negative.");
  }
}

export class SearchConsoleRepository {
  readonly #pool: Pool;
  constructor(pool: Pool) { this.#pool = pool; }

  /**
   * 一度でも公開したことのある体験の slug → 体験。根拠は公開ページの読み取りと同じ公開版（`experience_product_publications`）で、商品の状態
   * （予約の受付）ではない：ページだけを公開した体験（商品は DRAFT のまま）も、受付を止めた・公開を止めた体験も、検索結果に残っていることがあるので
   * 取り込む。名前を変えた体験は、前の slug も同じ体験。まだ一度も公開していない体験は入れない。公開ページは slug だけで体験を開くので、同じ slug の
   * 公開版を持つ体験が2つ以上あるときは、どちらの数か分からないので入れない（ほかのホストに数を見せない）。
   */
  async experienceSlugs(): Promise<ReadonlyMap<string, { readonly providerId: string; readonly productId: string }>> {
    const result = await this.#pool.query<DbRow>(
      `SELECT slug, min(provider_id) AS provider_id, min(product_id) AS product_id
         FROM (SELECT DISTINCT slug, provider_id, product_id FROM experience_product_publications) published
        GROUP BY slug HAVING count(*) = 1`,
    );
    return new Map(result.rows.map((row) => [String(row.slug), { providerId: String(row.provider_id), productId: String(row.product_id) }]));
  }

  /**
   * `from`〜`to` の日々を、GSC の答えで置き換える（その日々の行を消してから入れる：取り直しても二重に数えない）。体験に結び付かないページ
   * （ほかのページ・知らない slug）は捨てる。取り込みの状態は CONNECTED にし、`dataThrough`（GSC に数のある最後の日）を残す。
   */
  async replaceDays(input: {
    readonly property: string;
    readonly from: string;
    readonly to: string;
    readonly pages: readonly SearchPageRow[];
    readonly queries: readonly SearchQueryRow[];
    readonly dataThrough: string | null;
    readonly nowUtc: string;
  }): Promise<{ readonly pageRows: number; readonly queryRows: number }> {
    assertProperty(input.property);
    assertDay(input.from, "from");
    assertDay(input.to, "to");
    if (input.from > input.to) throw new StoreValidationError("from must not be after to.");
    if (input.dataThrough !== null) assertDay(input.dataThrough, "dataThrough");
    for (const row of [...input.pages, ...input.queries]) {
      assertRow(row);
      if (row.day < input.from || row.day > input.to) throw new StoreValidationError("a row is outside the days being replaced.");
    }
    const slugs = await this.experienceSlugs();

    const pages = new Map<string, { providerId: string; productId: string; locale: SearchLocale; day: string; impressions: number; clicks: number; positionSum: number }>();
    for (const row of input.pages) {
      const page = experiencePageOf(row.page, input.property);
      const product = page ? slugs.get(page.slug) : undefined;
      if (!page || !product) continue;
      const key = JSON.stringify([product.providerId, product.productId, page.locale, row.day]);
      const entry = pages.get(key) ?? { ...product, locale: page.locale, day: row.day, impressions: 0, clicks: 0, positionSum: 0 };
      entry.impressions += Math.round(row.impressions);
      entry.clicks += Math.round(row.clicks);
      entry.positionSum += row.position * row.impressions;
      pages.set(key, entry);
    }
    const queries = new Map<string, { providerId: string; productId: string; day: string; query: string; impressions: number; clicks: number; positionSum: number }>();
    for (const row of input.queries) {
      const page = experiencePageOf(row.page, input.property);
      const product = page ? slugs.get(page.slug) : undefined;
      const query = searchQueryText(row.query);
      if (!page || !product || !query) continue;
      const key = JSON.stringify([product.providerId, product.productId, row.day, query]);
      const entry = queries.get(key) ?? { ...product, day: row.day, query, impressions: 0, clicks: 0, positionSum: 0 };
      entry.impressions += Math.round(row.impressions);
      entry.clicks += Math.round(row.clicks);
      entry.positionSum += row.position * row.impressions;
      queries.set(key, entry);
    }
    const pageRows = [...pages.values()];
    const queryRows = [...queries.values()];

    return withTransaction(this.#pool, async (client) => {
      await client.query("DELETE FROM experience_search_daily WHERE day BETWEEN $1::date AND $2::date", [input.from, input.to]);
      await client.query("DELETE FROM experience_search_queries_daily WHERE day BETWEEN $1::date AND $2::date", [input.from, input.to]);
      if (pageRows.length) {
        await client.query(
          `INSERT INTO experience_search_daily (provider_id,product_id,locale,day,impressions,clicks,position_sum)
           SELECT * FROM unnest($1::text[],$2::text[],$3::text[],$4::date[],$5::int[],$6::int[],$7::float8[])`,
          [pageRows.map((row) => row.providerId), pageRows.map((row) => row.productId), pageRows.map((row) => row.locale), pageRows.map((row) => row.day),
            pageRows.map((row) => row.impressions), pageRows.map((row) => row.clicks), pageRows.map((row) => row.positionSum)],
        );
      }
      if (queryRows.length) {
        await client.query(
          `INSERT INTO experience_search_queries_daily (provider_id,product_id,day,query,impressions,clicks,position_sum)
           SELECT * FROM unnest($1::text[],$2::text[],$3::date[],$4::text[],$5::int[],$6::int[],$7::float8[])`,
          [queryRows.map((row) => row.providerId), queryRows.map((row) => row.productId), queryRows.map((row) => row.day), queryRows.map((row) => row.query),
            queryRows.map((row) => row.impressions), queryRows.map((row) => row.clicks), queryRows.map((row) => row.positionSum)],
        );
      }
      await client.query(
        `INSERT INTO experience_search_ingestion (property,status,detail,data_through,last_attempt_at,last_success_at)
         VALUES ($1,'CONNECTED',NULL,$2::date,$3::timestamptz,$3::timestamptz)
         ON CONFLICT (property) DO UPDATE SET status='CONNECTED', detail=NULL,
           data_through=COALESCE(GREATEST(experience_search_ingestion.data_through, EXCLUDED.data_through), experience_search_ingestion.data_through, EXCLUDED.data_through),
           last_attempt_at=EXCLUDED.last_attempt_at, last_success_at=EXCLUDED.last_success_at`,
        [input.property, input.dataThrough, input.nowUtc],
      );
      return { pageRows: pageRows.length, queryRows: queryRows.length };
    });
  }

  /**
   * 取り込めなかった（NOT_CONNECTED：GSC がこのアカウントに読ませない／FAILED：GSC が答えない）。最後に取り込めた日はそのまま残す。
   * `firstToday`：その日（UTC）に初めての記録か。呼び手はそのときだけログに書く（1日1回まで）。
   */
  async markUnavailable(input: { readonly property: string; readonly status: Exclude<SearchIngestionStatus, "CONNECTED">; readonly detail: SearchIngestionDetail; readonly nowUtc: string }): Promise<{ readonly firstToday: boolean }> {
    assertProperty(input.property);
    const result = await this.#pool.query<DbRow>(
      `WITH before AS (SELECT quiet_logged_on FROM experience_search_ingestion WHERE property=$1)
       INSERT INTO experience_search_ingestion (property,status,detail,last_attempt_at,quiet_logged_on)
       VALUES ($1,$2,$3,$4::timestamptz,($4::timestamptz AT TIME ZONE 'UTC')::date)
       ON CONFLICT (property) DO UPDATE SET status=EXCLUDED.status, detail=EXCLUDED.detail,
         last_attempt_at=EXCLUDED.last_attempt_at, quiet_logged_on=EXCLUDED.quiet_logged_on
       RETURNING (SELECT quiet_logged_on::text FROM before) AS previous, quiet_logged_on::text AS today`,
      [input.property, input.status, input.detail, input.nowUtc],
    );
    const row = result.rows[0];
    return { firstToday: isoDay(row?.previous) !== isoDay(row?.today) };
  }

  /** 保存期間（2年）より古い日の行を消す。消した行の数。 */
  async deleteBefore(day: string): Promise<number> {
    assertDay(day, "day");
    return withTransaction(this.#pool, async (client) => {
      const pages = await client.query("DELETE FROM experience_search_daily WHERE day < $1::date", [day]);
      const queries = await client.query("DELETE FROM experience_search_queries_daily WHERE day < $1::date", [day]);
      return (pages.rowCount ?? 0) + (queries.rowCount ?? 0);
    });
  }

  /**
   * ホストの「検索」：期間（`from`〜`to`、両端を含む）の表示・クリック・クリック率・平均順位と、主な検索語。`productId` を渡すと、その体験だけ。
   * 読めるのは、そのホストの OWNER とメンバー（体験の担当者 operator は読まない）。ほかのホストの体験の数は、集めない。
   */
  async providerSummary(actor: HostActor, input: { readonly property: string; readonly from: string; readonly to: string; readonly productId?: string }): Promise<HostSearchSummary> {
    assertStoreIdentifier(actor.providerId, "actor.providerId");
    assertStoreIdentifier(actor.actorId, "actor.actorId");
    assertProperty(input.property);
    assertDay(input.from, "from");
    assertDay(input.to, "to");
    if (input.productId !== undefined) assertStoreIdentifier(input.productId, "productId");
    return withTransaction(this.#pool, async (client) => {
      if (!(await calendarMembershipRole(client, actor))) throw new StoreAccessDeniedError();
      const filter = input.productId === undefined ? "" : " AND product_id=$4";
      const args = [actor.providerId, input.from, input.to, ...(input.productId === undefined ? [] : [input.productId])];
      const products = await client.query<DbRow>(
        `SELECT product_id, sum(impressions) AS impressions, sum(clicks) AS clicks, sum(position_sum) AS position_sum
           FROM experience_search_daily
          WHERE provider_id=$1 AND day BETWEEN $2::date AND $3::date${filter}
          GROUP BY product_id ORDER BY sum(impressions) DESC, product_id`,
        args,
      );
      const queries = await client.query<DbRow>(
        `SELECT query, sum(impressions) AS impressions, sum(clicks) AS clicks, sum(position_sum) AS position_sum
           FROM experience_search_queries_daily
          WHERE provider_id=$1 AND day BETWEEN $2::date AND $3::date${filter}
          GROUP BY query HAVING sum(impressions) >= ${SEARCH_MIN_QUERY_IMPRESSIONS}
          ORDER BY sum(clicks) DESC, sum(impressions) DESC, query LIMIT ${SEARCH_TOP_QUERIES}`,
        args,
      );
      const state = await client.query<DbRow>(
        "SELECT status, detail, data_through::text AS data_through, last_success_at FROM experience_search_ingestion WHERE property=$1",
        [input.property],
      );
      const rows = products.rows.map((row) => ({ productId: String(row.product_id), ...totalsOf(count(row.impressions), count(row.clicks), count(row.position_sum)) }));
      const sum = (pick: (row: DbRow) => unknown) => products.rows.reduce((total, row) => total + count(pick(row)), 0);
      const status = state.rows[0];
      const lastSuccess = status?.last_success_at;
      return {
        connection: {
          status: status ? (String(status.status) as SearchIngestionStatus) : "NEVER",
          detail: status?.detail ? (String(status.detail) as SearchIngestionDetail) : null,
          dataThrough: isoDay(status?.data_through),
          lastSuccessAtUtc: lastSuccess instanceof Date ? lastSuccess.toISOString() : lastSuccess ? new Date(String(lastSuccess)).toISOString() : null,
        },
        totals: totalsOf(sum((row) => row.impressions), sum((row) => row.clicks), sum((row) => row.position_sum)),
        products: rows,
        topQueries: queries.rows.map((row) => ({ query: String(row.query), ...totalsOf(count(row.impressions), count(row.clicks), count(row.position_sum)) })),
      };
    });
  }
}
