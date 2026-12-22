-- Apply after db/migrations/001_pilot_access.sql in a coordinated migration, not at startup.
CREATE TABLE rencash.factus_webhook_endpoints (
  merchant_id uuid PRIMARY KEY REFERENCES rencash.merchants (id),
  endpoint_id uuid NOT NULL UNIQUE,
  key_digest bytea NOT NULL CHECK (octet_length(key_digest) = 32),
  generation uuid NOT NULL,
  webhook_status text NOT NULL DEFAULT 'unknown' CHECK (webhook_status IN ('unknown', 'verified'))
);

CREATE TABLE rencash.factus_webhook_receipts (
  id uuid PRIMARY KEY,
  merchant_id uuid NOT NULL REFERENCES rencash.factus_webhook_endpoints (merchant_id),
  generation uuid NOT NULL,
  reference_code text NOT NULL CHECK (length(reference_code) BETWEEN 1 AND 100),
  amount numeric(15,2) NOT NULL CHECK (amount >= 0),
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE (merchant_id, generation, reference_code, amount)
);
REVOKE ALL ON rencash.factus_webhook_endpoints, rencash.factus_webhook_receipts FROM PUBLIC;
