import { createFetchHandler } from './fetch.mjs';
import { createSandboxHandlers } from '../../pilot-sandbox-runtime/src/compose.mjs';
import { createReceiptProcessor } from '../../factus-webhook/src/webhook.mjs';

// All executable dependencies are supplied once by trusted server-side composition.
export function createWorker({ origin, createPool, checkReady, factories, createJournal, expiration = 30, batchSize = 20 } = {}) {
  let url;
  try { url = new URL(origin); } catch { throw new TypeError('Invalid configuration'); }
  if (typeof origin !== 'string' || url.protocol !== 'https:' || url.origin !== origin || url.pathname !== '/' || url.username || url.password || url.search || url.hash || typeof createPool !== 'function' || typeof checkReady !== 'function' || typeof createJournal !== 'function' || !factories || typeof factories !== 'object' || !Number.isInteger(expiration) || expiration < 1 || expiration > 525600 || !Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new TypeError('Invalid configuration');
  const trustedFactories = Object.freeze({ ...factories });

  async function run(env, action) {
    let pool;
    try {
      const connectionString = env?.HYPERDRIVE?.connectionString;
      const secret = env?.AUTH_SECRET;
      const key = env?.VAULT_KEY_HEX;
      if (typeof connectionString !== 'string' || !connectionString.trim() || typeof secret !== 'string' || secret.length < 32 || typeof key !== 'string' || !/^[0-9a-fA-F]{64}$/.test(key)) throw new Error('Invalid configuration');
      const encryptionKey = Uint8Array.from(key.match(/../g), part => parseInt(part, 16));
      pool = await createPool({ connectionString });
      if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function' || typeof pool.end !== 'function') throw new Error('Invalid pool');
      if (await checkReady({ pool }) !== true) throw new Error('Not ready');
      const store = trustedFactories.createPostgresWebhookStore({ pool });
      const journal = createJournal({ pool, encryptionKey });
      const processor = createReceiptProcessor({ store, journal });
      return await action({ pool, secret, encryptionKey, processor });
    } finally {
      if (pool && typeof pool.end === 'function') await pool.end();
    }
  }

  return Object.freeze({
    async fetch(request, env) {
      try {
        const downstream = name => async checkedRequest => run(env, async ({ pool, secret, encryptionKey, processor }) => {
          const handlers = createSandboxHandlers({ pool, secret, encryptionKey, origin, expiration, factories: trustedFactories, webhookStatus: processor.webhookStatus });
          const response = await handlers[name](checkedRequest);
          if (!(response instanceof Response)) throw new TypeError('Invalid response');
          // Do not return a body stream that could still depend on a closed pool.
          const bytes = response.body ? await response.arrayBuffer() : null;
          return new Response(bytes, { status: response.status, statusText: response.statusText, headers: response.headers });
        });
        return await createFetchHandler({ origin, merchant: downstream('merchant'), factus: downstream('factus') })(request);
      } catch {
        return new Response('{"error":{"code":"unavailable"}}', { status: 503, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
      }
    },
    async scheduled(_event, env) {
      try { await run(env, async ({ processor }) => { await processor.processPendingReceipts(batchSize); }); }
      catch { throw new Error('Scheduled processing unavailable'); }
    },
  });
}
