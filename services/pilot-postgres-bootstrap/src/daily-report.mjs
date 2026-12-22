import { readFile } from 'node:fs/promises';

export async function migrateDailyReport(database) {
  const migration = new URL('../../../db/migrations/002_daily_report.sql', import.meta.url);
  await database.query(await readFile(migration, 'utf8'));
}
