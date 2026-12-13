CREATE SCHEMA rencash;
REVOKE ALL ON SCHEMA rencash FROM PUBLIC;

CREATE TABLE rencash.merchants (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  active boolean NOT NULL DEFAULT false
);

CREATE TABLE rencash.merchant_memberships (
  user_id text NOT NULL CHECK (length(btrim(user_id)) BETWEEN 1 AND 255),
  merchant_id uuid NOT NULL REFERENCES rencash.merchants (id),
  role text NOT NULL CHECK (role IN ('seller', 'admin')),
  active boolean NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, merchant_id)
);

-- Call from a trusted server after identity verification, never from a client.
CREATE FUNCTION rencash.load_access(verified_user_id text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
  WITH access AS (
    SELECT coalesce(
      jsonb_agg(jsonb_build_object(
        'merchantId', m.merchant_id,
        'role', m.role,
        'active', m.active AND merchant.active
      ) ORDER BY m.merchant_id),
      '[]'::jsonb
    ) AS memberships
    FROM rencash.merchant_memberships AS m
    JOIN rencash.merchants AS merchant ON merchant.id = m.merchant_id
    WHERE m.user_id = verified_user_id
  )
  SELECT CASE
    WHEN access.memberships <> '[]'::jsonb THEN jsonb_build_object('memberships', access.memberships)
    ELSE NULL
  END
  FROM access;
$$;

REVOKE ALL ON FUNCTION rencash.load_access(text) FROM PUBLIC;
