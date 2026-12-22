import test from 'node:test';
import assert from 'node:assert/strict';
import { createMerchantHttp, registerCommunityEmail } from '../src/http.mjs';

const origin = 'https://merchant.example';
const metadata = { createdAt: '2026-12-11T20:00:00.000Z', note: 'Pedido 15' };
const fixture = () => {
  const calls = [];
  let grants = [{ id: 'merchant-a', role: 'admin' }];
  const ports = {
    signIn: async () => ({ token: 'session', userId: 'user-a' }),
    verifySession: async (token) => token === 'session' ? { userId: 'user-a' } : null,
    revokeSession: async (token) => { calls.push(['revoke', token]); },
    memberships: async () => grants,
    factusStatus: async (id, userId) => { calls.push(['status', id, userId]); return { configured: true, connection: 'connected', webhook: 'verified', secret: 'DO-NOT-LEAK', id }; },
    saveCredentials: async (id, input, userId) => { calls.push(['credentials', id, input, userId]); return { configured: true, connection: 'not_checked', webhook: 'unknown', password: input.password }; },
    checkFactus: async (id, userId) => { calls.push(['check', id, userId]); return { configured: true, connection: 'failed', webhook: 'unknown' }; },
    issueWebhook: async (id) => ({ url: 'https://hooks.example/endpoint', key: 'one-time', secret: 'DO-NOT-LEAK', id }),
    createCollection: async (id, input) => { calls.push(['create', id, input]); return { created: true, collection: { id: 'collection-a', amount: input.amount, status: 'ready', qr: 'data:image/png;base64,cG5n', expiresAt: null, secret: 'DO-NOT-LEAK' } }; },
    getCollection: async (merchant, id) => { calls.push(['get', merchant, id]); return merchant === 'merchant-a' && id === 'collection-a' ? { id, amount: '100.00', status: 'paid', qr: null, expiresAt: null, ...metadata, secret: 'DO-NOT-LEAK' } : null; },
  };
  return { ports, calls, setGrants: (value) => { grants = value; } };
};
const request = (path, { method = 'GET', body, token = 'session', headers = {} } = {}) => new Request(origin + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
const json = async (response, status, body) => { assert.equal(response.status, status); assert.equal(response.headers.get('cache-control'), 'no-store'); assert.deepEqual(await response.json(), body); };
const error = (code) => ({ error: { code } });

test('public registration accepts only merchant details and discloses only the new id', async () => {
  const f = fixture();
  f.ports.register = async input => {
    f.calls.push(input);
    return { merchantId: 'merchant-a', token: 'private', userId: 'private' };
  };
  const app = createMerchantHttp({ origin, ports: f.ports });
  const body = { email: 'a@example.test', password: 'sensitive', merchantName: 'Mi tienda' };
  const register = (value) => app(request('/v1/merchant/register', { method: 'POST', token: null, body: value }));
  await json(await register(body), 201, { merchantId: 'merchant-a' });
  await json(await register({ ...body, role: 'admin' }), 400, error('invalid_input'));
  await json(await register({ ...body, email: null }), 400, error('invalid_input'));
  assert.deepEqual(f.calls, [body]);
  f.ports.register = async () => { throw Object.assign(new Error('private'), { code: 'rate_limited' }); };
  const limited = await register(body);
  assert.equal(limited.headers.get('retry-after'), '3');
  await json(limited, 429, error('rate_limited'));
});

test('only an authorized successful signup registers an email, never a password or a merchant identifier', async () => {
  const calls = [];
  const ports = { register: async () => ({ merchantId: 'merchant-a' }) };
  const registerEmail = email => registerCommunityEmail(email, async (endpoint, init) => {
    assert.equal(new URL(endpoint).protocol, 'https:');
    assert.equal(init.redirect, 'error');
    calls.push(JSON.parse(init.body));
    return new Response(null, { status: calls.length === 1 ? 204 : 503 });
  });
  const app = createMerchantHttp({ origin, ports, registerEmail });
  const body = { email: 'A@example.test', password: 'private!', merchantName: 'Mi tienda' };
  const send = extra => app(request('/v1/merchant/register', { method: 'POST', token: null, body: { ...body, ...extra } }));
  await json(await send({}), 201, { merchantId: 'merchant-a' });
  await json(await send({ consent: true }), 400, error('invalid_input'));
  assert.equal(calls.length, 0);
  await json(await send({ consent: 'ren-tech-v1' }), 201, { merchantId: 'merchant-a', registry: 'saved' });
  assert.deepEqual(calls, [{ email: 'a@example.test', consent: 'ren-tech-v1' }]);
  await json(await send({ consent: 'ren-tech-v1' }), 201, { merchantId: 'merchant-a', registry: 'unavailable' });
  ports.register = async () => { throw Object.assign(new Error(), { code: 'conflict' }); };
  await json(await send({ consent: 'ren-tech-v1' }), 409, error('conflict'));
  assert.equal(calls.length, 2);
});

test('requires configured secure canonical origin and explicit loopback opt-in', () => {
  for (const url of ['http://merchant.example', 'https://merchant.example/path', 'https://user:pass@merchant.example', 'https://merchant.example?x=1', 'not-a-url', 'http://127.0.0.1:80']) assert.throws(() => createMerchantHttp({ origin: url, ports: {} }));
  assert.doesNotThrow(() => createMerchantHttp({ origin: 'http://127.0.0.1:4567', allowInsecureLoopback: true, ports: {} }));
  assert.throws(() => createMerchantHttp({ origin: 'http://evil.example', allowInsecureLoopback: true, ports: {} }));
});

test('login uses controlled ports and fresh grants', async () => {
  const f = fixture(); const app = createMerchantHttp({ origin, ports: f.ports });
  await json(await app(request('/v1/merchant/session', { method: 'POST', body: { email: 'a@example.test', password: 'sensitive' } })), 200, { token: 'session', merchant: { id: 'merchant-a', role: 'admin' } });
  f.setGrants([]);
  await json(await app(request('/v1/merchant/session', { method: 'POST', body: { email: 'a@example.test', password: 'sensitive' } })), 403, error('forbidden'));
  await json(await app(request('/v1/merchant/session')), 403, error('forbidden'));
  f.setGrants([{ id: 'merchant-a', role: 'admin' }, { id: 'merchant-b', role: 'seller' }]);
  await json(await app(request('/v1/merchant/session')), 403, error('forbidden'));
});

test('private routes enforce identity, fresh roles, tenant scope and safe projections', async () => {
  const f = fixture(); const app = createMerchantHttp({ origin, ports: f.ports });
  await json(await app(request('/v1/merchant/factus', { token: 'invalid' })), 401, error('unauthenticated'));
  await json(await app(request('/v1/merchant/factus')), 200, { configured: true, connection: 'connected', webhook: 'verified' });
  await json(await app(request('/v1/merchant/factus/credentials', { method: 'PUT', body: { email: 'e', password: 'sensitive', merchantId: 'merchant-b' } })), 200, { configured: true, connection: 'not_checked', webhook: 'unknown' });
  assert.deepEqual(f.calls.at(-1), ['credentials', 'merchant-a', { email: 'e', password: 'sensitive' }, 'user-a']);
  await json(await app(request('/v1/merchant/factus/check', { method: 'POST' })), 200, { configured: true, connection: 'failed', webhook: 'unknown' });
  assert.deepEqual(f.calls.at(-1), ['check', 'merchant-a', 'user-a']);
  await json(await app(request('/v1/merchant/factus/webhook', { method: 'POST' })), 200, { url: 'https://hooks.example/endpoint', key: 'one-time' });
  f.setGrants([{ id: 'merchant-a', role: 'seller' }]);
  await json(await app(request('/v1/merchant/factus')), 403, error('forbidden'));
  const input = { amount: '100.00', requestId: '123e4567-e89b-42d3-a456-426614174000', note: metadata.note, merchantId: 'merchant-b', role: 'admin' };
  await json(await app(request('/v1/merchant/collections', { method: 'POST', body: input })), 201, { id: 'collection-a', amount: '100.00', status: 'ready', qr: 'data:image/png;base64,cG5n', expiresAt: null });
  assert.deepEqual(f.calls.at(-1), ['create', 'merchant-a', { amount: input.amount, requestId: input.requestId, note: input.note }]);
  await json(await app(request('/v1/merchant/collections/collection-a')), 200, { id: 'collection-a', amount: '100.00', status: 'paid', qr: null, expiresAt: null, ...metadata });
  await json(await app(request('/v1/merchant/collections/other')), 404, error('not_found'));
  assert.deepEqual(f.calls.at(-1), ['get', 'merchant-a', 'other']);
  const response = await app(request('/v1/merchant/session', { method: 'DELETE' })); assert.equal(response.status, 204); assert.equal(response.headers.get('cache-control'), 'no-store'); assert.deepEqual(f.calls.at(-1), ['revoke', 'session']);
});

test('history requires a merchant session and returns bounded fields without QR data', async () => {
  const f = fixture();
  const row = { id: 'collection-a', amount: '1000.00', status: 'expired', expiresAt: '2026-12-11T20:01:00.000Z', ...metadata };
  f.ports.listCollections = async (merchant, filters) => {
    f.calls.push(['list', merchant, filters]);
    return { items: [{ ...row, qr: 'data:image/png;base64,cG5n', merchantId: 'hidden', secretRef: 'hidden' }], nextCursor: 'next', extra: 'hidden' };
  };
  const app = createMerchantHttp({ origin, ports: f.ports });
  const base = '/v1/merchant/collections';
  const query = '?cursor=prev&status=expired&q=pedido&period=week&merchantId=other';
  await json(await app(request(base + query, { token: null })), 401, error('unauthenticated'));
  await json(await app(request(`${base}?cursor=1&cursor=2`)), 400, error('invalid_input'));
  await json(await app(request(`${base}?period=year`)), 400, error('invalid_input'));
  f.setGrants([{ id: 'merchant-a', role: 'seller' }]);
  await json(await app(request(base + query)), 200, { items: [row], nextCursor: 'next' });
  assert.deepEqual(f.calls, [['list', 'merchant-a', { cursor: 'prev', status: 'expired', q: 'pedido', period: 'week' }]]);
});

test('summary requires a scoped merchant session and an explicit period', async () => {
  const f = fixture();
  const summary = {
    period: 'today', paidAmount: '1000.02', paidCount: 1, openAmount: '0.00', openCount: 0, pendingCount: 0, expiredCount: 0,
    days: [{ date: '2026-12-11', amount: '1000.02', count: 1 }],
  };
  f.ports.summarizeCollections = async (merchant, period) => {
    f.calls.push(['summary', merchant, period]);
    return { ...summary, days: [{ ...summary.days[0], merchantId: 'hidden' }], secret: 'hidden' };
  };
  const app = createMerchantHttp({ origin, ports: f.ports });
  const base = '/v1/merchant/summary';
  await json(await app(request(`${base}?period=today`, { token: null })), 401, error('unauthenticated'));
  for (const query of ['', '?period=', '?period=year', '?period=today&period=week']) {
    await json(await app(request(base + query)), 400, error('invalid_input'));
  }
  f.setGrants([{ id: 'merchant-a', role: 'seller' }]);
  await json(await app(request(`${base}?period=today&merchantId=other`)), 200, summary);
  assert.deepEqual(f.calls, [['summary', 'merchant-a', 'today']]);
});

test('bounded parsing, invalid input, unavailable ports and stable errors', async () => {
  const f = fixture(); const app = createMerchantHttp({ origin, ports: f.ports });
  for (const body of ['{', '"text"', ' '.repeat(16385), '{}']) await json(await app(request('/v1/merchant/register', { method: 'POST', body })), 400, error('invalid_input'));
  await json(await app(request('/v1/merchant/register', { method: 'POST', body: '{}', headers: { 'content-type': 'text/plain' } })), 400, error('invalid_input'));
  await json(await app(request('/v1/merchant/register', { method: 'POST', body: '{}', headers: { 'content-encoding': 'gzip' } })), 400, error('invalid_input'));
  await json(await app(request('/v1/merchant/collections', { method: 'POST', body: { amount: '-1', requestId: 'bad' } })), 400, error('invalid_input'));
  await json(await app(request('/v1/merchant/session', { method: 'PATCH' })), 404, error('not_found'));
  delete f.ports.factusStatus;
  await json(await app(request('/v1/merchant/factus')), 503, error('unavailable'));
  f.ports.memberships = async () => { throw new Error('sensitive database exception'); };
  await json(await app(request('/v1/merchant/session')), 503, error('unavailable'));
  assert.equal(f.calls.length, 0);
});

test('existing collection attempts return 200, controlled errors do not leak', async () => {
  const f = fixture(); f.ports.createCollection = async () => ({ created: false, collection: { id: 'c', amount: '1', status: 'pending_verification', qr: null, expiresAt: null } });
  const app = createMerchantHttp({ origin, ports: f.ports });
  const body = { amount: '1', requestId: '123e4567-e89b-42d3-a456-426614174000' };
  await json(await app(request('/v1/merchant/collections', { method: 'POST', body })), 200, { id: 'c', amount: '1', status: 'pending_verification', qr: null, expiresAt: null });
  f.ports.createCollection = async () => { throw Object.assign(new Error('secret'), { code: 'conflict' }); };
  await json(await app(request('/v1/merchant/collections', { method: 'POST', body })), 409, error('conflict'));
});
