import pg from 'pg';
import { getMigrations } from 'better-auth/db/migration';
import { bootstrapAuthOptions, hasPilotSchema, installPilotSchema, migrateCollectionHistory, provisionRuntimeRole } from './schema.mjs';

// Run locally against a fresh isolated database as its migration owner.
let pool;
let stage = 'configuration';
try {
  const env = process.env;
  const runtimeUrl = new URL(env.DATABASE_URL);
  const origin = new URL(env.RENCASH_ORIGIN);
  if (decodeURIComponent(runtimeUrl.username) !== 'rencash_pilot_runtime' || !runtimeUrl.password || origin.protocol !== 'https:' || origin.origin !== env.RENCASH_ORIGIN || !env.DATABASE_OWNER_URL || (env.AUTH_SECRET || '').length < 32) throw new Error();
  pool = new pg.Pool({ connectionString: env.DATABASE_OWNER_URL, max: 1, connectionTimeoutMillis: 5000 });
  stage = 'fresh database check';
  if (await hasPilotSchema(pool)) throw new Error();
  stage = 'identity schema';
  const options = bootstrapAuthOptions(pool, env.AUTH_SECRET, env.RENCASH_ORIGIN);
  await (await getMigrations(options)).runMigrations();
  stage = 'application schema';
  await installPilotSchema(pool);
  stage = 'runtime role';
  await provisionRuntimeRole(pool, decodeURIComponent(runtimeUrl.password));
  stage = 'collection history';
  await migrateCollectionHistory(pool);
  console.log('Pilot database initialized');
} catch { console.error(`Pilot bootstrap failed at ${stage}`); process.exitCode = 1; }
finally { if (pool) await pool.end(); }
