import pg from 'pg';
import { createDailyReportService } from '../../daily-report/src/service.mjs';
import { createPostgresReportStore } from '../../daily-report/src/stores.mjs';
import { createPilotRuntime } from './runtime.mjs';
import { createPostgresFactusAdapters } from '../../factus-vault/src/adapters.mjs';
import { createFactusSandboxGateway } from '../../factus-sandbox/src/gateway.mjs';
import { createFactusPorts } from '../../pilot-merchant-http/src/factus-ports.mjs';
import { createMerchantHttp } from '../../pilot-merchant-http/src/http.mjs';
import { createCollections } from '../../factus-collections/src/collections.mjs';
import { createPostgresWebhookStore, createFactusWebhook, createReceiptProcessor } from '../../factus-webhook/src/webhook.mjs';
import { createSandboxHandlers } from '../../pilot-sandbox-runtime/src/compose.mjs';
import { createFetchHandler } from '../../pilot-cloudflare/src/fetch.mjs';
import { checkReady } from '../../pilot-postgres-bootstrap/src/readiness.mjs';
import { PILOT_MINIMUM_AMOUNT_COP } from '../../../shared/factus-sandbox.ts';

export async function createApplication(env = process.env) {
  const origin = env.RENCASH_ORIGIN;
  if (!env.DATABASE_URL || !/^[a-f\d]{64}$/i.test(env.VAULT_KEY_HEX || '')) throw new Error('Invalid server configuration');
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 8, connectionTimeoutMillis: 5000, query_timeout: 15000, statement_timeout: 15000 });
  try {
    await checkReady({ pool });
    const reports = createDailyReportService({ store: createPostgresReportStore(pool), env });
    const handlers = createSandboxHandlers({ pool, origin, secret: env.AUTH_SECRET, encryptionKey: Buffer.from(env.VAULT_KEY_HEX, 'hex'), expiration: 1200,
      factories: { createPilotRuntime, createPostgresFactusAdapters, createFactusSandboxGateway, createFactusPorts, createCollections: options => createCollections({ ...options, minimumAmount: PILOT_MINIMUM_AMOUNT_COP }), createPostgresWebhookStore, createFactusWebhook, createReceiptProcessor, createMerchantHttp, reports } });
    return {
      fetch: createFetchHandler({ origin, ...handlers }),
      processPendingReceipts: () => handlers.processPendingReceipts(20),
      sendReports: () => env.KAPSO_API_KEY ? reports.sendDue() : Promise.resolve(),
      close: () => pool.end(),
    };
  } catch (error) { await pool.end(); throw error; }
}
