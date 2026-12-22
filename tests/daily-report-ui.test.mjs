import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '../components/merchant-pilot/api.ts';
import { normalizeColombianMobile } from '../components/merchant-pilot/phone.ts';
import { createMerchantHttp, registerCommunityEmail } from '../services/pilot-merchant-http/src/http.mjs';

const origin = 'https://merchant.example.test';
const ownerPhone = '+573001234567';

test('normaliza los formatos habituales de un celular colombiano', () => {
  for (const input of [
    '3001234567',
    '300 123 4567',
    '  (300) 123-4567 ',
    '+57 (300) 123.4567',
    '57 3001234567',
    '0057 300 1234567',
    '+57\u00a0300\u202f123\u202f4567',
  ]) assert.equal(normalizeColombianMobile(input), ownerPhone);

  for (const input of [
    '',
    '6011234567',
    '+57 601 1234567',
    '+1 3051234567',
    '+3001234567',
    '300123456',
    '30012345678',
    '3001234567 x123',
    'tel:+573001234567',
    '+57+573001234567',
  ]) assert.equal(normalizeColombianMobile(input), null);
});

test('el cliente registra el celular en Pro y el registro central recibe solo correo y consentimiento', async () => {
  const accounts = [];
  const registry = [];
  const app = createMerchantHttp({
    origin,
    ports: {
      register: async (input) => { accounts.push(input); return { merchantId: 'm' }; },
      registerWithDailyReport: async (input) => { accounts.push(input); return { merchantId: 'm' }; },
    },
    registerEmail: (email) => registerCommunityEmail(email, async (_url, init) => {
      registry.push(JSON.parse(init.body));
      return new Response(null, { status: 204 });
    }),
  });
  const api = createClient(origin, (url, init) => app(new Request(url, init)));
  const account = { email: 'DUEÑO@example.test', merchantName: 'Negocio', password: 'test-password' };
  const consent = 'ren-tech-v1';
  for (const preferences of [{}, { ownerPhone, dailyReport: false }, { ownerPhone, dailyReport: true }]) {
    assert.deepEqual(await api.register({ ...account, consent, ...preferences }), { merchantId: 'm', registry: 'saved' });
    assert.deepEqual(accounts.at(-1), { ...account, ...preferences });
    assert.deepEqual(registry.at(-1), { email: account.email.toLowerCase(), consent });
  }
  assert.equal(registry.length, 3);
});

test('las operaciones del reporte usan los métodos, cuerpos y respuestas del servicio', async () => {
  const requests = [];
  const initial = { ownerPhone: null, dailyReport: false, verified: false, available: true };
  let report = initial;
  const app = createMerchantHttp({
    origin,
    ports: {
      verifySession: async (token) => token === 'test-token' ? { userId: 'owner' } : null,
      memberships: async () => [{ id: 'm', role: 'admin' }],
      getDailyReport: async () => report,
      putDailyReport: async (_merchant, preference) => (report = { ...report, ...preference }),
      requestDailyReportCode: async () => {},
      verifyDailyReportCode: async (_merchant, code) => {
        assert.equal(code, '012345');
        report = { ...report, verified: true };
      },
    },
  });
  const api = createClient(origin, (url, init) => {
    assert.equal(new URL(url).origin, origin);
    assert.equal(init.headers.Authorization, 'Bearer test-token');
    requests.push([init.method, new URL(url).pathname, init.body && JSON.parse(init.body)]);
    return app(new Request(url, init));
  });
  const token = 'test-token';
  const enabled = { ownerPhone, dailyReport: true };
  const disabled = { ownerPhone, dailyReport: false };
  assert.deepEqual(await api.getDailyReport(token), initial);
  assert.deepEqual(await api.putDailyReport(token, enabled), { ...initial, ...enabled });
  assert.equal(await api.requestDailyReportCode(token), undefined);
  assert.equal(await api.verifyDailyReportCode(token, '012345'), undefined);
  assert.deepEqual(await api.getDailyReport(token), { ...initial, ...enabled, verified: true });
  report = { ...report, available: false };
  assert.deepEqual(await api.putDailyReport(token, disabled), { ...disabled, verified: true, available: false });

  const path = '/v1/merchant/daily-report';
  assert.deepEqual(requests, [
    ['GET', path, undefined],
    ['PUT', path, enabled],
    ['POST', path + '/code', undefined],
    ['POST', path + '/verify', { code: '012345' }],
    ['GET', path, undefined],
    ['PUT', path, disabled],
  ]);
});

test('el cliente conserva el estado HTTP de los fallos sin mostrar datos del proveedor', async () => {
  for (const [status, code, message] of [
    [503, 'unavailable', 'Servicio no disponible. Intenta de nuevo.'],
    [429, 'rate_limited', 'Demasiados intentos. Espera unos minutos y vuelve a intentar.'],
  ]) {
    const api = createClient(origin, async () =>
      Response.json({ error: { code, message: ownerPhone } }, { status }),
    );
    await assert.rejects(api.requestDailyReportCode('test-token'), { status, message });
  }
});
