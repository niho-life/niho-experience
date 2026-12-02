BEGIN;
-- 本人がホストのアカウントを消す（#942 の3本目、ADR 0004 §12、docs/host-closure.md）。追加だけ。既存の行は変えない（制約は、
-- 監査の記録の via に値を1つ足すだけ）。
-- 消すと、NIHO アカウントとの結び付けを外し（NIHO の識別番号は外した結び付けと監査の記録に残る）、メールアドレス・ログイン・
-- 通知・プッシュ・メンバーのプロフィールを消し、ほかのホストのメンバーから外れ、書いた記事を止めて著者の欄を消す
-- （ProviderClosureRepository と同じ形の HostAccountDeletionRepository.delete）。アカウントの行と ID（hst_）、
-- 予約・お金・同意・公開版・監査の記録は残す。

-- 1. 消した印。消したアカウントは停止の状態で、メールアドレスを持たない。一度付いたら外さない（下のトリガー）。
ALTER TABLE host_accounts
  ADD COLUMN deleted_at timestamptz,
  ADD CONSTRAINT host_accounts_deleted_check CHECK (deleted_at IS NULL OR (status = 'SUSPENDED' AND email IS NULL));

CREATE FUNCTION host_account_deleted_is_final() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    RAISE EXCEPTION 'a deleted host account stays deleted' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER host_accounts_deleted_is_final
BEFORE UPDATE OF deleted_at ON host_accounts
FOR EACH ROW EXECUTE FUNCTION host_account_deleted_is_final();

-- 2. 消した記録（追記だけ）。1つのアカウントに1行。command_id は二重に押しても1回にするための鍵。
-- summary は、消したものの数だけ（名前・連絡先・NIHO の ID は持たない）。
CREATE TABLE host_account_deletions (
  host_account_id text PRIMARY KEY REFERENCES host_accounts(id) ON DELETE RESTRICT,
  command_id uuid NOT NULL UNIQUE,
  deleted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  summary jsonb NOT NULL CHECK (jsonb_typeof(summary) = 'object')
);

CREATE FUNCTION protect_host_account_deletions() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'host_account_deletions is append-only' USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER host_account_deletions_immutable
BEFORE UPDATE OR DELETE ON host_account_deletions
FOR EACH ROW EXECUTE FUNCTION protect_host_account_deletions();

-- 3. 消したアカウントは、NIHO アカウントと結び付かず、どのホストのメンバーにもならない（招待・追加・登録のどの経路でも）。
-- 同じ NIHO アカウントでまた入るときは、新しいアカウントになる。アカウントの行は FOR SHARE で読む：消している最中の書き込みは
-- その確定を待ち、確定した消した印を読んで断られる。
CREATE FUNCTION refuse_deleted_host_account() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  account text := to_jsonb(NEW) ->> TG_ARGV[0];
  deleted timestamptz;
BEGIN
  IF account IS NOT NULL AND account ~ '^hst_[0-9a-f]{32}$' THEN
    SELECT deleted_at INTO deleted FROM host_accounts WHERE id = account FOR SHARE;
    IF deleted IS NOT NULL THEN
      RAISE EXCEPTION 'a deleted host account takes nothing new' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER host_account_identities_deleted_account
BEFORE INSERT ON host_account_identities
FOR EACH ROW EXECUTE FUNCTION refuse_deleted_host_account('host_account_id');

CREATE TRIGGER provider_memberships_deleted_account
BEFORE INSERT OR UPDATE ON provider_memberships
FOR EACH ROW WHEN (NEW.active)
EXECUTE FUNCTION refuse_deleted_host_account('member_identity_id');

-- 4. 監査の記録で、アカウントを消したときに外した結び付けを、設定からの手動の解除と見分ける（via に ACCOUNT_DELETION を足す）。
-- 外した結び付けの行は消さないので、NIHO の識別番号は、その行と監査の記録にだけ残る。
ALTER TABLE host_account_identity_events DROP CONSTRAINT host_account_identity_events_via_check;
ALTER TABLE host_account_identity_events ADD CONSTRAINT host_account_identity_events_via_check
  CHECK (via IN ('INVITATION', 'SETTINGS', 'OPS', 'WRITER', 'NIHO_STATUS', 'SELF_REGISTRATION', 'ACCOUNT_DELETION'));

COMMIT;
