BEGIN;

-- 分析：開催の無い日の需要（#965、docs/host-analytics.md）。体験の一覧で日付を絞り込んだこと（`date_search`）を、
-- 一覧の体験ごとに、その日に空きがあるか（`日付:open|full|none`）と一緒に数える。体験のページで日付を選んだ（`date_pick`）
-- とは別のできごとにする：一覧で探しただけの人が、ファネルの「日付の選択」に入らないように。
-- 足すのは、できごとの名前の許可だけ。列・行・runtime の権限は変えない。
ALTER TABLE traveler_metric_events
  DROP CONSTRAINT traveler_metric_events_event_check,
  ADD CONSTRAINT traveler_metric_events_event_check CHECK (event IN (
    'view', 'dates_open', 'date_pick', 'checkout_start', 'section', 'dwell', 'impression', 'card_click', 'date_search'
  ));

ALTER TABLE traveler_metric_daily
  DROP CONSTRAINT traveler_metric_daily_event_check,
  ADD CONSTRAINT traveler_metric_daily_event_check CHECK (event IN (
    'view', 'dates_open', 'date_pick', 'checkout_start', 'section', 'dwell', 'impression', 'card_click', 'date_search'
  ));

COMMIT;
