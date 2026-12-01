BEGIN;

-- 記事を書く画面の作り直し (#928, Epic #924, 決定 E・F): a Japanese article and an English article are tied one to one, and the other
-- one can be made from the first (translated, or from empty). The tie is three optional columns on `guide_articles`; nothing is written
-- into `content` (the version before this one reads that jsonb with a strict key list and would refuse a new key, so a rollback could no
-- longer read the list). Additive: every column may be NULL and has no default, so the version before this one runs on it unchanged, and
-- an article that was paired by this version reads, saves, publishes and stops in the version before it as any other article does.
--
--   pair_id                    both articles of a pair carry the same uuid; NULL = not paired
--   translated_from_article_id the article this one was translated from (set once, on the translated one)
--   translated_from_revision   the source's revision when it was translated, so the other screen can say the source changed since
--
-- What the database keeps (the web layer checks the same before it asks):
--   - a paired article declares its language (en or ja), and a pair holds one article of each: a unique index on (pair_id, language)
--   - both articles of a pair belong to the same subject: the same provider, or the same writer (the trigger below)
--   - once set, the pair and the translation source never change; deleting an article is not allowed anyway (publications restrict it),
--     so stopping, publishing or editing one never reaches the other
-- The trigger fires only for a row that carries a tie, so no other write to `guide_articles` pays for it. `search_path` is part of the
-- definition (as in 0100): a temporary table of a session's own cannot stand in for `guide_articles`.
ALTER TABLE guide_articles
  ADD COLUMN pair_id uuid,
  ADD COLUMN translated_from_article_id text,
  ADD COLUMN translated_from_revision bigint,
  ADD CONSTRAINT guide_articles_translated_from_fk
    FOREIGN KEY (translated_from_article_id) REFERENCES guide_articles(id) ON DELETE RESTRICT,
  ADD CONSTRAINT guide_articles_translated_from_fields CHECK (
    (translated_from_article_id IS NULL) = (translated_from_revision IS NULL)
    AND (translated_from_revision IS NULL OR translated_from_revision > 0)
    AND translated_from_article_id IS DISTINCT FROM id
    AND (translated_from_article_id IS NULL OR pair_id IS NOT NULL)
  ),
  ADD CONSTRAINT guide_articles_pair_language CHECK (pair_id IS NULL OR COALESCE(content->>'language', '') IN ('en', 'ja'));

CREATE UNIQUE INDEX guide_articles_pair_language_unique
  ON guide_articles (pair_id, (content->>'language'))
  WHERE pair_id IS NOT NULL;

CREATE FUNCTION guide_articles_check_pair() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.pair_id IS NOT NULL AND NEW.pair_id IS DISTINCT FROM OLD.pair_id THEN
      RAISE EXCEPTION 'a guide article pair does not change' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.translated_from_article_id IS NOT NULL
       AND (NEW.translated_from_article_id IS DISTINCT FROM OLD.translated_from_article_id
            OR NEW.translated_from_revision IS DISTINCT FROM OLD.translated_from_revision) THEN
      RAISE EXCEPTION 'a guide article translation source does not change' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.pair_id IS NOT NULL THEN
    -- Two writers tying articles into one pair at once see each other's row only after this lock.
    PERFORM pg_advisory_xact_lock(hashtextextended('guide-pair:' || NEW.pair_id::text, 0));
    IF EXISTS (
      SELECT 1 FROM guide_articles other
       WHERE other.pair_id = NEW.pair_id AND other.id <> NEW.id
         AND (other.subject_kind IS DISTINCT FROM NEW.subject_kind
              OR other.subject_provider_id IS DISTINCT FROM NEW.subject_provider_id
              OR (NEW.subject_kind = 'WRITER' AND other.creator_actor_id IS DISTINCT FROM NEW.creator_actor_id))
    ) THEN
      RAISE EXCEPTION 'guide articles of another provider or writer cannot be paired' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.translated_from_article_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM guide_articles source
       WHERE source.id = NEW.translated_from_article_id AND source.pair_id = NEW.pair_id
    ) THEN
      RAISE EXCEPTION 'a guide article is translated from its pair only' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- (An INSERT trigger may not name OLD in its WHEN, so the two events are two triggers.)
CREATE TRIGGER guide_articles_pair_check_insert
BEFORE INSERT ON guide_articles
FOR EACH ROW
WHEN (NEW.pair_id IS NOT NULL OR NEW.translated_from_article_id IS NOT NULL)
EXECUTE FUNCTION guide_articles_check_pair();

CREATE TRIGGER guide_articles_pair_check_update
BEFORE UPDATE OF pair_id, translated_from_article_id, translated_from_revision ON guide_articles
FOR EACH ROW
WHEN (NEW.pair_id IS NOT NULL OR NEW.translated_from_article_id IS NOT NULL
      OR OLD.pair_id IS NOT NULL OR OLD.translated_from_article_id IS NOT NULL)
EXECUTE FUNCTION guide_articles_check_pair();

COMMIT;
