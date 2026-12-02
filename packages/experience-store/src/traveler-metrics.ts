import type { Pool } from "pg";
import { StoreValidationError } from "./errors.ts";
import { VISIBLE_PUBLICATIONS_CTE } from "./public-publication-scope.ts";

/*
 * 旅行者の画面のできごとを、人を特定せずに日ごとに数える（#945、docs/host-analytics.md）。
 * 生のできごと（traveler_metric_events）は、日本時間の日が終わったら日ごとの数（traveler_metric_daily）にして消す。
 * 日ごとの数は2年。IP アドレス・URL のパス・検索語・名前やメールは、どの表にも入らない（入れる列が無い）。
 */

export const TRAVELER_METRIC_EVENTS = ["view", "dates_open", "date_pick", "checkout_start", "section", "dwell", "impression", "card_click"] as const;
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
  /** 足した・作った日ごとの行。 */
  readonly dailyRows: number;
  /** 集計されずに古くなって消した生の行（ふつうは 0）。 */
  readonly expiredRaw: number;
  /** 2年を越えて消した日ごとの行。 */
  readonly expiredDaily: number;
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
   * 公開中の体験のページの slug から、その体験（提供者と商品）。公開ページが無い slug（知らない体験・止めた体験・NIHO の旧い体験）は null。
   * 同じ slug を2つの提供者が公開していて決められないときも null（数えない）。
   */
  async publicProductBySlug(slug: string): Promise<{ readonly providerId: string; readonly productId: string } | null> {
    if (typeof slug !== "string" || slug.length < 1 || slug.length > SLUG_MAX) return null;
    const result = await this.#pool.query<{ provider_id: string; product_id: string }>(
      `WITH ${VISIBLE_PUBLICATIONS_CTE}
       SELECT provider_id, product_id FROM visible_publications WHERE slug=$1 LIMIT 2`,
      [slug],
    );
    if (result.rows.length !== 1) return null;
    const row = result.rows[0]!;
    return { providerId: String(row.provider_id), productId: String(row.product_id) };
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
   * 日本時間で終わった日の生のできごとを、日ごとの数にして消す（1つの文で：数えたものだけが消える）。
   * 人数は、その日の中の印の数。同じ日の行があとから届いたときは足す（その分の人数は重なることがある）。
   * あわせて、集計し損ねた古い生の行（2日越え）と、2年を越えた日ごとの数を消す。
   * まだ終わっていない日（今日）は残す：その日のうちの人数を数えるため。
   */
  async aggregate(now: Date = new Date()): Promise<TravelerMetricAggregation> {
    const client = await this.#pool.connect();
    try {
      await client.query("BEGIN");
      const folded = await client.query<{ aggregated: string; daily_rows: string }>(
        `WITH today AS (SELECT ($1::timestamptz AT TIME ZONE 'Asia/Tokyo')::date AS day),
         done AS (
           DELETE FROM traveler_metric_events e USING today WHERE e.day < today.day
           RETURNING e.day, e.provider_id, e.product_id, e.locale, e.source, e.share_link, e.event, e.detail, e.guests, e.visitor
         ),
         summed AS (
           SELECT day, provider_id, product_id, locale, source, share_link, event, detail,
                  count(DISTINCT visitor)::int AS visitors, count(*)::int AS events, coalesce(sum(guests), 0)::int AS guests
             FROM done
            GROUP BY day, provider_id, product_id, locale, source, share_link, event, detail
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
        [now.toISOString()],
      );
      const expiredRaw = await client.query(
        `DELETE FROM traveler_metric_events WHERE received_at < $1::timestamptz - make_interval(days => $2)`,
        [now.toISOString(), TRAVELER_METRIC_RAW_DAYS],
      );
      const expiredDaily = await client.query(
        `DELETE FROM traveler_metric_daily
          WHERE day < (($1::timestamptz AT TIME ZONE 'Asia/Tokyo')::date - make_interval(years => $2))::date`,
        [now.toISOString(), TRAVELER_METRIC_RETENTION_YEARS],
      );
      await client.query("COMMIT");
      const row = folded.rows[0];
      return {
        aggregated: Number(row?.aggregated ?? 0),
        dailyRows: Number(row?.daily_rows ?? 0),
        expiredRaw: expiredRaw.rowCount ?? 0,
        expiredDaily: expiredDaily.rowCount ?? 0,
      };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
