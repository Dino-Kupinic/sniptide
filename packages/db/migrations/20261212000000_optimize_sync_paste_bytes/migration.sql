DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'paste' AND column_name = 'first_language'
  ) THEN
    CREATE OR REPLACE FUNCTION sync_paste_bytes() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE
      target uuid;
      previous uuid;
      new_bytes integer;
      new_lang text;
      cur_bytes integer;
      cur_lang text;
    BEGIN
      IF TG_OP = 'UPDATE'
        AND OLD.paste_id = NEW.paste_id
        AND OLD.position = NEW.position
        AND OLD.language = NEW.language
        AND octet_length(OLD.content) = octet_length(NEW.content)
      THEN
        RETURN NULL;
      END IF;

      target := CASE WHEN TG_OP = 'DELETE' THEN OLD.paste_id ELSE NEW.paste_id END;
      previous := CASE WHEN TG_OP = 'UPDATE' THEN OLD.paste_id ELSE target END;

      IF previous <> target THEN
        PERFORM id FROM paste WHERE id IN (target, previous) ORDER BY id FOR NO KEY UPDATE;
      END IF;

      SELECT bytes, first_language INTO cur_bytes, cur_lang
      FROM paste WHERE id = target FOR NO KEY UPDATE;

      IF FOUND THEN
        SELECT coalesce(sum(octet_length(content)), 0)::int INTO new_bytes
        FROM paste_file WHERE paste_id = target;
        SELECT language INTO new_lang
        FROM paste_file WHERE paste_id = target ORDER BY position, id LIMIT 1;

        IF cur_bytes IS DISTINCT FROM new_bytes OR cur_lang IS DISTINCT FROM new_lang THEN
          UPDATE paste SET bytes = new_bytes, first_language = new_lang WHERE id = target;
        END IF;
      END IF;

      IF previous <> target THEN
        SELECT bytes, first_language INTO cur_bytes, cur_lang
        FROM paste WHERE id = previous FOR NO KEY UPDATE;

        IF FOUND THEN
          SELECT coalesce(sum(octet_length(content)), 0)::int INTO new_bytes
          FROM paste_file WHERE paste_id = previous;
          SELECT language INTO new_lang
          FROM paste_file WHERE paste_id = previous ORDER BY position, id LIMIT 1;

          IF cur_bytes IS DISTINCT FROM new_bytes OR cur_lang IS DISTINCT FROM new_lang THEN
            UPDATE paste SET bytes = new_bytes, first_language = new_lang WHERE id = previous;
          END IF;
        END IF;
      END IF;

      RETURN NULL;
    END $fn$;
  END IF;
END $$;
