BEGIN;
-- ホストを閉じる（#942 の2本目、docs/host-closure.md）。追加だけ。既存の行・制約は変えない。
-- 閉じる処理は1つのトランザクションで、ページと受付・紹介文・プロフィール・街の人・記事・メンバーと招待・カレンダー・
-- 通知・受取口座の同意・販売者表示をまとめて外す（ProviderClosureRepository.close）。閉じたホストは元に戻さない。
-- 予約・お金・同意・公開版の記録は残す（7年。オーナー了承済みの範囲）。

-- 1. 閉じた印。両方そろっているか、両方空か。一度付いたら外さない（下のトリガー）。
ALTER TABLE experience_providers
  ADD COLUMN closed_at timestamptz,
  ADD COLUMN closed_by_actor_id text CHECK (closed_by_actor_id IS NULL OR length(closed_by_actor_id) BETWEEN 1 AND 256),
  ADD CONSTRAINT experience_providers_closed_all_or_none CHECK ((closed_at IS NULL) = (closed_by_actor_id IS NULL));

CREATE FUNCTION experience_provider_closed_is_final() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.closed_at IS NOT NULL
     AND (NEW.closed_at IS DISTINCT FROM OLD.closed_at OR NEW.closed_by_actor_id IS DISTINCT FROM OLD.closed_by_actor_id) THEN
    RAISE EXCEPTION 'a closed provider stays closed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER experience_providers_closed_is_final
BEFORE UPDATE OF closed_at, closed_by_actor_id ON experience_providers
FOR EACH ROW EXECUTE FUNCTION experience_provider_closed_is_final();

-- 2. 閉じた記録（追記だけ）。1つのホストに1行。command_id は二重に押しても1回にするための鍵。
-- summary は、閉じたときに外したものの数だけ（名前・連絡先・金額は持たない）。
CREATE TABLE experience_provider_closures (
  provider_id text PRIMARY KEY REFERENCES experience_providers(id) ON DELETE RESTRICT,
  command_id uuid NOT NULL UNIQUE,
  closed_by_actor_id text NOT NULL CHECK (length(closed_by_actor_id) BETWEEN 1 AND 256),
  closed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  summary jsonb NOT NULL CHECK (jsonb_typeof(summary) = 'object')
);

CREATE FUNCTION protect_experience_provider_closures() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'experience_provider_closures is append-only' USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER experience_provider_closures_immutable
BEFORE UPDATE OR DELETE ON experience_provider_closures
FOR EACH ROW EXECUTE FUNCTION protect_experience_provider_closures();

-- 3. 販売者表示（特定商取引法の表示）の写し（追記だけ）。閉じるときに、表示の行の個人の項目を消す前に必ず1行書く。
-- 予約に固定される写し（bookings.seller_snapshot）は名前と表示ページの URL だけなので、閉じたあとに過去の予約の
-- お客さまへ示すのはこの写し。7年残す（消す job は作らない。docs/host-closure.md）。
CREATE TABLE provider_seller_disclosure_snapshots (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider_id text NOT NULL REFERENCES experience_providers(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (reason IN ('PROVIDER_CLOSED')),
  disclosure_version bigint NOT NULL CHECK (disclosure_version > 0),
  method text NOT NULL CHECK (method IN ('NATIVE', 'EXTERNAL')),
  seller_kind text NOT NULL CHECK (seller_kind IN ('PERSON', 'BUSINESS')),
  seller_display_name text NOT NULL CHECK (length(seller_display_name) BETWEEN 1 AND 300),
  representative_name text CHECK (representative_name IS NULL OR length(representative_name) BETWEEN 1 AND 200),
  public_address text CHECK (public_address IS NULL OR length(public_address) BETWEEN 1 AND 500),
  public_phone text CHECK (public_phone IS NULL OR length(public_phone) BETWEEN 1 AND 40),
  public_email text CHECK (public_email IS NULL OR length(public_email) BETWEEN 3 AND 254),
  external_url text CHECK (external_url IS NULL OR length(external_url) BETWEEN 1 AND 2048),
  consent_version text NOT NULL CHECK (length(consent_version) BETWEEN 1 AND 160),
  consented_at timestamptz NOT NULL,
  consented_by_actor_id text NOT NULL CHECK (length(consented_by_actor_id) BETWEEN 1 AND 256),
  captured_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  captured_by_actor_id text NOT NULL CHECK (length(captured_by_actor_id) BETWEEN 1 AND 256),
  UNIQUE (provider_id, reason, disclosure_version),
  CHECK ((method = 'NATIVE' AND public_address IS NOT NULL AND public_phone IS NOT NULL AND public_email IS NOT NULL AND external_url IS NULL)
      OR (method = 'EXTERNAL' AND public_address IS NULL AND public_phone IS NULL AND public_email IS NULL AND external_url IS NOT NULL))
);

CREATE FUNCTION protect_provider_seller_disclosure_snapshots() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'provider_seller_disclosure_snapshots is append-only' USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER provider_seller_disclosure_snapshots_immutable
BEFORE UPDATE OR DELETE ON provider_seller_disclosure_snapshots
FOR EACH ROW EXECUTE FUNCTION protect_provider_seller_disclosure_snapshots();

-- 4. メンバーが外れた時刻と理由（履歴のため）。外れている行だけが持つ。理由：自分で抜けた LEFT、外された REMOVED、
-- ホストを閉じた PROVIDER_CLOSED。既にある外れた行は空のまま（いつ・なぜは分からない）。
ALTER TABLE provider_memberships
  ADD COLUMN ended_at timestamptz,
  ADD COLUMN ended_reason text CHECK (ended_reason IN ('LEFT', 'REMOVED', 'PROVIDER_CLOSED')),
  ADD CONSTRAINT provider_memberships_ended_pair CHECK ((ended_at IS NULL) = (ended_reason IS NULL)),
  ADD CONSTRAINT provider_memberships_ended_only_inactive CHECK (NOT active OR ended_at IS NULL);

-- 外す経路ごとに列を書かなくて済むように、トリガーが埋める：外れるときは時刻と理由（書いていなければ REMOVED）、
-- 入り直すときは空に戻す。閉じたホストには、だれも入れない（招待・追加・登録のどの経路でも）。
-- ホストの行は FOR SHARE で読む：閉じる処理はホストの行を FOR NO KEY UPDATE で持つので、閉じている最中に入ろうとする書き込みは
-- その確定を待ち、確定した閉じた印を読んで断られる（FOR KEY SHARE や素の読み取りでは待たずに古い値を読み、入れてしまう）。
-- 外部キーの確かめ（KEY SHARE）は閉じる処理を待たないので、招待の承諾と閉じる処理が互いを待つことはない。
CREATE FUNCTION provider_membership_lifecycle() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  closed timestamptz;
BEGIN
  IF NEW.active THEN
    SELECT closed_at INTO closed FROM experience_providers WHERE id = NEW.provider_id FOR SHARE;
    IF closed IS NOT NULL THEN
      RAISE EXCEPTION 'a closed provider takes no members' USING ERRCODE = 'check_violation';
    END IF;
    NEW.ended_at := NULL;
    NEW.ended_reason := NULL;
  ELSIF TG_OP = 'INSERT' OR OLD.active THEN
    NEW.ended_at := COALESCE(NEW.ended_at, clock_timestamp());
    NEW.ended_reason := COALESCE(NEW.ended_reason, 'REMOVED');
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER provider_memberships_lifecycle
BEFORE INSERT OR UPDATE ON provider_memberships
FOR EACH ROW EXECUTE FUNCTION provider_membership_lifecycle();

-- 5. 閉じたホストのものを、もう一度公開しない（守りを二重に）。公開側の読み取りも閉じたホストを読まないが、
-- 事務局の代理の操作などで公開の状態に戻す書き込みは、ここで断る。外す書き込み（止める・取り下げる）は通す。
-- TG_ARGV[0] は、その表でホストを指す列の名前。ここではホストの行をロックしない：閉じる処理はこれらの行を消す・止めるので、
-- ロックを待つと互いを待つことがある。閉じている最中に書かれた行が残っても、公開側の読み取りが閉じたホストを読まない。
CREATE FUNCTION refuse_closed_provider_publication() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  provider text := to_jsonb(NEW) ->> TG_ARGV[0];
BEGIN
  IF provider IS NOT NULL AND EXISTS (SELECT 1 FROM experience_providers WHERE id = provider AND closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'a closed provider publishes nothing' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- 体験のページと受付：止めていない公開版の状態にしない。
CREATE TRIGGER experience_product_publication_states_closed_provider
BEFORE INSERT OR UPDATE ON experience_product_publication_states
FOR EACH ROW WHEN (NEW.current_publication_id IS NOT NULL AND NEW.self_stopped_at IS NULL)
EXECUTE FUNCTION refuse_closed_provider_publication('provider_id');

-- ホストについての記事：公開しない。
CREATE TRIGGER guide_articles_closed_provider
BEFORE INSERT OR UPDATE ON guide_articles
FOR EACH ROW WHEN (NEW.status = 'PUBLISHED' AND NEW.subject_kind = 'PROVIDER')
EXECUTE FUNCTION refuse_closed_provider_publication('subject_provider_id');

-- 街の人の掲載、メンバーのプロフィールの公開版、ホストの紹介文、ホストの写真の選択：足さない・変えない。
CREATE TRIGGER experience_people_listings_closed_provider
BEFORE INSERT OR UPDATE ON experience_people_listings
FOR EACH ROW EXECUTE FUNCTION refuse_closed_provider_publication('provider_id');

CREATE TRIGGER experience_provider_member_profile_publications_closed_provider
BEFORE INSERT OR UPDATE ON experience_provider_member_profile_publications
FOR EACH ROW WHEN (NEW.withdrawn_at IS NULL)
EXECUTE FUNCTION refuse_closed_provider_publication('provider_id');

CREATE TRIGGER provider_host_bios_closed_provider
BEFORE INSERT OR UPDATE ON provider_host_bios
FOR EACH ROW EXECUTE FUNCTION refuse_closed_provider_publication('provider_id');

CREATE TRIGGER experience_provider_media_selection_closed_provider
BEFORE INSERT OR UPDATE ON experience_provider_media_selection
FOR EACH ROW EXECUTE FUNCTION refuse_closed_provider_publication('provider_id');

COMMIT;
