import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '../components/merchant-pilot/api.ts';
import { createAttempts } from '../components/merchant-pilot/attempts.ts';
import { restoreSession, rejectSession } from '../components/merchant-pilot/session-state.ts';

test('rejects missing and insecure origin before sending any data', async () => {
  let calls = 0;
  const transport = async () => { calls++; throw Error('unexpected'); };
  for (const origin of ['', 'http://192.168.1.1', 'https://user:pass@example.com', 'https://example.com/path']) {
    const client = createClient(origin, transport);
    await assert.rejects(client.signIn('a', 'b'));
  }
  assert.equal(calls, 0);
});

test('sends exact merchant contract and preserves provider QR and retry reference', async () => {
  const requests = [];
  const transport = async (url, options) => {
    requests.push([url, options]);
    return new Response(JSON.stringify({ id: 'c1', amount: '1000', status: 'ready', qr: 'data:image/png;base64,cHJvdmlkZXI=', expiresAt: null }), { status: 201, headers: { 'content-type': 'application/json' } });
  };
  const client = createClient('https://api.example.com', transport);
  const attempt = { amount: '1000', requestId: 'aabbccdd-1122-4333-8444-abcdefabcdef' };
  const result = await client.createCollection('session', attempt);
  await client.createCollection('session', attempt);
  assert.equal(result.qr, 'data:image/png;base64,cHJvdmlkZXI=');
  assert.equal(requests[0][0], 'https://api.example.com/v1/merchant/collections');
  assert.equal(requests[0][1].headers.Authorization, 'Bearer session');
  assert.deepEqual(JSON.parse(requests[0][1].body), attempt);
  assert.equal(requests[0][1].body, requests[1][1].body);
});

function memoryStore() {
  const data = new Map();
  return { data, get: async key => data.get(key) ?? null, set: async (key, value) => { data.set(key, value); }, remove: async key => { data.delete(key); } };
}
const uuid = 'aabbccdd-1122-4333-8444-abcdefabcdef';

test('attempt survives missed response and new instances; merchants are isolated', async () => {
  const store = memoryStore(); const posts = [];
  let fail = true;
  const client = createClient('https://api.example.com', async (url, opts) => {
    posts.push(JSON.parse(opts.body));
    if (fail) { fail = false; throw Error('timeout'); }
    return new Response(JSON.stringify({ id: 'collection-1', amount: '1000', status: 'ready', qr: null, expiresAt: null }), { status: 201 });
  });
  const one = createAttempts(store, 'merchant-a', () => uuid, attempt => client.createCollection('token', attempt));
  assert.equal((await one.load()).active, null);
  await assert.rejects(one.submit('1000'));
  const two = createAttempts(store, 'merchant-a', () => { throw Error('must reuse'); }, attempt => client.createCollection('token', attempt));
  assert.equal((await two.load()).active.requestId, uuid);
  assert.equal((await createAttempts(store, 'merchant-b', () => uuid, async () => {}).load()).active, null);
  await two.submit('9000');
  assert.deepEqual(posts, [{ amount: '1000', requestId: uuid }, { amount: '1000', requestId: uuid }]);
  await two.startNew();
  const saved = await createAttempts(store, 'merchant-a', () => uuid, async () => {}).load();
  assert.equal(saved.active, null);
  assert.equal(saved.completed[0].id, 'collection-1');
  assert.equal(saved.completed[0].attempt.requestId, uuid);
});

test('overlapping instances serialize and reuse the persisted reference', async () => {
  const store = memoryStore(); const sent = []; let release;
  const gate = new Promise(resolve => { release = resolve; });
  const send = async attempt => { sent.push(attempt); if (sent.length === 1) await gate; return { id: 'one', amount: attempt.amount, status: 'ready', qr: null, expiresAt: null }; };
  const first = createAttempts(store, 'a', () => uuid, send);
  const second = createAttempts(store, 'a', () => { throw Error('must reuse'); }, send);
  await first.load(); await second.load();
  const p1 = first.submit('1'); const p2 = second.submit('2');
  await new Promise(resolve => setImmediate(resolve)); assert.equal(sent.length, 1); release();
  await Promise.all([p1, p2]); assert.deepEqual(sent, [{ amount: '1', requestId: uuid }, { amount: '1', requestId: uuid }]);
});

test('storage failures prevent posting and block clearing an unresolved attempt', async () => {
  const store = memoryStore(); let posts = 0;
  const send = async () => { posts++; throw Error('unavailable'); };
  const attempts = createAttempts(store, 'a', () => uuid, send);
  await attempts.load();
  store.set = async () => { throw Error('disk'); };
  await assert.rejects(attempts.submit('1000'));
  assert.equal(posts, 0);
  const broken = createAttempts({ ...store, get: async () => { throw Error('disk'); } }, 'a', () => uuid, send);
  await assert.rejects(broken.load());
  await assert.rejects(broken.submit('1000'));
  assert.equal(posts, 0);
  const safe = createAttempts(memoryStore(), 'a', () => uuid, send);
  await safe.load(); await assert.rejects(safe.submit('1000')); await assert.rejects(safe.startNew());
  assert.equal(posts, 1);
});

test('a failed confirmation write cannot unlock a new collection', async () => {
  const store = memoryStore(); let writes = 0;
  const write = store.set;
  store.set = async (...args) => { writes++; if (writes === 2) throw Error('disk'); await write(...args); };
  const manager = createAttempts(store, 'a', () => uuid, async () => ({ id: 'one', amount: '1', status: 'ready', qr: null, expiresAt: null }));
  await manager.load(); await assert.rejects(manager.submit('1')); await assert.rejects(manager.startNew());
  const state = await manager.load(); assert.equal(state.active.requestId, uuid); assert.deepEqual(state.completed, []);
  await assert.rejects(manager.startNew());
});

test('authenticated 401 clears saved session, transient failure retains it', async () => {
  const store = memoryStore(); await store.set('session', 'saved');
  const rejecting = createClient('https://api.example.com', async () => new Response(JSON.stringify({ error: { code: 'unauthenticated' } }), { status: 401 }));
  assert.equal(await restoreSession(store, 'session', token => rejecting.session(token)), null);
  assert.equal(await store.get('session'), null);
  await store.set('session', 'saved');
  const offline = createClient('https://api.example.com', async () => { throw Error('offline'); });
  await assert.rejects(restoreSession(store, 'session', token => offline.session(token)));
  assert.equal(await store.get('session'), 'saved');
  await rejectSession(store, 'session');
  assert.equal(await store.get('session'), null);
});

test('private 401 invokes cleanup but outages and sign-in rejection do not', async () => {
  const store = memoryStore(); await store.set('session', 'saved');
  let calls = 0;
  const client = createClient('https://api.example.com', async () => new Response(JSON.stringify({ error: { code: 'unauthenticated' } }), { status: 401 }));
  client.setUnauthorizedHandler(async token => { assert.equal(token, 'saved'); calls++; await rejectSession(store, 'session'); });
  await assert.rejects(client.signIn('email', 'wrong'));
  assert.equal(calls, 0); assert.equal(await store.get('session'), 'saved');
  await assert.rejects(client.status('saved'));
  assert.equal(calls, 1); assert.equal(await store.get('session'), null);
  await store.set('session', 'saved');
  const offline = createClient('https://api.example.com', async () => { throw Error('offline'); });
  offline.setUnauthorizedHandler(async () => { calls++; await rejectSession(store, 'session'); });
  await assert.rejects(offline.status('saved'));
  assert.equal(calls, 1); assert.equal(await store.get('session'), 'saved');
});

test('stable API errors do not expose server response details', async () => {
  const client = createClient('https://api.example.com', async () => new Response(JSON.stringify({ error: { code: 'forbidden', detail: 'sensitive' } }), { status: 403 }));
  await assert.rejects(client.status('session'), e => e.message === 'No tienes permiso para realizar esta acción.');
});
