import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createWorker } from '../src/worker.mjs';
import { createFactusWebhook } from '../../factus-webhook/src/webhook.mjs';

const origin = 'https://pilot.example';
const key = 'A'.repeat(43);
const id = '12345678-1234-4234-8234-123456789abc';
const env = () => ({ HYPERDRIVE: { connectionString: 'synthetic-db-secret' }, AUTH_SECRET: 's'.repeat(32), VAULT_KEY_HEX: 'ab'.repeat(32) });
const methods = names => Object.fromEntries(names.map(name => [name, () => {}]));
function fixture(overrides = {}) {
  const events = []; let receipts = 0; let ready = true;
  const store = {
    rotate() {}, async findEndpoint() { return { keyDigest: createHash('sha256').update(key).digest() }; },
    async saveReceipt() { events.push('save'); receipts++; return true; },
    async getReceipt() { return null; }, async listPending(limit) { events.push(`pending:${limit}`); return []; },
    async completeReceipt() { events.push('complete'); }, async webhookStatus() { return 'unknown'; },
  };
  const factories = {
    createPilotRuntime: () => ({ merchant: methods(['register', 'signIn', 'verifySession', 'revokeSession', 'memberships']) }),
    createPostgresFactusAdapters: () => ({ vault: methods(['get', 'put']), repository: methods(['read', 'replace']) }),
    createFactusSandboxGateway: () => methods(['authenticate', 'createCollection', 'getCollection']),
    createFactusPorts: () => methods(['factusStatus', 'saveCredentials', 'checkFactus']),
    createCollections: () => methods(['createCollection', 'getCollection', 'listCollections', 'summarizeCollections']),
    createPostgresWebhookStore: () => store,
    createFactusWebhook,
    createMerchantHttp: () => async () => { events.push('dispatch'); return new Response('merchant'); },
  };
  const options = { origin, factories, createJournal: () => ({ find() {}, reconcile() {} }),
    createPool: async () => { events.push('pool'); return { query() {}, connect() {}, async end() { events.push('end'); } }; },
    checkReady: async () => { events.push('ready'); return ready; }, ...overrides };
  return { worker: createWorker(options), events, get receipts() { return receipts; }, setReady(value) { ready = value; } };
}
const request = path => new Request(origin + path);

test('fetch builds a separate pool per request and cleans up after dispatch', async () => {
  const f = fixture();
  for (let i = 0; i < 2; i++) { const response = await f.worker.fetch(request('/v1/merchant'), env()); assert.equal(response.status, 200); assert.equal(await response.text(), 'merchant'); assert.equal(response.headers.get('cache-control'), 'no-store'); }
  assert.deepEqual(f.events, ['pool', 'ready', 'dispatch', 'end', 'pool', 'ready', 'dispatch', 'end']);
});

test('transport rejects bad requests before bindings or database are accessed', async () => {
  const f = fixture(); let bindingReads = 0;
  const bindings = { get HYPERDRIVE() { bindingReads++; return env().HYPERDRIVE; }, get AUTH_SECRET() { bindingReads++; return env().AUTH_SECRET; }, get VAULT_KEY_HEX() { bindingReads++; return env().VAULT_KEY_HEX; } };
  const cases = [
    [new Request('https://other.example/v1/merchant'), 400, 'invalid_input'],
    [request('/api/auth/session'), 404, 'not_found'],
    [new Request(`${origin}/v1/merchant`, { method: 'POST', body: 'x'.repeat(16385) }), 413, 'invalid_input'],
    [new Request(`${origin}/v1/merchant`, { method: 'POST', body: 'x', headers: { 'content-length': '2' } }), 400, 'invalid_input'],
  ];
  for (const [req, status, code] of cases) {
    const response = await f.worker.fetch(req, bindings);
    assert.equal(response.status, status); assert.equal(await response.text(), JSON.stringify({ error: { code } }));
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.equal(bindingReads, 0); assert.deepEqual(f.events, []);
});

test('invalid configuration and nonliteral readiness refuse before dispatch without leaking', async () => {
  assert.throws(() => fixture({ origin: 'https://pilot.example/path' }), TypeError);
  for (const mutate of [e => delete e.HYPERDRIVE, e => e.AUTH_SECRET = 'short', e => e.VAULT_KEY_HEX = 'bad']) {
    const f = fixture(); const e = env(); mutate(e);
    const r = await f.worker.fetch(request('/v1/merchant'), e);
    assert.equal(r.status, 503); assert.equal(await r.text(), '{"error":{"code":"unavailable"}}'); assert.deepEqual(f.events, []);
  }
  for (const value of [false, 1, 'true', null]) {
    const f = fixture(); f.setReady(value); const r = await f.worker.fetch(request('/v1/merchant'), env());
    assert.equal(r.status, 503); assert.equal(await r.text(), '{"error":{"code":"unavailable"}}'); assert.deepEqual(f.events, ['pool', 'ready', 'end']);
    await assert.rejects(f.worker.scheduled({}, env()), { message: 'Scheduled processing unavailable' });
    assert.deepEqual(f.events, ['pool', 'ready', 'end', 'pool', 'ready', 'end']);
  }
});

test('failure and cleanup errors are sanitized', async () => {
  const events = [];
  const f = fixture({ createPool: async () => ({ query() {}, connect() {}, async end() { events.push('end'); throw Error('synthetic-db-secret'); } }), checkReady: async () => { throw Error('synthetic-db-secret'); } });
  const r = await f.worker.fetch(request('/v1/merchant?key=synthetic'), env());
  assert.equal(r.status, 503); assert.equal(await r.text(), '{"error":{"code":"unavailable"}}'); assert.deepEqual(events, ['end']);
  await assert.rejects(f.worker.scheduled({}, env()), { message: 'Scheduled processing unavailable' });
});

test('callback persists receipt before acknowledgement and does not mark paid', async () => {
  const f = fixture();
  const r = await f.worker.fetch(new Request(`${origin}/integrations/factus/${id}/webhook?key=${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: { reference_code: 'ref', amount: '10.00', status: 'paid' } }) }), env());
  assert.equal(r.status, 200); assert.equal(await r.text(), '{"received":true}');
  assert.equal(f.receipts, 1); assert.deepEqual(f.events, ['pool', 'ready', 'save', 'end']);
});

test('scheduled processing is separate and bounded, with no HTTP route', async () => {
  const f = fixture({ batchSize: 7 });
  await f.worker.scheduled({}, env()); assert.deepEqual(f.events, ['pool', 'ready', 'pending:7', 'end']);
  const r = await f.worker.fetch(request('/processReceipt'), env()); assert.equal(r.status, 404); assert.equal(await r.text(), '{"error":{"code":"not_found"}}');
  assert.deepEqual(f.events, ['pool', 'ready', 'pending:7', 'end']);
});
