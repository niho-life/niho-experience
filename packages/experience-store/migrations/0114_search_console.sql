BEGIN;

-- 検索での見つかり方（#950、Epic #944 の4本目）。Google Search Console（GSC）の Search Analytics API から、毎日1回、体験のページ
-- （/experiences/<slug>・/ja/experiences/<slug>）ごとの日ごとの数を取り込む。GSC は2〜3日遅れて確定するので、数日前までを毎回取り直す
-- （その日の行を消してから入れ直すので、二重に数えない）。2年で消す。個人の情報は無い（検索語は Google が集計し、少ないものを省いている）。

-- 体験 × ページの言語 × 日：検索結果に表示された回数・クリック・掲載順位（表示の回数で重みづけした和。平均は和 ÷ 表示）。
CREATE TABLE experience_search_daily (
  provider_id text NOT NULL,
  product_id text NOT NULL,
  locale text NOT NULL CHECK (locale IN ('en', 'ja')),
  day date NOT NULL,
  impressions integer NOT NULL CHECK (impressions >= 0),
  clicks integer NOT NULL CHECK (clicks >= 0),
  position_sum double precision NOT NULL CHECK (position_sum >= 0),
  PRIMARY KEY (provider_id, product_id, locale, day),
  FOREIGN KEY (provider_id, product_id) REFERENCES experience_products(provider_id, id) ON DELETE CASCADE
);
CREATE INDEX experience_search_daily_day_idx ON experience_search_daily (day);

-- 体験 × 日 × 検索語（両方の言語のページを合わせて）。主な検索語（上位10）を出すため。
CREATE TABLE experience_search_queries_daily (
  provider_id text NOT NULL,
  product_id text NOT NULL,
  day date NOT NULL,
  query text NOT NULL CHECK (length(query) BETWEEN 1 AND 300),
  impressions integer NOT NULL CHECK (impressions >= 0),
  clicks integer NOT NULL CHECK (clicks >= 0),
  position_sum double precision NOT NULL CHECK (position_sum >= 0),
  PRIMARY KEY (provider_id, product_id, day, query),
  FOREIGN KEY (provider_id, product_id) REFERENCES experience_products(provider_id, id) ON DELETE CASCADE
);
CREATE INDEX experience_search_queries_daily_day_idx ON experience_search_queries_daily (day);

-- 取り込みの状態（プロパティごとに1行）。画面は「最後に取り込んだ日」と、つながっているかを出す（失敗・遅れを隠さない）。
-- NOT_CONNECTED：GSC がこのアカウントに読ませない（Search Console にまだ足されていない、または API が有効でない）。job は成功として終える。
CREATE TABLE experience_search_ingestion (
  property text PRIMARY KEY CHECK (property ~ '^https://[a-z0-9.-]+/$'),
  status text NOT NULL CHECK (status IN ('CONNECTED', 'NOT_CONNECTED', 'FAILED')),
  detail text CHECK (detail IS NULL OR detail IN ('PERMISSION', 'API_DISABLED', 'UNAVAILABLE', 'INVALID_RESPONSE')),
  -- GSC に数のある最後の日（データの新しさ。「◯日前まで」）。
  data_through date,
  last_attempt_at timestamptz NOT NULL,
  last_success_at timestamptz,
  -- つながっていないことを、その日に一度だけ記録する（ログで騒がない）。
  quiet_logged_on date
);

COMMIT;
