import pg from 'pg';
import { migrateCollectionHistory } from './schema.mjs';

let pool;
try {
  if (!process.env.DATABASE_OWNER_URL) throw new Error('Missing database owner URL');
  pool = new pg.Pool({ connectionString: process.env.DATABASE_OWNER_URL, max: 1, connectionTimeoutMillis: 5000 });
  await migrateCollectionHistory(pool);
} catch {
  console.error('Pilot collection history migration failed');
  process.exitCode = 1;
} finally {
  if (pool) await pool.end();
}
