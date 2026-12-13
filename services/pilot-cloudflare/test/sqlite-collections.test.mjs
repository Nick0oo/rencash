import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { createSqliteCollections } from '../src/sqlite-collections.mjs';

const merchant = randomUUID(), other = randomUUID(), secretRef = randomUUID();
const input = () => ({ requestId: randomUUID(), amount: '1000.01', note: 'CAFÉ 30%_' });
const ready = ({ referenceCode, amount }) => ({
  reference_code: referenceCode, amount, status: 'ready', qr: 'qr', qr_expires_at: '12-12-2026 12:30:00 AM',
});

function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T05:00:00Z') });
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec(query, ...params) {
    const rows = db.prepare(query).all(...params);
    return { toArray: () => rows };
  } };
  const gateway = { authenticate: async () => 'token', createCollection: ready, getCollection: () => null };
  const settings = { read: async () => ({ secretRef }) };
  const refs = [];
  const vault = { get: async (...args) => { refs.push(args); return {}; } };
  const make = minimumAmount => createSqliteCollections({ sql, gateway, settings, vault, expiration: 30, minimumAmount });
  return { api: make(), make, gateway, settings, refs };
}

test('concurrent retries never repost and only matching fresh evidence can confirm a payment', async t => {
  const { api, make, gateway, settings, refs } = fixture(t);
  const data = input();
  const posts = [];
  gateway.createCollection = params => { posts.push(params); throw Error('lost'); };
  const [a, b] = await Promise.all([api.createCollection(merchant, data), api.createCollection(merchant, data)]);
  assert.equal(a.collection.id, b.collection.id);
  assert.notEqual(a.created, b.created);
  assert.equal(a.collection.status, 'pending_verification');
  assert.deepEqual(Object.keys(posts[0]).sort(), ['amount', 'expiration', 'referenceCode', 'token']);
  const { referenceCode, amount } = posts[0];
  const id = a.collection.id;
  assert.deepEqual(await api.find({ merchantId: merchant, referenceCode }), { id, merchantId: merchant, referenceCode, amount });
  assert.equal(await api.find({ merchantId: other, referenceCode }), null);
  assert.equal(await api.getCollection(other, id), null);
  await assert.rejects(api.createCollection(merchant, { ...data, note: null }), { code: 'conflict' });
  settings.read = async () => ({ secretRef: randomUUID() });
  const restarted = make(10_000);
  await assert.rejects(restarted.createCollection(merchant, input()), { code: 'invalid_input' });
  gateway.getCollection = () => ({ reference_code: referenceCode, amount: '1000.02', status: 'paid' });
  assert.equal((await restarted.createCollection(merchant, data)).collection.status, 'pending_verification');
  gateway.getCollection = () => ({ reference_code: referenceCode, amount, status: 'paid' });
  assert.deepEqual(await restarted.reconcile({ merchantId: merchant, id }), { referenceCode, amount, status: 'paid' });
  gateway.getCollection = () => null;
  assert.equal(await restarted.reconcile({ merchantId: merchant, id }), null);
  gateway.getCollection = () => ready(posts[0]);
  assert.equal((await restarted.getCollection(merchant, id)).status, 'paid');
  assert.equal(posts.length, 1);
  assert.ok(refs.every(([owner, ref]) => owner === merchant && ref === secretRef));
});

test('history sorts tied dates, searches literal Unicode text and omits private fields', async t => {
  const { api } = fixture(t);
  for (let i = 0; i < 21; i++) await api.createCollection(merchant, input());
  const first = await api.listCollections(merchant, { q: 'café 30%_' });
  assert.equal(first.items.length, 20);
  assert.deepEqual(Object.keys(first.items[0]).sort(), ['amount','createdAt','expiresAt','id','note','status']);
  assert.equal(first.items[0].expiresAt, '2026-12-12T05:30:00.000Z');
  const second = await api.listCollections(merchant, { cursor: first.nextCursor });
  assert.equal(second.nextCursor, null);
  assert.equal(second.items.length, 1);
  assert.ok(second.items[0].id < first.items.at(-1).id);
  assert.deepEqual((await api.listCollections(other)).items, []);
  await assert.rejects(api.listCollections(merchant, { cursor: 'bad' }), { code: 'invalid_input' });
});

test('Bogotá midnight, expiration, exact cent totals and zero-filled days agree with history', async t => {
  const { api, gateway } = fixture(t);
  const add = () => api.createCollection(merchant, input());
  t.mock.timers.setTime(Date.parse('2026-12-12T04:59:59.999Z'));
  gateway.createCollection = p => ({ ...ready(p), status: 'paid' });
  await add();
  t.mock.timers.tick(1);
  await add();
  await add();
  await api.createCollection(other, input());
  gateway.createCollection = p => ({ ...ready(p), qr_expires_at: '2026-12-12T05:00:00Z' });
  await add();
  gateway.createCollection = p => ({ ...ready(p), qr_expires_at: '31-02-2026 11:00:00 PM' });
  assert.equal((await add()).collection.expiresAt, null);
  gateway.createCollection = () => null;
  await add();
  assert.deepEqual(await api.summarizeCollections(merchant, 'today'), {
    period: 'today', paidAmount: '2000.02', paidCount: 2, openAmount: '1000.01', openCount: 1,
    pendingCount: 1, expiredCount: 1, days: [{ date: '2026-12-12', amount: '2000.02', count: 2 }],
  });
  const week = await api.summarizeCollections(merchant, 'week');
  assert.equal(week.paidAmount, '3000.03');
  assert.equal(week.days.length, 7);
  assert.deepEqual(week.days[0], { date: '2026-12-06', amount: '0.00', count: 0 });
  assert.equal((await api.summarizeCollections(merchant, 'month')).days.length, 30);
  for (const [status, count] of [['paid', 2], ['ready', 1], ['expired', 1], ['pending_verification', 1]]) {
    assert.equal((await api.listCollections(merchant, { period: 'today', status })).items.length, count);
  }
});
