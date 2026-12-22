# PostgreSQL readiness

For setup and upgrades follow the [launcher guide](../pilot-api/LAUNCH.md). Use PostgreSQL 17 with UTF-8. The [bootstrap](../pilot-api/src/bootstrap.mjs) creates the application schema and a restricted login. Apply the [history migration](../factus-collections/db/history.sql) with the owner account before running the API on an existing installation.

The runtime connects as `rencash_pilot_runtime`. The API calls `checkReady({pool})` before serving requests. The check uses one read-only transaction and discards its connection after rollback. It checks role attributes, ownership, schema permissions, effective table and column permissions, execution of the access and expiry functions, and the presence of the history columns. It does not create users, sessions or tables.

## Diagnosing a failed check

Keep the owner login separate from the runtime. Review the exact grants in [bootstrap.mjs](../pilot-api/src/bootstrap.mjs) and [readiness.mjs](src/readiness.mjs). Granting broader permissions can also fail the check. The following queries help inspect the effective grants.

```sql
SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
FROM pg_catalog.pg_roles WHERE rolname = 'rencash_pilot_runtime';
SELECT count(*) AS role_memberships FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles r ON r.oid = m.member WHERE r.rolname = 'rencash_pilot_runtime';
SELECT table_name, count(*) AS columns FROM information_schema.columns
WHERE table_schema = 'public' AND table_name IN ('user','account','session','verification') GROUP BY table_name ORDER BY table_name;
SELECT has_database_privilege('rencash_pilot_runtime', current_database(), 'CONNECT') AS can_connect,
       has_database_privilege('rencash_pilot_runtime', current_database(), 'TEMP') AS can_temp,
       has_schema_privilege('rencash_pilot_runtime', 'public', 'CREATE') AS public_create,
       has_schema_privilege('rencash_pilot_runtime', 'rencash', 'CREATE') AS rencash_create,
       has_table_privilege('rencash_pilot_runtime', 'public."user"', 'TRUNCATE') AS user_truncate,
       has_function_privilege('rencash_pilot_runtime', 'rencash.load_access(text)', 'EXECUTE') AS load_access_execute;
SELECT has_column_privilege('rencash_pilot_runtime', 'rencash.factus_webhook_endpoints', 'generation', 'UPDATE') AS generation_update,
       has_column_privilege('rencash_pilot_runtime', 'rencash.factus_webhook_receipts', 'processed_at', 'UPDATE') AS receipt_update;
```
