import type { Pool } from "pg";
import { StoreValidationError } from "./errors.ts";
import { VISIBLE_PUBLICATIONS_CTE } from "./public-publication-scope.ts";

/*
 * 旅行者の画面のできごとを、人を特定せずに日ごとに数える（#945、docs/host-analytics.md）。
 * 生のできごと（traveler_metric_events）は、日本時間の日が終わったら日ごとの数（traveler_metric_daily）にして消す。
 * 日ごとの数は2年。IP アドレス・URL のパス・検索語・名前やメールは、どの表にも入らない（入れる列が無い）。
 */

export const TRAVELER_METRIC_EVENTS = ["view", "dates_open", "date_pick", "checkout_start", "section", "dwell", "impression", "card_click", "date_search"] as const;
export type TravelerMetricEvent = (typeof TRAVELER_METRIC_EVENTS)[number];

export const TRAVELER_METRIC_SOURCES = [
  "niho_list", "niho_article", "niho_host", "search", "instagram", "x", "facebook", "line", "tiktok",
  "other_social", "share_link", "partner", "direct", "other",
] as const;
export type TravelerMetricSource = (typeof TRAVELER_METRIC_SOURCES)[number];

/** 1回の送信で受け取るできごとの上限（受け口も同じ数で切る）。 */
export const TRAVELER_METRIC_BATCH_LIMIT = 30;
/** 日ごとの数を残す年数（オーナー決定 2026-12-02、Epic #944）。 */
export const TRAVELER_METRIC_RETENTION_YEARS = 2;
/** 生のできごとを残す最長の日数（集計し損ねても、これを越えたら消す）。 */
export const TRAVELER_METRIC_RAW_DAYS = 2;

export interface TravelerMetricRecord {
  readonly providerId: string;
  readonly productId: string;
  readonly locale: "en" | "ja";
  readonly source: TravelerMetricSource;
  /** 共有リンクの印。無ければ空。 */
  readonly shareLink: string;
  readonly event: TravelerMetricEvent;
  readonly detail: string;
  readonly guests: number | null;
  readonly visitor: string;
}

export interface TravelerMetricAggregation {
  /** 日ごとの数にした（消した）生の行。 */
  readonly aggregated: number;
  /** 足した・作った日ごとの行（まとめの行も含む）。 */
  readonly dailyRows: number;
  /** 集計した（日・体験）の数。 */
  readonly groups: number;
  /** 集計し損ねて2日を越えたので消した生の行（ふつうは 0）。 */
  readonly expiredRaw: number;
  /** 2年を越えて消した日ごとの行。 */
  readonly expiredDaily: number;
}

/** 1回の集計で扱う（日・体験）の上限。残りは次の回（メールの job は毎分）。 */
export const TRAVELER_METRIC_GROUPS_PER_RUN = 50;

/** 公開中の体験と、共有リンクの印を、1回の送信ぶんまとめて引いた結果。 */
export interface TravelerMetricTargets {
  /** slug → 体験。公開ページの無い slug は null。 */
  readonly products: ReadonlyMap<string, { readonly providerId: string; readonly productId: string } | null>;
  /** 印 → その印の提供者と体験（体験が無ければホストのページへのリンク）。無い印は null。 */
  readonly shareLinks: ReadonlyMap<string, { readonly providerId: string; readonly productId: string | null } | null>;
}

const SHARE_LINK = /^[a-z0-9]{6,16}$/;
const VISITOR = /^[0-9a-f]{16,32}$/;
const DETAIL = /^[a-z0-9:_-]{0,40}$/;
const SLUG_MAX = 160;

function validRecord(record: TravelerMetricRecord): boolean {
  return record.providerId.length >= 1 && record.providerId.length <= 256 && record.productId.length >= 1 && record.productId.length <= 256
    && (record.locale === "en" || record.locale === "ja")
    && (TRAVELER_METRIC_SOURCES as readonly string[]).includes(record.source)
    && (record.shareLink === "" || SHARE_LINK.test(record.shareLink))
    && (TRAVELER_METRIC_EVENTS as readonly string[]).includes(record.event)
    && DETAIL.test(record.detail)
    && (record.guests === null || (Number.isSafeInteger(record.guests) && record.guests >= 1 && record.guests <= 99))
    && VISITOR.test(record.visitor);
}

export class TravelerMetricsRepository {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  /**
   * 公開中の体験のページの slug と、共有リンクの印を、まとめて引く（それぞれ1つの文。1回の送信につき最大2つ）。
   * 公開ページが無い slug（知らない体験・止めた体験・NIHO の旧い体験）と、同じ slug を2つの提供者が公開していて決められない slug は null。
   */
  async resolveTargets(slugs: readonly string[], shareLinks: readonly string[] = []): Promise<TravelerMetricTargets> {
    const wantedSlugs = [...new Set(slugs)].filter((slug) => typeof slug === "string" && slug.length >= 1 && slug.length <= SLUG_MAX).slice(0, TRAVELER_METRIC_BATCH_LIMIT);
    const wantedLinks = [...new Set(shareLinks)].filter((link) => SHARE_LINK.test(link)).slice(0, TRAVELER_METRIC_BATCH_LIMIT);
    const products = new Map<string, { readonly providerId: string; readonly productId: string } | null>(wantedSlugs.map((slug) => [slug, null]));
    const links = new Map<string, { readonly providerId: string; readonly productId: string | null } | null>(wantedLinks.map((link) => [link, null]));
    if (wantedSlugs.length) {
      const result = await this.#pool.query<{ slug: string; provider_id: string; product_id: string }>(
        `WITH ${VISIBLE_PUBLICATIONS_CTE}
         SELECT slug, provider_id, product_id FROM visible_publications WHERE slug = ANY($1::text[])`,
        [wantedSlugs],
      );
      const seen = new Map<string, number>();
      for (const row of result.rows) seen.set(String(row.slug), (seen.get(String(row.slug)) ?? 0) + 1);
      for (const row of result.rows) {
        if (seen.get(String(row.slug)) === 1) products.set(String(row.slug), { providerId: String(row.provider_id), productId: String(row.product_id) });
      }
    }
    if (wantedLinks.length) {
      const result = await this.#pool.query<{ id: string; provider_id: string; product_id: string | null }>(
        "SELECT id, provider_id, product_id FROM traveler_share_links WHERE id = ANY($1::text[])",
        [wantedLinks],
      );
      for (const row of result.rows) links.set(String(row.id), { providerId: String(row.provider_id), productId: row.product_id === null ? null : String(row.product_id) });
    }
    return { products, shareLinks: links };
  }

  /** 1つの slug の体験（`resolveTargets` の1件版）。 */
  async publicProductBySlug(slug: string): Promise<{ readonly providerId: string; readonly productId: string } | null> {
    return (await this.resolveTargets([slug])).products.get(slug) ?? null;
  }

  /** 生のできごとを足す（1回の送信ぶん）。形の違うものは入れない。 */
  async record(records: readonly TravelerMetricRecord[]): Promise<number> {
    if (records.length === 0) return 0;
    if (records.length > TRAVELER_METRIC_BATCH_LIMIT) throw new StoreValidationError(`At most ${TRAVELER_METRIC_BATCH_LIMIT} traveler metric events are recorded at once.`);
    if (!records.every(validRecord)) throw new StoreValidationError("A traveler metric event is not in the recorded shape.");
    const values: unknown[] = [];
    const rows = records.map((record, index) => {
      values.push(record.providerId, record.productId, record.locale, record.source, record.shareLink, record.event, record.detail, record.guests, record.visitor);
      const base = index * 9;
      return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8}::smallint,$${base + 9})`;
    });
    const result = await this.#pool.query(
      `INSERT INTO traveler_metric_events (provider_id, product_id, locale, source, share_link, event, detail, guests, visitor)
       VALUES ${rows.join(",")}`,
      values,
    );
    return result.rowCount ?? 0;
  }

  /**
   * 日本時間で終わった日の生のできごとを、日ごとの数にして消す。
   * ① 集計し損ねて2日を越えた生の行を、到着の時刻（索引あり）で先に消す（別の文）。
   * ② 終わった日の（日・体験）を、1回に `groups` まで選び、1つずつ、1つの文で「数えて足して消す」（数えたものだけが消える。
   *    2つの集計が同時に走っても、消すときに行を取り合うので、同じ行を2回数えない）。
   *    人数は、その日の中の印の数。まとめの行（言語・流入・区切りを「すべて」にした行）も同じ文で作る（`GROUPING SETS`）。
   *    同じ日の行があとから届いたときは足す（その分の人数は重なることがある）。
   * ③ 2年を越えた日ごとの数を消す。
   * まだ終わっていない日（今日）は残す：その日のうちの人数を数えるため。
   */
  async aggregate(now: Date = new Date(), options: { readonly groups?: number } = {}): Promise<TravelerMetricAggregation> {
    const at = now.toISOString();
    const limit = Math.max(1, Math.min(options.groups ?? TRAVELER_METRIC_GROUPS_PER_RUN, 500));
    const expiredRaw = await this.#pool.query(
      "DELETE FROM traveler_metric_events WHERE received_at < $1::timestamptz - make_interval(days => $2)",
      [at, TRAVELER_METRIC_RAW_DAYS],
    );
    const pending = await this.#pool.query<{ day: string; provider_id: string; product_id: string }>(
      `SELECT DISTINCT to_char(day, 'YYYY-MM-DD') AS day, provider_id, product_id
         FROM traveler_metric_events
        WHERE day < ($1::timestamptz AT TIME ZONE 'Asia/Tokyo')::date
        ORDER BY day, provider_id, product_id
        LIMIT $2`,
      [at, limit],
    );
    let aggregated = 0;
    let dailyRows = 0;
    for (const group of pending.rows) {
      const folded = await this.#pool.query<{ aggregated: string; daily_rows: string }>(
        `WITH done AS (
           DELETE FROM traveler_metric_events
            WHERE day = $1::date AND provider_id = $2 AND product_id = $3
           RETURNING day, provider_id, product_id, locale, source, share_link, event, detail, guests, visitor
         ),
         summed AS (
           SELECT DISTINCT ON (locale, source, share_link, event, detail) *
             FROM (
               SELECT day, provider_id, product_id,
                      CASE WHEN GROUPING(locale) = 1 THEN 'all' ELSE locale END AS locale,
                      CASE WHEN GROUPING(source) = 1 THEN 'all' ELSE source END AS source,
                      CASE WHEN GROUPING(share_link) = 1 THEN '' ELSE share_link END AS share_link,
                      event,
                      CASE WHEN GROUPING(detail) = 1 THEN '' ELSE detail END AS detail,
                      count(DISTINCT visitor)::int AS visitors, count(*)::int AS events, coalesce(sum(guests), 0)::int AS guests
                 FROM done
                GROUP BY day, provider_id, product_id, event,
                         GROUPING SETS ((locale, source, share_link, detail), (), (source, share_link), (locale), (detail))
             ) grouped
            ORDER BY locale, source, share_link, event, detail
         ),
         added AS (
           INSERT INTO traveler_metric_daily (day, provider_id, product_id, locale, source, share_link, event, detail, visitors, events, guests)
           SELECT day, provider_id, product_id, locale, source, share_link, event, detail, visitors, events, guests FROM summed
           ON CONFLICT (provider_id, product_id, day, locale, source, share_link, event, detail) DO UPDATE
             SET visitors = traveler_metric_daily.visitors + EXCLUDED.visitors,
                 events = traveler_metric_daily.events + EXCLUDED.events,
                 guests = traveler_metric_daily.guests + EXCLUDED.guests
           RETURNING 1
         )
         SELECT (SELECT count(*) FROM done) AS aggregated, (SELECT count(*) FROM added) AS daily_rows`,
        [group.day, group.provider_id, group.product_id],
      );
      aggregated += Number(folded.rows[0]?.aggregated ?? 0);
      dailyRows += Number(folded.rows[0]?.daily_rows ?? 0);
    }
    const expiredDaily = await this.#pool.query(
      `DELETE FROM traveler_metric_daily
        WHERE day < (($1::timestamptz AT TIME ZONE 'Asia/Tokyo')::date - make_interval(years => $2))::date`,
      [at, TRAVELER_METRIC_RETENTION_YEARS],
    );
    return { aggregated, dailyRows, groups: pending.rows.length, expiredRaw: expiredRaw.rowCount ?? 0, expiredDaily: expiredDaily.rowCount ?? 0 };
  }
}
