-- Apply after db/migrations/001_pilot_access.sql and services/factus-collections/db/history.sql.
-- Safe to run repeatedly with the migration owner account.
BEGIN;

CREATE TABLE IF NOT EXISTS rencash.daily_report_settings (
  merchant_id uuid PRIMARY KEY REFERENCES rencash.merchants (id),
  owner_phone text CHECK (owner_phone IS NULL OR owner_phone ~ '^\+573[0-9]{9}$'),
  daily_report boolean NOT NULL DEFAULT false,
  verified boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  code_hash text,
  code_expires bigint NOT NULL DEFAULT 0 CHECK (code_expires >= 0),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  sent_at bigint NOT NULL DEFAULT 0 CHECK (sent_at >= 0),
  CHECK (NOT daily_report OR owner_phone IS NOT NULL),
  CHECK (NOT verified OR owner_phone IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS daily_report_settings_active_idx
  ON rencash.daily_report_settings (merchant_id)
  WHERE daily_report = true AND verified = true AND owner_phone IS NOT NULL;

CREATE TABLE IF NOT EXISTS rencash.daily_report_rate_limits (
  phone text NOT NULL CHECK (phone ~ '^\+573[0-9]{9}$'),
  slot smallint NOT NULL CHECK (slot IN (1, 2, 3)),
  sent_at bigint NOT NULL,
  PRIMARY KEY (phone, slot)
);

CREATE INDEX IF NOT EXISTS daily_report_rate_limits_sent_at_idx
  ON rencash.daily_report_rate_limits (sent_at);

CREATE TABLE IF NOT EXISTS rencash.daily_report_deliveries (
  merchant_id uuid NOT NULL REFERENCES rencash.merchants (id),
  day date NOT NULL,
  owner_phone text NOT NULL CHECK (owner_phone ~ '^\+573[0-9]{9}$'),
  status text NOT NULL DEFAULT 'claimed' CHECK (status IN ('claimed', 'sent', 'review')),
  claimed_at bigint NOT NULL,
  finished_at bigint,
  PRIMARY KEY (merchant_id, day),
  CHECK ((status = 'claimed') = (finished_at IS NULL))
);

CREATE INDEX IF NOT EXISTS daily_report_deliveries_day_status_idx
  ON rencash.daily_report_deliveries (day, status);

REVOKE ALL ON
  rencash.daily_report_settings,
  rencash.daily_report_rate_limits,
  rencash.daily_report_deliveries
FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'rencash_pilot_runtime') THEN
    GRANT SELECT, INSERT ON rencash.daily_report_settings TO rencash_pilot_runtime;
    GRANT UPDATE (owner_phone, daily_report, verified, version, code_hash, code_expires, attempts, sent_at)
      ON rencash.daily_report_settings TO rencash_pilot_runtime;
    GRANT SELECT, INSERT ON rencash.daily_report_rate_limits TO rencash_pilot_runtime;
    GRANT UPDATE (sent_at) ON rencash.daily_report_rate_limits TO rencash_pilot_runtime;
    GRANT SELECT, INSERT ON rencash.daily_report_deliveries TO rencash_pilot_runtime;
    GRANT UPDATE (status, finished_at) ON rencash.daily_report_deliveries TO rencash_pilot_runtime;
  END IF;
END;
$$;

COMMIT;
