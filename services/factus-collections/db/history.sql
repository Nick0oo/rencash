BEGIN;

CREATE OR REPLACE FUNCTION rencash.parse_collection_expiry(value text)
RETURNS timestamptz LANGUAGE plpgsql STABLE STRICT SET search_path = pg_catalog AS $$
DECLARE
  parts text[];
BEGIN
  IF value ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$' THEN
    RETURN value::timestamptz;
  END IF;
  parts := regexp_match(value, '^(\d{2})-(\d{2})-(\d{4}) (0[1-9]|1[0-2]):(\d{2}):(\d{2}) (AM|PM)$');
  IF parts IS NULL THEN RETURN NULL; END IF;
  RETURN make_timestamptz(parts[3]::int, parts[2]::int, parts[1]::int,
    parts[4]::int % 12 + CASE WHEN parts[7] = 'PM' THEN 12 ELSE 0 END,
    parts[5]::int, parts[6]::int, 'America/Bogota');
EXCEPTION WHEN data_exception THEN
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION rencash.parse_collection_expiry(text) FROM PUBLIC;

-- The original journal did not record creation time. Sort old rows last with
-- a sentinel, and expose them as undated rather than inventing a sale date.
ALTER TABLE rencash.collection_attempts
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT '1970-01-01T00:00:00Z',
  ADD COLUMN IF NOT EXISTS note text CHECK (char_length(note) <= 140);
ALTER TABLE rencash.collection_attempts ALTER COLUMN created_at SET DEFAULT statement_timestamp();

DO $$
BEGIN
  IF EXISTS (SELECT FROM information_schema.columns
      WHERE table_schema = 'rencash' AND table_name = 'collection_attempts'
        AND column_name = 'expires_at' AND data_type = 'text') THEN
    ALTER TABLE rencash.collection_attempts ALTER COLUMN expires_at TYPE timestamptz
      USING rencash.parse_collection_expiry(expires_at);
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'rencash_pilot_runtime') THEN
    GRANT EXECUTE ON FUNCTION rencash.parse_collection_expiry(text) TO rencash_pilot_runtime;
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS collection_attempts_history_idx
  ON rencash.collection_attempts (merchant_id, created_at DESC, id DESC);

COMMIT;
