-- Apply after the private merchant schema exists, using a migration account.
CREATE TABLE rencash.factus_secret_versions (
  merchant_id uuid NOT NULL REFERENCES rencash.merchants (id),
  secret_ref uuid NOT NULL,
  encrypted bytea NOT NULL CHECK (octet_length(encrypted) BETWEEN 30 AND 8192),
  PRIMARY KEY (merchant_id, secret_ref)
);

CREATE TABLE rencash.factus_settings (
  merchant_id uuid PRIMARY KEY,
  version uuid NOT NULL,
  secret_ref uuid NOT NULL,
  connection text NOT NULL CHECK (connection IN ('not_checked', 'connected', 'failed')),
  FOREIGN KEY (merchant_id, secret_ref) REFERENCES rencash.factus_secret_versions (merchant_id, secret_ref)
);

REVOKE ALL ON rencash.factus_secret_versions, rencash.factus_settings FROM PUBLIC;
