import { readFile } from 'node:fs/promises';
import { migrateDailyReport } from '../../pilot-postgres-bootstrap/src/daily-report.mjs';

const applicationMigrations = [
  '../../../db/migrations/001_pilot_access.sql',
  '../../factus-vault/db/settings.sql',
  '../../factus-collections/db/collections.sql',
  '../../factus-webhook/schema.sql',
];

export function bootstrapAuthOptions(database, secret, origin) {
  return { database, secret, baseURL: origin, emailAndPassword: { enabled: true }, logger: { disabled: true } };
}

export async function hasPilotSchema(database) {
  const result = await database.query("SELECT to_regnamespace('rencash') IS NOT NULL OR to_regclass('public.\"user\"') IS NOT NULL AS occupied");
  return result.rows[0].occupied;
}

export async function installPilotSchema(database) {
  for (const path of applicationMigrations) {
    await database.query(await readFile(new URL(path, import.meta.url), 'utf8'));
  }
}

export async function migrateCollectionHistory(database) {
  const migration = new URL('../../factus-collections/db/history.sql', import.meta.url);
  await database.query(await readFile(migration, 'utf8'));
  await migrateDailyReport(database);
}

export async function provisionRuntimeRole(database, password) {
  const roleSql = await database.query("SELECT format('CREATE ROLE rencash_pilot_runtime LOGIN PASSWORD %L', $1::text) AS statement", [password]);
  await database.query(roleSql.rows[0].statement);
  const databaseSql = await database.query("SELECT format('REVOKE CONNECT, TEMPORARY ON DATABASE %I FROM PUBLIC; GRANT CONNECT ON DATABASE %I TO rencash_pilot_runtime', current_database(), current_database()) AS statement");
  await database.query(databaseSql.rows[0].statement);
  await database.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public, rencash TO rencash_pilot_runtime;
    GRANT SELECT, INSERT ON public."user", public.account TO rencash_pilot_runtime;
    GRANT SELECT, INSERT, DELETE ON public.session TO rencash_pilot_runtime;
    GRANT SELECT ON rencash.merchants, rencash.merchant_memberships TO rencash_pilot_runtime;
    GRANT INSERT ON rencash.merchants, rencash.merchant_memberships TO rencash_pilot_runtime;
    GRANT EXECUTE ON FUNCTION rencash.load_access(text) TO rencash_pilot_runtime;
    GRANT SELECT, INSERT ON rencash.factus_secret_versions, rencash.factus_settings TO rencash_pilot_runtime;
    GRANT UPDATE (version, secret_ref, connection) ON rencash.factus_settings TO rencash_pilot_runtime;
    GRANT SELECT, INSERT ON rencash.collection_attempts TO rencash_pilot_runtime;
    GRANT UPDATE (status, qr, expires_at) ON rencash.collection_attempts TO rencash_pilot_runtime;
    GRANT SELECT, INSERT ON rencash.factus_webhook_endpoints, rencash.factus_webhook_receipts TO rencash_pilot_runtime;
    GRANT UPDATE (key_digest, generation, webhook_status) ON rencash.factus_webhook_endpoints TO rencash_pilot_runtime;
    GRANT UPDATE (processed_at) ON rencash.factus_webhook_receipts TO rencash_pilot_runtime;`);
}
