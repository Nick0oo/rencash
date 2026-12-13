import test from 'node:test';
import assert from 'node:assert/strict';
import { createMerchantHttp } from '../src/http.mjs';
import { createFactusPorts } from '../src/factus-ports.mjs';

const origin = 'https://merchant.example';
const status = { configured: false, connection: 'not_checked', webhook: 'unknown' };
function fixture() {
  const calls = []; let access = { memberships: [{ merchantId: 'merchant-a', role: 'admin', active: true }] }; let record = null;
  const pool = { query: async (sql, params) => { calls.push(['query', sql, params]); return { rows: [{ access }] }; } };
  const repository = { read: async id => { calls.push(['read', id]); return record; }, replace: async (id, version, next) => { calls.push(['replace', id]); record = next; return true; } };
  const vault = { put: async (id, input) => { calls.push(['put', id, input]); return 'private-ref'; }, get: async id => { calls.push(['get', id]); return { email: 'a@example.test', password: 'secret' }; } };
  const provider = { authenticate: async () => { calls.push(['provider']); return 'authenticated'; } };
  const factus = createFactusPorts({ pool, repository, vault, provider });
  const ports = { verifySession: async () => ({ userId: 'verified-user' }), memberships: async () => [{ id: 'merchant-a', role: 'admin' }], ...factus };
  return { calls, ports, repository, setAccess: value => { access = value; }, app: createMerchantHttp({ origin, ports }) };
}
async function req(app, path, method = 'GET', body) {
  const response = await app(new Request(origin + path, { method, headers: { authorization: 'Bearer token', ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }));
  return [response.status, await response.json()];
}
const paths = [['/v1/merchant/factus', 'GET'], ['/v1/merchant/factus/credentials', 'PUT', { email: 'a@example.test', password: 'secret' }], ['/v1/merchant/factus/check', 'POST']];

test('real settings policy uses freshly loaded full grants for each HTTP port', async () => {
  const f = fixture();
  assert.deepEqual(await req(f.app, ...paths[0]), [200, status]);
  assert.deepEqual(f.calls[0], ['query', 'SELECT rencash.load_access($1) AS access', ['verified-user']]);
  assert.deepEqual(await req(f.app, ...paths[1]), [200, { ...status, configured: true }]);
  assert.deepEqual(await req(f.app, ...paths[2]), [200, { configured: true, connection: 'connected', webhook: 'unknown' }]);
  assert.equal(f.calls.filter(x => x[0] === 'query').length, 3);
});

test('revocation, seller and wrong tenant after HTTP gate deny without effects', async () => {
  for (const access of [null, { memberships: [{ merchantId: 'merchant-a', role: 'seller', active: true }] }, { memberships: [{ merchantId: 'merchant-a', role: 'admin', active: false }] }, { memberships: [{ merchantId: 'merchant-b', role: 'admin', active: true }] }, { memberships: [{ merchantId: 'merchant-a', role: 'admin', active: true }, { merchantId: 'merchant-a', role: 'admin', active: true }] }]) {
    for (const path of paths) { const f = fixture(); f.setAccess(access); assert.deepEqual(await req(f.app, ...path), [403, { error: { code: 'forbidden' } }]); assert.deepEqual(f.calls.map(x => x[0]), ['query']); }
  }
});

test('input is bounded and tenant cannot be chosen; failures and projection are sanitized', async () => {
  const f = fixture();
  assert.deepEqual(await req(f.app, '/v1/merchant/factus/credentials', 'PUT', { email: 'a@example.test', password: 'secret', merchantId: 'merchant-b', userId: 'attacker' }), [200, { ...status, configured: true }]);
  assert.deepEqual(f.calls.find(x => x[0] === 'put'), ['put', 'merchant-a', { email: 'a@example.test', password: 'secret' }]);
  for (const body of [{ email: 'bad', password: 'secret' }, { email: 'a@example.test', password: 'x'.repeat(4097) }, { email: 'x'.repeat(255), password: 'secret' }]) {
    const count = f.calls.length;
    assert.deepEqual(await req(f.app, '/v1/merchant/factus/credentials', 'PUT', body), [400, { error: { code: 'invalid_input' } }]);
    assert.deepEqual(f.calls.slice(count).map(x => x[0]), ['query']);
  }
  f.repository.read = async () => { throw new Error('secret db body'); };
  assert.deepEqual(await req(f.app, ...paths[0]), [503, { error: { code: 'unavailable' } }]);
  f.setAccess({ memberships: 'broken' });
  assert.deepEqual(await req(f.app, ...paths[0]), [503, { error: { code: 'unavailable' } }]);
});
