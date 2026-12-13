import pg from 'pg';
import { getMigrations } from 'better-auth/db/migration';
import { checkReady } from '../../pilot-postgres-bootstrap/src/readiness.mjs';
import { renderConfig } from './render-config.mjs';
import { bootstrapAuthOptions, hasPilotSchema, installPilotSchema, migrateCollectionHistory, provisionRuntimeRole } from './schema.mjs';

let pool;
let migration;
let runtime;
let stage = 'configuration';
try {
  const { ownerUrl, runtimePassword, appEnv } = renderConfig(process.env);
  stage = 'database connection';
  pool = new pg.Pool({ connectionString: ownerUrl, max: 2, connectionTimeoutMillis: 10000, statement_timeout: 60000 });
  migration = await pool.connect();
  await migration.query('SELECT pg_advisory_lock(70842024)');
  stage = 'database initialization';
  if (!await hasPilotSchema(migration)) {
    const auth = await getMigrations(bootstrapAuthOptions(pool, appEnv.AUTH_SECRET, appEnv.RENCASH_ORIGIN));
    await migration.query('BEGIN');
    try {
      await migration.query(await auth.compileMigrations());
      await installPilotSchema(migration);
      await provisionRuntimeRole(migration, runtimePassword);
      await migration.query('COMMIT');
    } catch (error) {
      await migration.query('ROLLBACK');
      throw error;
    }
  }

  stage = 'collection history migration';
  await migrateCollectionHistory(migration);
  stage = 'runtime permissions and schema';
  runtime = new pg.Pool({ connectionString: appEnv.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000, statement_timeout: 15000 });
  await checkReady({ pool: runtime });
  console.log('Rencash database ready');
} catch {
  console.error(`Render pre-deploy failed at ${stage}`);
  process.exitCode = 1;
} finally {
  // Closing the connection releases the session lock, including after a failed migration.
  migration?.release(true);
  await Promise.all([runtime?.end(), pool?.end()]);
}
