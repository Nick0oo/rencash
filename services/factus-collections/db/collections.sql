-- Apply after rencash merchant and Factus secret-version migrations.
CREATE TABLE rencash.collection_attempts (
  merchant_id uuid NOT NULL,
  id uuid NOT NULL,
  request_id uuid NOT NULL,
  amount text NOT NULL CHECK (amount ~ '^(0|[1-9][0-9]*)\.[0-9]{2}$'),
  reference_code uuid NOT NULL UNIQUE,
  secret_ref uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending_verification' CHECK (status IN ('pending_verification', 'ready', 'paid')),
  qr text,
  expires_at text,
  PRIMARY KEY (merchant_id, id),
  UNIQUE (merchant_id, request_id),
  FOREIGN KEY (merchant_id, secret_ref) REFERENCES rencash.factus_secret_versions (merchant_id, secret_ref)
);
REVOKE ALL ON rencash.collection_attempts FROM PUBLIC;
