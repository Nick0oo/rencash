// This matrix is specific to the separately tested isolated pilot fixture.
const relations = [
  ['public', 'user', true, true, false, []],
  ['public', 'account', true, true, false, []],
  ['public', 'session', true, true, true, []],
  ['public', 'verification', false, false, false, []],
  ['rencash', 'merchants', true, true, false, []],
  ['rencash', 'merchant_memberships', true, true, false, []],
  ['rencash', 'factus_secret_versions', true, true, false, []],
  ['rencash', 'factus_settings', true, true, false, ['version', 'secret_ref', 'connection']],
  ['rencash', 'collection_attempts', true, true, false, ['status', 'qr', 'expires_at']],
  ['rencash', 'factus_webhook_endpoints', true, true, false, ['key_digest', 'generation', 'webhook_status']],
  ['rencash', 'factus_webhook_receipts', true, true, false, ['processed_at']],
  ['rencash', 'daily_report_settings', true, true, false, ['owner_phone', 'daily_report', 'verified', 'version', 'code_hash', 'code_expires', 'attempts', 'sent_at']],
  ['rencash', 'daily_report_rate_limits', true, true, false, ['sent_at']],
  ['rencash', 'daily_report_deliveries', true, true, false, ['status', 'finished_at']],
];

export async function checkReady({ pool } = {}) {
  let client;
  let started = false;
  let ready = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN READ ONLY');
    started = true;
    const role = await client.query(`SELECT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles r
      WHERE r.rolname = 'rencash_pilot_runtime' AND r.rolname = current_user
        AND session_user = current_user AND r.rolcanlogin
        AND NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole
        AND NOT r.rolreplication AND NOT r.rolbypassrls
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_database d WHERE d.datname = current_database() AND d.datdba = r.oid)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspowner = r.oid OR has_schema_privilege(n.oid, 'CREATE'))
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.relowner = r.oid)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p WHERE p.proowner = r.oid)
        AND has_database_privilege(current_database(), 'CONNECT')
        AND NOT has_database_privilege(current_database(), 'CREATE')
        AND NOT has_database_privilege(current_database(), 'TEMP')
        AND has_schema_privilege('public', 'USAGE')
        AND has_schema_privilege('rencash', 'USAGE')
        AND has_function_privilege('rencash.load_access(text)', 'EXECUTE')
        AND NOT has_function_privilege('rencash.load_access(text)', 'EXECUTE WITH GRANT OPTION')
        AND has_function_privilege('rencash.parse_collection_expiry(text)', 'EXECUTE')
        AND NOT has_function_privilege('rencash.parse_collection_expiry(text)', 'EXECUTE WITH GRANT OPTION')
    ) AS ok`);
    if (role.rows[0]?.ok !== true) throw new Error();
    const matrix = await client.query(`WITH expected AS (
      SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(s text, t text, sel boolean, ins boolean, del boolean, upd text[])
    ), objects AS (
      SELECT e.*, c.oid, c.relkind, c.relpersistence
      FROM expected e LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = e.s
      LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = e.t
    )
    SELECT COALESCE(bool_and(CASE WHEN oid IS NULL THEN false ELSE
      relkind = 'r' AND relpersistence = 'p'
      AND has_table_privilege(oid, 'SELECT') = sel
      AND has_table_privilege(oid, 'INSERT') = ins
      AND has_table_privilege(oid, 'DELETE') = del
      AND NOT has_table_privilege(oid, 'UPDATE')
      AND NOT has_table_privilege(oid, 'TRUNCATE')
      AND NOT has_table_privilege(oid, 'REFERENCES')
      AND NOT has_table_privilege(oid, 'TRIGGER')
      AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
        WHERE has_table_privilege(oid, p || ' WITH GRANT OPTION'))
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = o.oid AND a.attnum > 0 AND NOT a.attisdropped AND (
        has_column_privilege(o.oid, a.attnum, 'SELECT') <> sel OR
        has_column_privilege(o.oid, a.attnum, 'INSERT') <> ins OR
        has_column_privilege(o.oid, a.attnum, 'UPDATE') <> (a.attname = ANY(upd)) OR
        has_column_privilege(o.oid, a.attnum, 'REFERENCES') OR
        EXISTS (SELECT 1 FROM unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p
          WHERE has_column_privilege(o.oid, a.attnum, p || ' WITH GRANT OPTION'))))
      AND NOT EXISTS (SELECT 1 FROM unnest(upd) u WHERE NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = o.oid AND a.attname = u AND a.attnum > 0 AND NOT a.attisdropped))
      END), false) AS ok FROM objects o`, [JSON.stringify(relations.map(([s, t, sel, ins, del, upd]) => ({ s, t, sel, ins, del, upd })))]);
    if (matrix.rows[0]?.ok !== true) throw new Error();
    await client.query('SELECT created_at, note FROM rencash.collection_attempts LIMIT 0');
    ready = true;
  } catch {
    ready = false;
  } finally {
    if (started) { try { await client.query('ROLLBACK'); } catch { ready = false; } }
    if (client) { try { client.release(true); } catch { ready = false; } }
  }
  if (!ready) throw new Error('Database readiness unavailable');
  return true;
}
