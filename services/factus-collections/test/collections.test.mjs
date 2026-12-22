import test from 'node:test';
import assert from 'node:assert/strict';
import { createCollections } from '../src/collections.mjs';

const tenant = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const requestId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const version = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

function fixture() {
  const rows = []; let posts = 0; let result; let failPost = false; let postHook; const seen = [];
  const pool = { async query(sql, args) {
    if (sql.includes('journal:insert')) {
      const [merchant_id, request_id, id, amount, reference_code, secret_ref, note] = args;
      if (rows.some(r => r.merchant_id === merchant_id && r.request_id === request_id)) return { rows: [] };
      const row = { merchant_id, request_id, id, amount, reference_code, secret_ref, note, created_at: '2026-12-10T12:00:00.000Z', status: 'pending_verification', qr: null, expires_at: null };
      rows.push(row); return { rows: [{ ...row }] };
    }
    if (sql.includes('journal:request')) return { rows: rows.filter(r => r.merchant_id === args[0] && r.request_id === args[1]).map(r => ({ ...r })) };
    if (sql.includes('journal:id')) return { rows: rows.filter(r => r.merchant_id === args[0] && r.id === args[1]).map(r => ({ ...r })) };
    if (sql.includes('journal:update')) {
      const row = rows.find(r => r.merchant_id === args[0] && r.id === args[1]);
      if (row.status !== 'paid') Object.assign(row, { status: args[2], qr: args[3], expires_at: args[4] });
      return { rows: [{ ...row }] };
    }
    throw new Error('unexpected query');
  } };
  const vault = { async get(m, v) { seen.push([m, v]); return { email: 'fixture', password: 'fixture' }; } };
  const settings = { async read() { return { secretRef: version }; } };
  const gateway = { async authenticate() { return 'fixture'; }, async createCollection(p) { posts++; if (postHook) return postHook(p); if (failPost) throw Error('lost'); return result?.(p); }, async getCollection(p) { return result?.(p); } };
  const make = minimumAmount => createCollections({ pool, vault, settings, gateway, expiration: 60, minimumAmount });
  return { make, rows, seen, get posts() { return posts; }, setResult(fn) { result = fn; }, setPostHook(fn) { postHook = fn; }, failPost() { failPost = true; } };
}
const ready = p => ({ reference_code: p.referenceCode, amount: '1000.00', status: 'ready', qr: 'provider-qr', qr_expires_at: '2026-12-12T12:00:00.000Z', collected_at: null });

test('concurrent idempotency, conflict and tenant isolation', async () => {
  const f = fixture(); f.setResult(ready); const api = f.make();
  const [a, b] = await Promise.all([api.createCollection(tenant, { amount: '1000', requestId }), api.createCollection(tenant, { amount: '1000.00', requestId })]);
  assert.equal(Number(a.created) + Number(b.created), 1); assert.equal(f.posts, 1); assert.equal(a.collection.id, b.collection.id);
  assert.equal(a.collection.amount, '1000.00'); assert.equal((await api.getCollection(tenant, a.collection.id)).qr, 'provider-qr');
  await assert.rejects(api.createCollection(tenant, { amount: '1001', requestId }), { code: 'conflict' });
  assert.equal(f.rows.length, 1); assert.equal(f.posts, 1); assert.equal(await api.getCollection(other, a.collection.id), null);
});

test('lost response reconciles after restart with pinned credentials and no second post', async () => {
  const f = fixture(); f.failPost(); const a = await f.make().createCollection(tenant, { amount: '1000', requestId });
  assert.equal(a.created, true); assert.equal(a.collection.status, 'pending_verification');
  f.setResult(p => ({ ...ready(p), status: 'paid', qr: null }));
  const b = await f.make().createCollection(tenant, { amount: '1000.0', requestId });
  assert.equal(b.created, false); assert.equal(b.collection.status, 'paid'); assert.equal(f.posts, 1);
  f.setResult(ready); assert.equal((await f.make().getCollection(tenant, a.collection.id)).status, 'paid');
  assert.ok(f.seen.every(([m, v]) => m === tenant && v === version));
});

test('late failed owner returns paid reconciled by an identical retry', async () => {
  const f = fixture(); const api = f.make();
  let started, release;
  const postStarted = new Promise(resolve => { started = resolve; });
  const postReleased = new Promise(resolve => { release = resolve; });
  f.setPostHook(async () => { started(); await postReleased; throw Error('lost response'); });
  f.setResult(p => ({ ...ready(p), status: 'paid', qr: null }));
  const owner = api.createCollection(tenant, { amount: '1000', requestId });
  try {
    await postStarted;
    const retry = await api.createCollection(tenant, { amount: '1000.00', requestId });
    assert.equal(retry.created, false);
    assert.equal(retry.collection.status, 'paid');
    release();
    const original = await owner;
    assert.equal(original.created, true);
    assert.equal(original.collection.id, retry.collection.id);
    assert.equal(original.collection.status, 'paid');
    assert.equal(f.posts, 1);
  } finally {
    release();
    await owner;
  }
});

test('mismatched provider amount or reference cannot mark paid', async () => {
  const f = fixture(); f.failPost(); const api = f.make(); const a = await api.createCollection(tenant, { amount: '1000', requestId });
  for (const change of [{ amount: '1001.00' }, { reference_code: 'wrong' }]) {
    f.setResult(p => ({ ...ready(p), ...change, status: 'paid' }));
    assert.equal((await api.getCollection(tenant, a.collection.id)).status, 'pending_verification');
  }
  assert.equal(f.posts, 1);
});

test('invalid input is rejected before storing or contacting provider', async () => {
  const f = fixture(); const api = f.make();
  for (const amount of ['999.99', '12100000.01', '1e3', '1000.001', 1000, '01000']) await assert.rejects(api.createCollection(tenant, { amount, requestId }), { code: 'invalid_input' });
  for (const note of ['x'.repeat(141), '\0', '\ud800', 7]) await assert.rejects(api.createCollection(tenant, { amount: '1000', requestId, note }), { code: 'invalid_input' });
  assert.equal(f.rows.length, 0); assert.equal(f.posts, 0);
});

test('internal notes persist without reaching the provider and participate in idempotency', async () => {
  const f = fixture(); const api = f.make();
  const note = '😀'.repeat(140);
  const input = { requestId, amount: '1000', note };
  const calls = [];
  f.setPostHook(params => {
    calls.push(Object.keys(params).sort());
    return ready(params);
  });
  f.setResult(params => {
    calls.push(Object.keys(params).sort());
    return ready(params);
  });
  const made = await api.createCollection(tenant, input);
  assert.equal(made.collection.note, note);
  assert.equal(made.collection.createdAt, '2026-12-10T12:00:00.000Z');
  const recovered = await f.make().createCollection(tenant, input);
  assert.equal(recovered.created, false);
  assert.equal(recovered.collection.note, note);
  assert.equal((await api.getCollection(tenant, made.collection.id)).note, note);
  await assert.rejects(api.createCollection(tenant, { ...input, note: 'different' }), { code: 'conflict' });
  assert.deepEqual(calls, [['amount', 'expiration', 'referenceCode', 'token'], ['referenceCode', 'token'], ['referenceCode', 'token']]);
  assert.equal(f.posts, 1);
});

test('legacy journal entries do not report the migration date as the sale date', async () => {
  const f = fixture();
  const api = f.make();
  const { collection } = await api.createCollection(tenant, { amount: '1000', requestId });
  f.rows[0].created_at = new Date(0);
  assert.equal((await api.getCollection(tenant, collection.id)).createdAt, null);
});

test('pilot minimum rejects new amounts below the floor and preserves prior references', async () => {
  const f = fixture();
  f.setResult(ready);
  const input = { amount: '1000', requestId };
  const pilot = f.make(10_000);
  await assert.rejects(pilot.createCollection(tenant, input), { code: 'invalid_input' });
  assert.equal(f.posts, 0);
  assert.equal(f.rows.length, 0);

  const previous = await f.make().createCollection(tenant, input);
  const retry = await pilot.createCollection(tenant, input);
  assert.equal(retry.collection.id, previous.collection.id);
  assert.equal(retry.created, false);
  assert.equal(f.posts, 1);
});

test('webhook reconciliation cannot use previously stored paid state as fresh evidence', async () => {
  const f = fixture();
  const api = f.make();
  f.setResult(p => ({ ...ready(p), status: 'paid', qr: null }));
  const { collection } = await api.createCollection(tenant, { amount: '1000', requestId });
  f.setResult(() => undefined);
  assert.equal(await api.reconcile({ merchantId: tenant, id: collection.id }), null);
  assert.equal((await api.getCollection(tenant, collection.id)).status, 'paid');
});
