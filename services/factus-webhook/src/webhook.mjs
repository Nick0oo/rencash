import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

const MAX_BODY = 16 * 1024;
const ZERO_DIGEST = Buffer.alloc(32);
const digest = value => createHash('sha256').update(value).digest();
const equalDigest = (left, right) => Buffer.isBuffer(left) && left.length === 32 && timingSafeEqual(left, right);
const response = (status, code) => new Response(JSON.stringify(code ? { error: { code } } : { received: true }), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});

function canonicalAmount(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const input = String(value);
  const match = /^(0|[1-9]\d{0,12})(?:\.(\d{1,2}))?$/.exec(input);
  return match ? `${match[1]}.${(match[2] ?? '').padEnd(2, '0')}` : null;
}

async function readJson(request) {
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*utf-8)?\s*$/i.test(request.headers.get('content-type') ?? '')) throw new Error('invalid');
  const encoding = request.headers.get('content-encoding');
  if (encoding && encoding.toLowerCase() !== 'identity') throw new Error('invalid');
  if (!request.body) throw new Error('invalid');
  const reader = request.body.getReader();
  const chunks = []; let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY) { await reader.cancel(); throw new Error('invalid'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = Buffer.concat(chunks.map(chunk => Buffer.from(chunk)), length);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

// The host must route requests without logging the URL or query string.
export function createFactusWebhook({ origin, store }) {
  const base = new URL(origin);
  if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash) throw new TypeError('Invalid origin');
  if (!store || typeof store.rotate !== 'function' || typeof store.findEndpoint !== 'function' || typeof store.saveReceipt !== 'function') throw new TypeError('Invalid store');
  async function issueWebhook(merchantId) {
    if (typeof merchantId !== 'string' || !merchantId.trim() || merchantId.length > 256) throw new TypeError('Invalid merchant');
    const key = randomBytes(32).toString('base64url');
    const { endpointId } = await store.rotate({ merchantId, endpointId: randomUUID(), keyDigest: digest(key) });
    return { url: `${base.origin}/integrations/factus/${endpointId}/webhook`, key };
  }
  async function handle(request) {
    const url = new URL(request.url);
    const route = /^\/integrations\/factus\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/webhook$/i.exec(url.pathname);
    if (!route) return response(404, 'not_found');
    if (request.method !== 'POST') return response(405, 'method_not_allowed');
    const keys = url.searchParams.getAll('key');
    if (keys.length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(keys[0])) return response(401, 'unauthenticated');
    const keyDigest = digest(keys[0]);
    let endpoint;
    try { endpoint = await store.findEndpoint(route[1]); } catch { return response(503, 'unavailable'); }
    const stored = Buffer.isBuffer(endpoint?.keyDigest) && endpoint.keyDigest.length === 32 ? endpoint.keyDigest : ZERO_DIGEST;
    const authenticated = timingSafeEqual(stored, keyDigest) && !!endpoint;
    if (!authenticated) return response(401, 'unauthenticated');
    let data;
    try { data = (await readJson(request))?.data; } catch { return response(400, 'invalid_input'); }
    const referenceCode = data?.reference_code;
    const amount = canonicalAmount(data?.amount);
    if (data?.status !== 'paid' || typeof referenceCode !== 'string' || !referenceCode || referenceCode.length > 100 || referenceCode.trim() !== referenceCode || /[\x00-\x1f\x7f]/.test(referenceCode) || amount === null) return response(400, 'invalid_input');
    try {
      const saved = await store.saveReceipt({ endpointId: route[1], keyDigest, referenceCode, amount });
      return saved ? response(200) : response(401, 'unauthenticated');
    } catch { return response(503, 'unavailable'); }
  }
  return { handle, issueWebhook };
}

// The pool is a node-postgres compatible pool. saveReceipt serializes with rotate.
export function createPostgresWebhookStore({ pool }) {
  return {
    async rotate({ merchantId, endpointId, keyDigest }) {
      const result = await pool.query(`INSERT INTO rencash.factus_webhook_endpoints (merchant_id, endpoint_id, key_digest, generation, webhook_status)
        VALUES ($1, $2, $3, $4, 'unknown') ON CONFLICT (merchant_id) DO UPDATE
        SET key_digest = EXCLUDED.key_digest, generation = EXCLUDED.generation, webhook_status = 'unknown' RETURNING endpoint_id`, [merchantId, endpointId, keyDigest, randomUUID()]);
      return { endpointId: result.rows[0].endpoint_id };
    },
    async findEndpoint(endpointId) {
      const result = await pool.query('SELECT key_digest FROM rencash.factus_webhook_endpoints WHERE endpoint_id = $1', [endpointId]);
      return result.rows[0] ? { keyDigest: result.rows[0].key_digest } : null;
    },
    async saveReceipt({ endpointId, keyDigest, referenceCode, amount }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await client.query('SELECT merchant_id, key_digest, generation FROM rencash.factus_webhook_endpoints WHERE endpoint_id = $1 FOR UPDATE', [endpointId]);
        if (!result.rows[0] || !equalDigest(result.rows[0].key_digest, keyDigest)) {
          await client.query('ROLLBACK'); return false;
        }
        await client.query(`INSERT INTO rencash.factus_webhook_receipts (id, merchant_id, generation, reference_code, amount)
          VALUES ($1, $2, $3, $4, $5) ON CONFLICT (merchant_id, generation, reference_code, amount) DO NOTHING`, [randomUUID(), result.rows[0].merchant_id, result.rows[0].generation, referenceCode, amount]);
        await client.query('COMMIT');
        return true;
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch { /* preserve original failure */ }
        throw error;
      } finally { client.release(); }
    },
    async getReceipt(id) {
      const { rows } = await pool.query(`SELECT id, merchant_id, generation, reference_code, amount::text AS amount FROM rencash.factus_webhook_receipts WHERE id = $1 AND processed_at IS NULL`, [id]);
      const row = rows[0];
      return row ? { id: row.id, merchantId: row.merchant_id, generation: row.generation, referenceCode: row.reference_code, amount: row.amount } : null;
    },
    async listPending(limit) {
      const { rows } = await pool.query(`SELECT r.id FROM rencash.factus_webhook_receipts r JOIN rencash.factus_webhook_endpoints e ON e.merchant_id = r.merchant_id AND e.generation = r.generation WHERE r.processed_at IS NULL ORDER BY r.received_at, r.id LIMIT $1`, [limit]);
      return rows.map(row => row.id);
    },
    async completeReceipt(receipt) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const endpoint = await client.query('SELECT generation FROM rencash.factus_webhook_endpoints WHERE merchant_id = $1 FOR UPDATE', [receipt.merchantId]);
        if (endpoint.rows[0]?.generation !== receipt.generation) { await client.query('ROLLBACK'); return false; }
        const updated = await client.query(`UPDATE rencash.factus_webhook_receipts SET processed_at = now() WHERE id = $1 AND merchant_id = $2 AND generation = $3 AND reference_code = $4 AND amount = $5 AND processed_at IS NULL RETURNING id`, [receipt.id, receipt.merchantId, receipt.generation, receipt.referenceCode, receipt.amount]);
        if (!updated.rows.length) { await client.query('ROLLBACK'); return false; }
        await client.query(`UPDATE rencash.factus_webhook_endpoints SET webhook_status = 'verified' WHERE merchant_id = $1 AND generation = $2`, [receipt.merchantId, receipt.generation]);
        await client.query('COMMIT'); return true;
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch { /* preserve original failure */ }
        throw error;
      } finally { client.release(); }
    },
    async webhookStatus(merchantId) {
      const { rows } = await pool.query('SELECT webhook_status FROM rencash.factus_webhook_endpoints WHERE merchant_id = $1', [merchantId]);
      return rows[0]?.webhook_status === 'verified' ? 'verified' : 'unknown';
    }
  };
}

// Journal reconciliation must report fresh provider evidence, not merely stored paid state.
export function createReceiptProcessor({ store, journal }) {
  if (!store?.getReceipt || !store?.listPending || !store?.completeReceipt || !store?.webhookStatus || !journal?.find || !journal?.reconcile) throw new TypeError('Missing processor ports');
  async function processReceipt(id) {
    const receipt = await store.getReceipt(id);
    if (!receipt) return false;
    const record = await journal.find({ merchantId: receipt.merchantId, referenceCode: receipt.referenceCode });
    if (!record || record.merchantId !== receipt.merchantId || record.referenceCode !== receipt.referenceCode || canonicalAmount(record.amount) !== receipt.amount || !record.id) return false;
    let evidence;
    try { evidence = await journal.reconcile({ merchantId: receipt.merchantId, id: record.id }); } catch { return false; }
    if (!evidence || evidence.status !== 'paid' || evidence.referenceCode !== receipt.referenceCode || canonicalAmount(evidence.amount) !== receipt.amount) return false;
    return store.completeReceipt(receipt);
  }
  async function processPendingReceipts(limit) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Invalid limit');
    const ids = await store.listPending(limit); let verified = 0;
    for (const id of ids) if (await processReceipt(id)) verified++;
    return { attempted: ids.length, verified };
  }
  async function webhookStatus(merchantId) { return await store.webhookStatus(merchantId) === 'verified' ? 'verified' : 'unknown'; }
  return { processReceipt, processPendingReceipts, webhookStatus };
}
