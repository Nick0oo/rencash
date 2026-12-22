import test from 'node:test';
import assert from 'node:assert/strict';
import { createFactusWebhook, createPostgresWebhookStore } from '../src/webhook.mjs';

function setup() {
  const endpoints = new Map();
  const receipts = new Map();
  let fail = false;
  let beforeSave = async () => {};
  const store = {
    async rotate({ merchantId, endpointId, keyDigest }) {
      const current = endpoints.get(merchantId);
      const item = { merchantId, endpointId: current?.endpointId ?? endpointId, keyDigest };
      endpoints.set(merchantId, item);
      return { endpointId: item.endpointId };
    },
    async findEndpoint(endpointId) { return [...endpoints.values()].find(x => x.endpointId === endpointId) ?? null; },
    async saveReceipt({ endpointId, keyDigest, referenceCode, amount }) {
      if (fail) throw new Error('private details');
      await beforeSave();
      const endpoint = await this.findEndpoint(endpointId);
      if (!endpoint || !endpoint.keyDigest.equals(keyDigest)) return false;
      receipts.set(JSON.stringify([endpoint.merchantId, referenceCode, amount]), { merchantId: endpoint.merchantId, referenceCode, amount });
      return true;
    }
  };
  const service = createFactusWebhook({ origin: 'https://example.test', store });
  const send = (url, body, key, suffix = '') => service.handle(new Request(`${url}?key=${key}${suffix}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }));
  return { ...service, send, endpoints, receipts, fail: () => { fail = true; }, beforeSave: fn => { beforeSave = fn; } };
}
const payload = { data: { reference_code: 'ref-1', amount: '1000.00', status: 'paid', payer: { name: 'private' }, qr: 'private' } };

test('missing, invalid and duplicate keys fail before body and write nothing', async () => {
  const s = setup(); const { url, key } = await s.issueWebhook('merchant');
  for (const query of ['', '?key=wrong', `?key=${'A'.repeat(43)}`, `?key=${key}&key=${key}`]) {
    const request = new Request(url + query, { method: 'POST', body: 'not json' });
    const response = await s.handle(request);
    assert.equal(response.status, 401); assert.equal(request.bodyUsed, false);
    assert.deepEqual(await response.json(), { error: { code: 'unauthenticated' } });
  }
  assert.equal(s.receipts.size, 0);
});

test('valid receipts normalize and discard private fields, duplicates and differing amounts are distinct', async () => {
  const s = setup(); const { url, key } = await s.issueWebhook('merchant');
  assert.equal((await s.send(url, payload, key)).status, 200);
  assert.equal((await s.send(url, { data: { ...payload.data, amount: 1000 } }, key)).status, 200);
  assert.equal((await s.send(url, { data: { ...payload.data, amount: '1001' } }, key)).status, 200);
  assert.deepEqual([...s.receipts.values()], [
    { merchantId: 'merchant', referenceCode: 'ref-1', amount: '1000.00' },
    { merchantId: 'merchant', referenceCode: 'ref-1', amount: '1001.00' }
  ]);
});

test('persistence failure never acknowledges', async () => {
  const s = setup(); const { url, key } = await s.issueWebhook('merchant'); s.fail();
  const response = await s.send(url, payload, key);
  assert.equal(response.status, 503); assert.deepEqual(await response.json(), { error: { code: 'unavailable' } });
  assert.equal(s.receipts.size, 0);
});

test('rotation keeps endpoint, invalidates key and atomic save rejects concurrent rotation', async () => {
  const s = setup(); const first = await s.issueWebhook('merchant'); const second = await s.issueWebhook('merchant');
  assert.equal(first.url, second.url); assert.notEqual(first.key, second.key);
  assert.equal((await s.send(first.url, payload, first.key)).status, 401);
  s.beforeSave(async () => { s.beforeSave(async () => {}); await s.issueWebhook('merchant'); });
  assert.equal((await s.send(second.url, payload, second.key)).status, 401);
  assert.equal(s.receipts.size, 0);
  const third = await s.issueWebhook('merchant');
  assert.equal((await s.send(third.url, payload, third.key)).status, 200);
  assert.equal(s.receipts.size, 1);
});

test('postgres adapter locks and rechecks before insert, and rolls back stale digest', async () => {
  const queries = []; let current = Buffer.alloc(32, 1); let released = 0;
  const client = { async query(sql, args) { queries.push([sql, args]); return sql.includes('FOR UPDATE') ? { rows: [{ merchant_id: 'merchant', key_digest: current }] } : { rows: [] }; }, release() { released++; } };
  const store = createPostgresWebhookStore({ pool: { async connect() { return client; } } });
  const input = { endpointId: 'endpoint', keyDigest: Buffer.alloc(32, 1), referenceCode: 'ref', amount: '1000.00' };
  assert.equal(await store.saveReceipt(input), true);
  assert.match(queries[1][0], /FOR UPDATE/); assert.match(queries[2][0], /ON CONFLICT/); assert.equal(queries[3][0], 'COMMIT');
  queries.length = 0; current = Buffer.alloc(32, 2);
  assert.equal(await store.saveReceipt(input), false);
  assert.deepEqual(queries.map(([sql]) => sql.includes('FOR UPDATE') ? 'LOCK' : sql), ['BEGIN', 'LOCK', 'ROLLBACK']);
  assert.equal(released, 2);
});

test('rejects invalid payloads and oversized body without storing', async () => {
  const s = setup(); const { url, key } = await s.issueWebhook('merchant');
  for (const data of [{ ...payload.data, status: 'pending' }, { ...payload.data, amount: '1.001' }, { ...payload.data, reference_code: '' }, { ...payload.data, extra: 'x'.repeat(17000) }]) {
    assert.equal((await s.send(url, { data }, key)).status, 400);
  }
  assert.equal(s.receipts.size, 0);
});
