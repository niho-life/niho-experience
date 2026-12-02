BEGIN;
-- 旅行者の画面のできごとを、人を特定せずに日ごとに数える（#945、Epic #944、docs/host-analytics.md）。
-- cookie を使わず、IP アドレスも、URL のパスも、検索語も、名前やメールも持たない。人数は、ブラウザーのタブの中だけで使う
-- 使い捨ての印（`visitor`。sessionStorage の乱数）で、その日のうちに数える。生のできごとは、日本時間の日が終わったら
-- 集計して消し（最大2日）、日ごとの数だけを2年残す。

-- 生のできごと：日本時間の日が終わるまで（最大2日）。集計の job が、日ごとの数にしてから消す。
CREATE TABLE traveler_metric_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- 届いた日（日本時間）。集計はこの日ごと。
  day date NOT NULL DEFAULT ((clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date),
  provider_id text NOT NULL CHECK (length(provider_id) BETWEEN 1 AND 256),
  product_id text NOT NULL CHECK (length(product_id) BETWEEN 1 AND 256),
  locale text NOT NULL CHECK (locale IN ('en', 'ja')),
  -- 流入の分類だけ（referrer のホスト名や URL は残さない）。
  source text NOT NULL CHECK (source IN (
    'niho_list', 'niho_article', 'niho_host', 'search', 'instagram', 'x', 'facebook', 'line', 'tiktok',
    'other_social', 'share_link', 'partner', 'direct', 'other'
  )),
  -- 共有リンクの印（`?l=`）。無ければ空。
  share_link text NOT NULL DEFAULT '' CHECK (share_link = '' OR share_link ~ '^[a-z0-9]{6,16}$'),
  event text NOT NULL CHECK (event IN (
    'view', 'dates_open', 'date_pick', 'checkout_start', 'section', 'dwell', 'impression', 'card_click'
  )),
  -- できごとの区切り：date_pick は「日付:空き具合」、section は節、dwell は秒、impression と card_click は置き場所。
  detail text NOT NULL DEFAULT '' CHECK (length(detail) <= 40 AND detail ~ '^[a-z0-9:_-]*$'),
  -- date_pick の人数。
  guests smallint CHECK (guests BETWEEN 1 AND 99),
  visitor text NOT NULL CHECK (visitor ~ '^[0-9a-f]{16,32}$')
);
CREATE INDEX traveler_metric_events_day ON traveler_metric_events (day, provider_id, product_id);
-- 集計し損ねた古い行を、到着の時刻で消すため。
CREATE INDEX traveler_metric_events_received ON traveler_metric_events (received_at);

-- 日ごとの数（2年）。人数（visitors）は、その日の中で印が違うものの数。
-- 人数は足し合わせられない（同じ人が2つの流入に入る）ので、まとめの行も持つ：locale・source の 'all' は「すべて」。
--   体験・日・できごとの人数（まとめ・ファネル）    locale='all', source='all', share_link='', detail=''
--   流入ごと（共有リンクは印ごと）                 locale='all', source=<流入>, share_link=<印>, detail=''
--   言語ごと                                       locale=<言語>, source='all', share_link='', detail=''
--   区切りごと（節・時間・日付・置き場所）           locale='all', source='all', share_link='', detail=<区切り>
--   いちばん細かい行                               locale=<言語>, source=<流入>, share_link=<印>, detail=<区切り>
CREATE TABLE traveler_metric_daily (
  day date NOT NULL,
  provider_id text NOT NULL CHECK (length(provider_id) BETWEEN 1 AND 256),
  product_id text NOT NULL CHECK (length(product_id) BETWEEN 1 AND 256),
  locale text NOT NULL CHECK (locale IN ('en', 'ja', 'all')),
  source text NOT NULL CHECK (source IN (
    'niho_list', 'niho_article', 'niho_host', 'search', 'instagram', 'x', 'facebook', 'line', 'tiktok',
    'other_social', 'share_link', 'partner', 'direct', 'other', 'all'
  )),
  share_link text NOT NULL DEFAULT '' CHECK (share_link = '' OR share_link ~ '^[a-z0-9]{6,16}$'),
  event text NOT NULL CHECK (event IN (
    'view', 'dates_open', 'date_pick', 'checkout_start', 'section', 'dwell', 'impression', 'card_click'
  )),
  detail text NOT NULL DEFAULT '' CHECK (length(detail) <= 40 AND detail ~ '^[a-z0-9:_-]*$'),
  visitors integer NOT NULL CHECK (visitors >= 0),
  events integer NOT NULL CHECK (events >= visitors),
  -- date_pick の人数の合計（平均の人数を出すため）。
  guests integer NOT NULL DEFAULT 0 CHECK (guests >= 0),
  PRIMARY KEY (provider_id, product_id, day, locale, source, share_link, event, detail)
);
-- 2年を越えた行を日で消すため（ホストの分析タブは、主キーの頭の提供者・体験・日で読む）。
CREATE INDEX traveler_metric_daily_day ON traveler_metric_daily (day);

-- 共有リンクの印（置き場所ごとのリンク。作る画面は #944 の2本目）。印は推測しにくい短い乱数。
CREATE TABLE traveler_share_links (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9]{6,16}$'),
  provider_id text NOT NULL REFERENCES experience_providers(id) ON DELETE CASCADE,
  -- 無ければ、ホストのページへのリンク。
  product_id text,
  placement text NOT NULL CHECK (length(btrim(placement)) BETWEEN 1 AND 60),
  locale text NOT NULL CHECK (locale IN ('en', 'ja')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (provider_id, product_id) REFERENCES experience_products(provider_id, id) ON DELETE CASCADE
);
CREATE INDEX traveler_share_links_provider ON traveler_share_links (provider_id);
COMMIT;
