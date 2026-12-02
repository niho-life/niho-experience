import { randomInt } from "node:crypto";
import type { Pool } from "pg";
import { StoreAccessDeniedError, StoreValidationError } from "./errors.ts";
import { calendarMembershipRole } from "./product-calendar-authorization.ts";
import { VISIBLE_PUBLICATIONS_CTE } from "./public-publication-scope.ts";
import type { DbRow } from "./rows.ts";
import { withTransaction } from "./transaction.ts";
import type { TravelerMetricSource } from "./traveler-metrics.ts";
import type { HostActor } from "./types.ts";
import { assertStoreIdentifier } from "./validation.ts";

/*
 * 分析タブ（#946、Epic #944 の2本目、docs/host-analytics.md）の読み取りと、共有リンクの作成・削除。
 * 1本目（#945、migration 0115）の日ごとの数（traveler_metric_daily のまとめの行）と、確定した予約を、期間と前の同じ長さの期間で読む。
 * 読めるのは、そのホストの OWNER とメンバー（体験の担当者 operator は読まない）。共有リンクを作る・消すのは OWNER だけ。
 * ほかのホストの数は集めない（すべての文が provider_id で絞る）。人の名前・メール・予約の番号は返さない（数だけ）。
 */

/** 分析タブが読むできごと（ファネルの4段。5段目の予約は bookings から）。 */
export const HOST_ANALYTICS_EVENTS = ["view", "dates_open", "date_pick", "checkout_start"] as const;
export type HostAnalyticsEvent = (typeof HOST_ANALYTICS_EVENTS)[number];

/** 1つのホストが持てる共有リンクの数（置き場所ごとのリンク。足りなくなれば古いものを消す）。 */
export const HOST_SHARE_LINK_LIMIT = 100;
/** 共有リンクの置き場所の名前の長さ（migration 0115 の CHECK と同じ）。 */
export const HOST_SHARE_LINK_PLACEMENT_MAX = 60;
/** 共有リンクの印の長さ（`^[a-z0-9]{6,16}$` の中。10字で 36^10 ≈ 3.6×10^15 通り：推測しにくい）。 */
const SHARE_LINK_ID_LENGTH = 10;
const SHARE_LINK_ID = /^[a-z0-9]{6,16}$/;
const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PRODUCT_LIMIT = 200;

export type HostAnalyticsPeriodKey = "current" | "previous";

/** 日ごとの数の合計（期間・体験・流入・共有リンクの印・できごと）。`source` が `all` の行は、その体験のすべての流入（人数は流入の和ではない）。 */
export interface HostAnalyticsMetricRow {
  readonly period: HostAnalyticsPeriodKey;
  readonly productId: string;
  readonly source: TravelerMetricSource | "all";
  readonly shareLink: string;
  readonly event: HostAnalyticsEvent;
  /** 日ごとの人数の和（同じ人が別の日にも来れば2と数える）。 */
  readonly visitors: number;
}

/** 確定した予約の数（期間・体験・予約に残る流入ごと）。utm のキーは予約の表のまま（`utmSource` など）。消去後の予約は utm が無い。 */
export interface HostAnalyticsBookingRow {
  readonly period: HostAnalyticsPeriodKey;
  readonly productId: string;
  readonly utm: Readonly<Partial<Record<"utmSource" | "utmMedium" | "utmCampaign" | "utmContent", string>>> | null;
  readonly salesChannel: "SITE" | "EMBED" | null;
  /** 数え始めた日（`countingSince`）以後に作られた予約か（ファネル・予約率は、数えている日の予約だけで割る）。 */
  readonly counted: boolean;
  readonly bookings: number;
}

export interface HostAnalyticsProduct {
  readonly id: string;
  readonly title: string;
  readonly status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  /** 公開中のページの slug。公開ページが無ければ null（共有リンクを作れない）。 */
  readonly slug: string | null;
}

export interface HostShareLink {
  readonly id: string;
  /** null はホストのページへのリンク（公開のホストのページができるまで、作る画面には出さない）。 */
  readonly productId: string | null;
  readonly placement: string;
  readonly locale: "en" | "ja";
  readonly createdAt: string;
}

/**
 * 分析タブの診断・日程の需要・エンゲージメント（#947）が読む区切り。`date_pick`（体験のページで選ばれた日）と `date_search`（一覧で探された日、
 * #965）の区切りは「日:空き具合」。
 */
export const HOST_ANALYTICS_DETAIL_EVENTS = ["section", "dwell", "impression", "card_click", "date_pick", "date_search"] as const;
export type HostAnalyticsDetailEvent = (typeof HOST_ANALYTICS_DETAIL_EVENTS)[number];

/** 期間（今の期間だけ）の、区切りごとの数（まとめの行：`locale='all'`・`source='all'`・`share_link=''`・`detail<>''`）。 */
export interface HostAnalyticsDetailRow {
  readonly productId: string;
  readonly event: HostAnalyticsDetailEvent;
  readonly detail: string;
  /** 日ごとの人数の和（節・見ていた時間・選ばれた日は、こちらを読む）。 */
  readonly visitors: number;
  /** 回数の和（カードの表示・クリックは「回」なので、こちらを読む。同じタブで5回表示されれば5）。 */
  readonly events: number;
}

/** 期間（今の期間だけ）の、ページの言語ごとの閲覧の人数の和。 */
export interface HostAnalyticsLocaleRow {
  readonly productId: string;
  readonly locale: "en" | "ja";
  readonly visitors: number;
}

export interface HostAnalyticsData {
  /** 数え始めた日（日本時間。日ごとの数・まだ集計していない生の行の最も古い日）。まだ1件も無ければ null。 */
  readonly countingSince: string | null;
  readonly products: readonly HostAnalyticsProduct[];
  readonly metrics: readonly HostAnalyticsMetricRow[];
  readonly bookings: readonly HostAnalyticsBookingRow[];
  readonly shareLinks: readonly HostShareLink[];
  /** 節・見ていた時間・カードの表示とクリック・選ばれた日（#947）・一覧で探された日（#965）。 */
  readonly details: readonly HostAnalyticsDetailRow[];
  /** 言語ごとの閲覧（#947）。 */
  readonly locales: readonly HostAnalyticsLocaleRow[];
}

export type HostShareLinkCreate =
  | { readonly status: "created"; readonly link: HostShareLink }
  /** その体験に公開中のページが無い（または、ほかのホストの体験・知らない体験）。 */
  | { readonly status: "not_public" }
  /** `HOST_SHARE_LINK_LIMIT` に達した。 */
  | { readonly status: "limit" };

function assertDay(value: string, field: string): void {
  if (!DAY.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) throw new StoreValidationError(`${field} must be a calendar day.`);
}

const day = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value);
  return DAY.test(text.slice(0, 10)) ? text.slice(0, 10) : null;
};

/**
 * 置き場所の名前：前後の空白を落とし、改行などの制御文字と、向きを変える文字（双方向の上書き・埋め込み・分離、BOM）は空白に。1〜60字。
 * ZWJ でつないだ絵文字や異体字セレクター（ほかの書式文字）は、そのまま残す（割らない）。
 */
export function shareLinkPlacement(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]+/gu, " ").replace(/\s+/g, " ").trim();
  return text.length >= 1 && [...text].length <= HOST_SHARE_LINK_PLACEMENT_MAX ? text : null;
}

export function newShareLinkId(): string {
  let id = "";
  for (let i = 0; i < SHARE_LINK_ID_LENGTH; i += 1) id += ALPHABET[randomInt(ALPHABET.length)];
  return id;
}

const shareLinkOf = (row: DbRow): HostShareLink => ({
  id: String(row.id),
  productId: row.product_id === null || row.product_id === undefined ? null : String(row.product_id),
  placement: String(row.placement),
  locale: row.locale === "ja" ? "ja" : "en",
  createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : new Date(String(row.created_at)).toISOString(),
});

const utmOf = (value: unknown): HostAnalyticsBookingRow["utm"] => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const utm: Partial<Record<"utmSource" | "utmMedium" | "utmCampaign" | "utmContent", string>> = {};
  for (const key of ["utmSource", "utmMedium", "utmCampaign", "utmContent"] as const) {
    const entry = (value as Record<string, unknown>)[key];
    if (typeof entry === "string") utm[key] = entry;
  }
  return utm;
};

export class HostAnalyticsRepository {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  /**
   * 期間（`from`〜`to`、両端を含む）と、前の期間（`previousFrom`〜`from` の前日）の数を読む。日は日本時間。
   * 日ごとの数は、まとめの行（`locale='all'`・`detail=''`）だけ：体験ごとのすべての流入（`source='all'`）と、流入ごと（共有リンクは印ごと）。
   * 前の期間は、体験ごとのすべての流入だけ（比べるのは、まとめとファネルだけ）。
   * 予約は確定したもの（あとで取り消した予約は含まない）を、申込の日（`created_at`、日本時間）で数える：閲覧と同じ日のファネルに入るように。
   * 承認制の予約も、承認された日ではなく申込の日に入る。
   * 日ごとの数と予約は、このホストの体験の id で絞る（`productId` が、このホストの体験なら、その体験だけ）。
   */
  async read(actor: HostActor, input: { readonly from: string; readonly to: string; readonly previousFrom: string; readonly productId?: string }): Promise<HostAnalyticsData> {
    assertStoreIdentifier(actor.providerId, "actor.providerId");
    assertStoreIdentifier(actor.actorId, "actor.actorId");
    assertDay(input.from, "from");
    assertDay(input.to, "to");
    assertDay(input.previousFrom, "previousFrom");
    if (!(input.previousFrom <= input.from && input.from <= input.to)) throw new StoreValidationError("The analytics period is out of order.");
    if (input.productId !== undefined) assertStoreIdentifier(input.productId, "productId");
    return withTransaction(this.#pool, async (client) => {
      if (!(await calendarMembershipRole(client, actor))) throw new StoreAccessDeniedError();
      const products = await client.query<DbRow>(
        `WITH ${VISIBLE_PUBLICATIONS_CTE}
         SELECT p.id, p.public_title, p.status, (SELECT v.slug FROM visible_publications v WHERE v.provider_id=p.provider_id AND v.product_id=p.id LIMIT 1) AS slug
           FROM experience_products p
          WHERE p.provider_id=$1
          ORDER BY (p.status='ARCHIVED'), p.public_title COLLATE "C", p.id COLLATE "C"
          LIMIT ${PRODUCT_LIMIT}`,
        [actor.providerId],
      );
      const ids = products.rows.map((row) => String(row.id));
      const productIds = input.productId !== undefined && ids.includes(input.productId) ? [input.productId] : ids;
      const metrics = await client.query<DbRow>(
        `SELECT CASE WHEN day >= $3::date THEN 'current' ELSE 'previous' END AS period,
                product_id, source, share_link, event, sum(visitors)::bigint AS visitors
           FROM traveler_metric_daily
          WHERE provider_id=$1 AND day BETWEEN $2::date AND $4::date
            AND product_id = ANY($6::text[])
            AND locale='all' AND detail='' AND event = ANY($5::text[])
            AND (source='all' OR day >= $3::date)
          GROUP BY 1, product_id, source, share_link, event`,
        [actor.providerId, input.previousFrom, input.from, input.to, HOST_ANALYTICS_EVENTS, productIds],
      );
      // 数え始めた日：日ごとの数（日の索引）と、まだ集計していない今日の生の行（日の索引）の最も古い日。提供者によらない（計測を入れた日）。
      const since = await client.query<DbRow>(
        `SELECT least((SELECT min(day) FROM traveler_metric_daily), (SELECT min(day) FROM traveler_metric_events))::text AS since`,
      );
      const countingSince = day(since.rows[0]?.since);
      const bookings = await client.query<DbRow>(
        `SELECT CASE WHEN b.created_at >= ($3::date::timestamp AT TIME ZONE 'Asia/Tokyo') THEN 'current' ELSE 'previous' END AS period,
                b.product_id, g.utm, g.sales_channel,
                coalesce(b.created_at >= ($5::date::timestamp AT TIME ZONE 'Asia/Tokyo'), false) AS counted,
                count(*)::bigint AS bookings
           FROM bookings b
           LEFT JOIN booking_guests g ON g.provider_id=b.provider_id AND g.booking_id=b.id
          WHERE b.provider_id=$1 AND b.status='CONFIRMED' AND b.product_id = ANY($6::text[])
            AND b.created_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Tokyo')
            AND b.created_at < (($4::date + 1)::timestamp AT TIME ZONE 'Asia/Tokyo')
          GROUP BY 1, b.product_id, g.utm, g.sales_channel, 5`,
        [actor.providerId, input.previousFrom, input.from, input.to, countingSince, productIds],
      );
      const links = await client.query<DbRow>(
        `SELECT id, product_id, placement, locale, created_at FROM traveler_share_links
          WHERE provider_id=$1 ORDER BY created_at DESC, id LIMIT ${HOST_SHARE_LINK_LIMIT}`,
        [actor.providerId],
      );
      // 診断・日程の需要・エンゲージメント（#947）：今の期間の、区切りごとのまとめの行と、言語ごとの閲覧。
      const details = await client.query<DbRow>(
        `SELECT product_id, event, detail, sum(visitors)::bigint AS visitors, sum(events)::bigint AS events
           FROM traveler_metric_daily
          WHERE provider_id=$1 AND day BETWEEN $2::date AND $3::date AND product_id = ANY($4::text[])
            AND locale='all' AND source='all' AND share_link='' AND detail<>'' AND event = ANY($5::text[])
          GROUP BY product_id, event, detail`,
        [actor.providerId, input.from, input.to, productIds, HOST_ANALYTICS_DETAIL_EVENTS],
      );
      const locales = await client.query<DbRow>(
        `SELECT product_id, locale, sum(visitors)::bigint AS visitors
           FROM traveler_metric_daily
          WHERE provider_id=$1 AND day BETWEEN $2::date AND $3::date AND product_id = ANY($4::text[])
            AND locale IN ('en','ja') AND source='all' AND share_link='' AND detail='' AND event='view'
          GROUP BY product_id, locale`,
        [actor.providerId, input.from, input.to, productIds],
      );
      return {
        countingSince,
        products: products.rows.map((row) => ({
          id: String(row.id),
          title: String(row.public_title),
          status: row.status === "PUBLISHED" || row.status === "ARCHIVED" ? row.status : "DRAFT",
          slug: row.slug === null || row.slug === undefined ? null : String(row.slug),
        })),
        metrics: metrics.rows.map((row) => ({
          period: row.period === "previous" ? "previous" : "current",
          productId: String(row.product_id),
          source: String(row.source) as HostAnalyticsMetricRow["source"],
          shareLink: String(row.share_link ?? ""),
          event: String(row.event) as HostAnalyticsEvent,
          visitors: Number(row.visitors),
        })),
        bookings: bookings.rows.map((row) => ({
          period: row.period === "previous" ? "previous" : "current",
          productId: String(row.product_id),
          utm: utmOf(row.utm),
          salesChannel: row.sales_channel === "EMBED" ? "EMBED" : row.sales_channel === "SITE" ? "SITE" : null,
          counted: row.counted === true,
          bookings: Number(row.bookings),
        })),
        shareLinks: links.rows.map(shareLinkOf),
        details: details.rows.map((row) => ({
          productId: String(row.product_id),
          event: String(row.event) as HostAnalyticsDetailEvent,
          detail: String(row.detail),
          visitors: Number(row.visitors),
          events: Number(row.events),
        })),
        locales: locales.rows.map((row) => ({
          productId: String(row.product_id),
          locale: row.locale === "ja" ? "ja" : "en",
          visitors: Number(row.visitors),
        })),
      };
    });
  }

  /**
   * 共有リンクを作る（OWNER だけ）。体験に公開中のページがあるときだけ（リンクの先が開くように）。印は推測しにくい10字の乱数。
   * ホストのページへのリンク（`productId: null`）は、公開のホストのページができるまで作らない。
   */
  async createShareLink(actor: HostActor, input: { readonly productId: string; readonly placement: string; readonly locale: "en" | "ja" }): Promise<HostShareLinkCreate> {
    assertStoreIdentifier(actor.providerId, "actor.providerId");
    assertStoreIdentifier(actor.actorId, "actor.actorId");
    assertStoreIdentifier(input.productId, "productId");
    const placement = shareLinkPlacement(input.placement);
    if (!placement) throw new StoreValidationError(`placement must be 1-${HOST_SHARE_LINK_PLACEMENT_MAX} characters.`);
    if (input.locale !== "en" && input.locale !== "ja") throw new StoreValidationError("locale must be en or ja.");
    return withTransaction(this.#pool, async (client) => {
      if ((await calendarMembershipRole(client, actor, ["OWNER"])) !== "OWNER") throw new StoreAccessDeniedError();
      const page = await client.query<DbRow>(
        `WITH ${VISIBLE_PUBLICATIONS_CTE}
         SELECT 1 FROM visible_publications WHERE provider_id=$1 AND product_id=$2 LIMIT 1`,
        [actor.providerId, input.productId],
      );
      if (!page.rows[0]) return { status: "not_public" };
      // 同じホストの作成が同時に来ても、上限を越えないように（ホストごとに順番に）。
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 53))", [`traveler-share-links:${actor.providerId}`]);
      const count = await client.query<DbRow>("SELECT count(*)::int AS n FROM traveler_share_links WHERE provider_id=$1", [actor.providerId]);
      if (Number(count.rows[0]?.n ?? 0) >= HOST_SHARE_LINK_LIMIT) return { status: "limit" };
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const inserted = await client.query<DbRow>(
          `INSERT INTO traveler_share_links (id, provider_id, product_id, placement, locale)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO NOTHING
           RETURNING id, product_id, placement, locale, created_at`,
          [newShareLinkId(), actor.providerId, input.productId, placement, input.locale],
        );
        if (inserted.rows[0]) return { status: "created", link: shareLinkOf(inserted.rows[0]) };
      }
      throw new Error("Could not choose an unused share link id.");
    });
  }

  /** 共有リンクを消す（OWNER だけ）。消したら true。数えた日ごとの数は残る（その印は、もう数えない）。 */
  async deleteShareLink(actor: HostActor, id: string): Promise<boolean> {
    assertStoreIdentifier(actor.providerId, "actor.providerId");
    assertStoreIdentifier(actor.actorId, "actor.actorId");
    if (!SHARE_LINK_ID.test(id)) return false;
    return withTransaction(this.#pool, async (client) => {
      if ((await calendarMembershipRole(client, actor, ["OWNER"])) !== "OWNER") throw new StoreAccessDeniedError();
      const deleted = await client.query("DELETE FROM traveler_share_links WHERE provider_id=$1 AND id=$2", [actor.providerId, id]);
      return (deleted.rowCount ?? 0) > 0;
    });
  }
}
