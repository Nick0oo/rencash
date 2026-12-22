-- Run against a disposable test database, never an existing pilot database.
\set ON_ERROR_STOP on
BEGIN;

INSERT INTO rencash.merchants (id, name, active) VALUES
  ('00000000-0000-4000-8000-000000000001', 'North Example', true),
  ('00000000-0000-4000-8000-000000000002', 'South Example', true),
  ('00000000-0000-4000-8000-000000000003', 'Suspended Example', false);

INSERT INTO rencash.merchant_memberships (user_id, merchant_id, role, active) VALUES
  ('north-admin', '00000000-0000-4000-8000-000000000001', 'admin', true),
  ('north-admin', '00000000-0000-4000-8000-000000000003', 'admin', true),
  ('south-seller', '00000000-0000-4000-8000-000000000002', 'seller', true);

DO $$
BEGIN
  IF rencash.load_access('north-admin') IS DISTINCT FROM '{"memberships":[{"merchantId":"00000000-0000-4000-8000-000000000001","role":"admin","active":true},{"merchantId":"00000000-0000-4000-8000-000000000003","role":"admin","active":false}]}'::jsonb THEN
    RAISE EXCEPTION 'merchant access did not isolate memberships or suppress suspended merchant grants';
  END IF;
  IF rencash.load_access('unknown') IS NOT NULL THEN
    RAISE EXCEPTION 'unknown identities must not receive admission data';
  END IF;
  UPDATE rencash.merchant_memberships SET active = false WHERE user_id = 'south-seller';
  IF rencash.load_access('south-seller') IS DISTINCT FROM '{"memberships":[{"merchantId":"00000000-0000-4000-8000-000000000002","role":"seller","active":false}]}'::jsonb THEN
    RAISE EXCEPTION 'a fresh lookup must reflect revocation';
  END IF;
  BEGIN
    INSERT INTO rencash.merchant_memberships (user_id, merchant_id, role) VALUES ('north-admin', '00000000-0000-4000-8000-000000000001', 'seller');
    RAISE EXCEPTION 'duplicate membership was admitted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl WHERE n.nspname = 'rencash' AND p.proname = 'load_access' AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'access lookup must not be executable by PUBLIC';
  END IF;
END
$$;

ROLLBACK;
\echo pilot access rules passed
