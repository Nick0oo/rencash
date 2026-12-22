import test from 'node:test';
import assert from 'node:assert/strict';
import { createMerchantHttp } from '../src/http.mjs';

const origin = 'https://merchant.example';
const base = '/v1/merchant/daily-report';
const status = { ownerPhone: '+573001234567', dailyReport: true, verified: false, available: true };
const req = (path, method = 'GET', body, token = 'ok') => new Request(origin + path, {
  method, headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

test('daily report routes require an admin and validate their inputs', async () => {
  let role = 'admin';
  const calls = [];
  const ports = {
    verifySession: async token => token === 'ok' ? { userId: 'u' } : null,
    memberships: async () => [{ id: 'm', role }],
    getDailyReport: async id => { calls.push(['get', id]); return { ...status, secret: 'hidden' }; },
    putDailyReport: async (id, data) => { calls.push(['put', id, data]); return status; },
    requestDailyReportCode: async id => calls.push(['code', id]),
    verifyDailyReportCode: async (id, code) => calls.push(['verify', id, code]),
  };
  const app = createMerchantHttp({ origin, ports });
  assert.equal((await app(req(base, 'GET', undefined, null))).status, 401);
  role = 'seller';
  assert.equal((await app(req(base))).status, 403);
  assert.equal((await app(req(base + '/code', 'POST'))).status, 403);
  role = 'admin';
  const result = await app(req(base));
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), status);
  assert.equal((await app(req(base, 'PUT', { ownerPhone: '+573001234567', dailyReport: true }))).status, 200);
  assert.equal((await app(req(base, 'PUT', { ownerPhone: '3001234567', dailyReport: true }))).status, 400);
  assert.equal((await app(req(base, 'PUT', { ownerPhone: null, dailyReport: true }))).status, 400);
  assert.equal((await app(req(base + '/code', 'POST', {}))).status, 400);
  assert.equal((await app(req(base + '/code', 'POST'))).status, 204);
  assert.equal((await app(req(base + '/verify', 'POST', { code: '12' }))).status, 400);
  assert.equal((await app(req(base + '/verify', 'POST', { code: '012345' }))).status, 204);
  assert.deepEqual(calls, [['get', 'm'], ['put', 'm', { ownerPhone: '+573001234567', dailyReport: true }], ['code', 'm'], ['verify', 'm', '012345']]);
});

test('registration with a report requires an atomic registration port', async () => {
  let regularCalls = 0;
  let input;
  const ports = { register: async () => { regularCalls++; return { merchantId: 'm' }; } };
  const app = createMerchantHttp({ origin, ports, registerEmail: async () => {} });
  const body = { email: 'a@example.test', password: 'password', merchantName: 'Shop', consent: 'ren-tech-v1', ownerPhone: '+573001234567', dailyReport: true };
  assert.equal((await app(req('/v1/merchant/register', 'POST', body, null))).status, 503);
  assert.equal(regularCalls, 0);
  ports.registerWithDailyReport = async value => { input = value; return { merchantId: 'm' }; };
  const response = await app(req('/v1/merchant/register', 'POST', body, null));
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { merchantId: 'm', registry: 'saved' });
  assert.deepEqual(input, { email: body.email, password: body.password, merchantName: body.merchantName, ownerPhone: body.ownerPhone, dailyReport: true });
});
