import test from 'node:test';
import assert from 'node:assert/strict';
import { createReceiptProcessor, createPostgresWebhookStore } from '../src/webhook.mjs';

function setup() {
  const receipt = { id: 'receipt', merchantId: 'merchant', generation: 'generation', referenceCode: 'ref', amount: '1000.00' };
  let current = 'generation', status = 'unknown', processed = false, record = { id: 'collection', merchantId: 'merchant', referenceCode: 'ref', amount: '1000.00' }, result = { referenceCode: 'ref', amount: '1000.00', status: 'paid' }, calls = 0;
  let wait = async () => {};
  const store = {
    async getReceipt(id) { return id === receipt.id && !processed ? { ...receipt } : null; },
    async listPending(limit) { return processed ? [] : [receipt.id].slice(0, limit); },
    async completeReceipt(item) { if (item.id !== receipt.id || item.generation !== current) return false; processed = true; status = 'verified'; return true; },
    async webhookStatus() { return status; }
  };
  const journal = { async find() { return record; }, async reconcile() { calls++; await wait(); if (result instanceof Error) throw result; return result; } };
  const processor = createReceiptProcessor({ store, journal });
  return { ...processor, receipt, store, setRecord: x => { record = x; }, setResult: x => { result = x; }, setWait: x => { wait = x; }, rotate: () => { current = 'new'; status = 'unknown'; }, calls: () => calls, processed: () => processed };
}

test('only matching tenant, reference and amount with fresh paid evidence verify', async () => {
  for (const record of [null, { id: 'c', merchantId: 'other', referenceCode: 'ref', amount: '1000.00' }, { id: 'c', merchantId: 'merchant', referenceCode: 'other', amount: '1000.00' }, { id: 'c', merchantId: 'merchant', referenceCode: 'ref', amount: '1001.00' }]) {
    const s = setup(); s.setRecord(record); assert.equal(await s.processReceipt('receipt'), false); assert.equal(s.calls(), 0); assert.equal(s.processed(), false); assert.equal(await s.webhookStatus('merchant'), 'unknown');
  }
  for (const result of [new Error('private'), null, { referenceCode: 'ref', amount: '1000.00', status: 'ready' }, { referenceCode: 'ref', amount: '1001.00', status: 'paid' }, { referenceCode: 'other', amount: '1000.00', status: 'paid' }]) {
    const s = setup(); s.setResult(result); assert.equal(await s.processReceipt('receipt'), false); assert.equal(s.processed(), false); assert.equal(await s.webhookStatus('merchant'), 'unknown');
  }
  const s = setup(); assert.equal(await s.processReceipt('receipt'), true); assert.equal(await s.webhookStatus('merchant'), 'verified'); assert.equal(await s.processReceipt('receipt'), false); assert.equal(s.calls(), 1);
});

test('rotation during provider wait fences completion', async () => {
  const s = setup(); let release; let entered; const started = new Promise(r => { entered = r; });
  s.setWait(() => { entered(); return new Promise(r => { release = r; }); });
  const work = s.processReceipt('receipt'); await started; s.rotate(); release(); assert.equal(await work, false); assert.equal(await s.webhookStatus('merchant'), 'unknown'); assert.equal(s.processed(), false);
});

test('adapter records generation per delivery and fences completion under endpoint lock', async () => {
  const queries = []; let generation = 'old';
  const client = { async query(sql, args) { queries.push([sql, args]); if (sql.includes('key_digest, generation')) return { rows: [{ merchant_id: 'merchant', key_digest: Buffer.alloc(32), generation }] }; if (sql.includes('SELECT generation')) return { rows: [{ generation }] }; if (sql.includes('RETURNING id')) return { rows: [{ id: 'receipt' }] }; return { rows: [] }; }, release() {} };
  const store = createPostgresWebhookStore({ pool: { async connect() { return client; } } });
  const input = { endpointId: 'endpoint', keyDigest: Buffer.alloc(32), referenceCode: 'ref', amount: '1000.00' };
  await store.saveReceipt(input); generation = 'new'; await store.saveReceipt(input);
  const inserts = queries.filter(([sql]) => sql.includes('INSERT INTO')); assert.equal(inserts[0][1][2], 'old'); assert.equal(inserts[1][1][2], 'new'); assert.match(inserts[0][0], /merchant_id, generation, reference_code, amount/);
  queries.length = 0; assert.equal(await store.completeReceipt({ id: 'receipt', merchantId: 'merchant', generation: 'old', referenceCode: 'ref', amount: '1000.00' }), false); assert.deepEqual(queries.map(([sql]) => sql.includes('FOR UPDATE') ? 'LOCK' : sql), ['BEGIN', 'LOCK', 'ROLLBACK']);
  queries.length = 0; assert.equal(await store.completeReceipt({ id: 'receipt', merchantId: 'merchant', generation: 'new', referenceCode: 'ref', amount: '1000.00' }), true); assert.match(queries[2][0], /reference_code = \$4 AND amount = \$5 AND processed_at IS NULL/); assert.equal(queries.at(-1)[0], 'COMMIT');
});

test('bounded processing, status projection and storage failure', async () => {
  const s = setup(); assert.deepEqual(await s.processPendingReceipts(1), { attempted: 1, verified: 1 }); assert.equal(await s.webhookStatus('merchant'), 'verified');
  await assert.rejects(() => s.processPendingReceipts(0), TypeError);
  s.store.webhookStatus = async () => 'unexpected'; assert.equal(await s.webhookStatus('merchant'), 'unknown');
  s.store.getReceipt = async () => { throw new Error('storage'); }; await assert.rejects(() => s.processReceipt('receipt'), /storage/);
});
