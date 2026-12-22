import test from 'node:test';
import assert from 'node:assert/strict';
import { createDailyReportService } from '../src/service.mjs';
import { createMerchantHttp } from '../../pilot-merchant-http/src/http.mjs';

const env = { KAPSO_API_KEY: 'fixture-key', KAPSO_PHONE_NUMBER_ID: '123', KAPSO_OTP_TEMPLATE: 'verify_code',
  KAPSO_REPORT_TEMPLATE: 'daily_summary', KAPSO_LANGUAGE: 'es_CO', VAULT_KEY_HEX: 'ab'.repeat(32) };
const initial = () => ({ ownerPhone: null, dailyReport: false, verified: false, version: 0, codeHash: null, codeExpires: 0, attempts: 0, sentAt: 0 });
const fixture = () => {
  let time = Date.parse('2026-12-21T13:00:00Z');
  const states = new Map(), claims = new Map(), calls = [], limits = new Map();
  let rows = [];
  const store = {
    async read(id) { return { ...(states.get(id) || initial()) }; },
    async write(id, version, next) {
      const current = states.get(id) || initial();
      if (version !== current.version) return false;
      assert.equal('version' in next, false);
      states.set(id, { ...next, version: version + 1 }); return true;
    },
    async limit(phone, time) {
      const previous = (limits.get(phone) || []).filter(t => t > time - 3_600_000);
      if (previous.length >= 3) return false;
      limits.set(phone, [...previous, time]); return true;
    },
    async due(day, limit) { return rows.filter(row => !claims.has(`${day}:${row.merchantId}`)).slice(0, limit); },
    async claim(id, day, phone) {
      const s = await store.read(id), key = `${day}:${id}`;
      if (claims.has(key) || !s.dailyReport || !s.verified || s.ownerPhone !== phone) return false;
      claims.set(key, 'reserved'); return true;
    },
    async finish(id, day, status) { claims.set(`${day}:${id}`, status); },
  };
  let reply = async () => new Response('{}', { status: 200 });
  const transport = async (url, opts) => { calls.push({ url, opts, body: JSON.parse(opts.body) }); return reply(); };
  return { states, claims, calls, store, setRows: value => { rows = value; }, advance: ms => { time += ms; },
    setReply: value => { reply = value; }, service: createDailyReportService({ store, env, transport, now: () => time }) };
};
const phone = '+573001234567';
const setup = async f => f.service.putDailyReport('m', { ownerPhone: phone, dailyReport: true });
const codeSent = f => f.calls.at(-1).body.template.components[0].parameters[0].text;
const rejects = (promise, code) => assert.rejects(promise, error => error.code === code);

test('optional configuration, validation, and verification lifecycle', async () => {
  const f = fixture();
  const offline = createDailyReportService({ store: f.store, env: {} });
  assert.deepEqual(await offline.getDailyReport('m'), { ownerPhone: null, dailyReport: false, verified: false, available: false });
  await rejects(offline.putDailyReport('m', { ownerPhone: null, dailyReport: true }), 'invalid_input');
  assert.equal((await setup(f)).verified, false);
  await rejects(offline.requestDailyReportCode('m'), 'unavailable');
  await f.service.requestDailyReportCode('m');
  const body = f.calls[0].body, code = codeSent(f), state = await f.store.read('m');
  assert.match(code, /^\d{6}$/);
  assert.equal(body.to, phone.slice(1));
  assert.equal(body.template.components[1].parameters[0].text, code);
  assert.equal(f.calls[0].url, 'https://api.kapso.ai/meta/whatsapp/v24.0/123/messages');
  assert.equal(f.calls[0].opts.headers['X-API-Key'], env.KAPSO_API_KEY);
  assert.match(state.codeHash, /^[a-f0-9]{64}$/);
  assert.notEqual(state.codeHash, code);
  await rejects(f.service.requestDailyReportCode('m'), 'rate_limited');
  await rejects(f.service.verifyDailyReportCode('m', code === '000000' ? '000001' : '000000'), 'invalid_input');
  assert.equal((await f.store.read('m')).attempts, 1);
  await f.service.verifyDailyReportCode('m', code);
  assert.equal((await f.service.getDailyReport('m')).verified, true);
  await rejects(f.service.verifyDailyReportCode('m', code), 'conflict');
  await f.service.putDailyReport('m', { ownerPhone: '+573009876543', dailyReport: true });
  assert.equal((await f.store.read('m')).verified, false);
});

test('one server sender verifies both owners and sends each only their own daily figures', async () => {
  const f = fixture();
  const rows = [
    { merchantId: 'bakery', ownerPhone: phone, count: 3, amount: '42500.00' },
    { merchantId: 'cafe', ownerPhone: '+573009876543', count: 1, amount: '8900.00' },
  ];
  for (const { merchantId, ownerPhone } of rows) {
    const settings = { ownerPhone, dailyReport: true };
    await rejects(f.service.putDailyReport(merchantId, { ...settings, KAPSO_PHONE_NUMBER_ID: '456' }), 'invalid_input');
    await f.service.putDailyReport(merchantId, settings);
    await f.service.requestDailyReportCode(merchantId);
    await f.service.verifyDailyReportCode(merchantId, codeSent(f));
  }
  f.setRows(rows);
  assert.deepEqual(await f.service.sendDue(), { day: '2026-12-20', sent: 2, review: 0 });
  assert.equal(f.calls.length, 4);
  for (const { url, body } of f.calls) {
    assert.equal(url, 'https://api.kapso.ai/meta/whatsapp/v24.0/123/messages');
    assert.equal(body.template.language.code, env.KAPSO_LANGUAGE);
  }
  for (const { ownerPhone, count, amount } of rows) {
    const deliveries = f.calls.filter(call => call.body.to === ownerPhone.slice(1));
    assert.deepEqual(deliveries.map(call => call.body.template.name), [env.KAPSO_OTP_TEMPLATE, env.KAPSO_REPORT_TEMPLATE]);
    const params = deliveries[1].body.template.components[0].parameters;
    assert.deepEqual(params.map(p => p.text), ['2026-12-20', String(count), amount]);
  }
});

test('expiry, maximum attempts, disable and global phone limit', async () => {
  const f = fixture(); await setup(f); await f.service.requestDailyReportCode('m');
  const code = codeSent(f), wrong = code === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) await rejects(f.service.verifyDailyReportCode('m', wrong), 'invalid_input');
  await rejects(f.service.verifyDailyReportCode('m', code), 'conflict');
  f.advance(60_000); await f.service.requestDailyReportCode('m');
  const nextCode = codeSent(f); f.advance(600_000);
  await rejects(f.service.verifyDailyReportCode('m', nextCode), 'conflict');
  await f.service.requestDailyReportCode('m');
  await f.service.putDailyReport('m', { ownerPhone: phone, dailyReport: false });
  await rejects(f.service.verifyDailyReportCode('m', codeSent(f)), 'conflict');
  await f.service.putDailyReport('other', { ownerPhone: phone, dailyReport: true });
  await rejects(f.service.requestDailyReportCode('other'), 'rate_limited');
  f.advance(3_600_000); await f.service.requestDailyReportCode('other');
});

test('concurrent OTP requests and attempts use CAS without duplicate sends or lost updates', async () => {
  const f = fixture(); await setup(f);
  const results = await Promise.allSettled([f.service.requestDailyReportCode('m'), f.service.requestDailyReportCode('m')]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(f.calls.length, 1);
  const code = codeSent(f), wrong = code === '000000' ? '000001' : '000000';
  await Promise.allSettled([f.service.verifyDailyReportCode('m', wrong), f.service.verifyDailyReportCode('m', wrong)]);
  assert.equal((await f.store.read('m')).attempts, 2);
});

test('uncertain OTP sends retain cooldown and no automatic retry', async () => {
  const f = fixture(); await setup(f);
  f.setReply(async () => { throw new Error('synthetic transport failure'); });
  await rejects(f.service.requestDailyReportCode('m'), 'unavailable');
  await rejects(f.service.requestDailyReportCode('m'), 'rate_limited');
  assert.equal(f.calls.length, 1);
});

test('daily summaries use yesterday in Colombia, reserve once, and mark uncertain sends for review', async () => {
  const f = fixture();
  f.states.set('m', { ...initial(), ownerPhone: phone, dailyReport: true, verified: true });
  f.states.set('other', { ...initial(), ownerPhone: '+573009876543', dailyReport: true, verified: true });
  f.setRows([{ merchantId: 'm', ownerPhone: phone, count: 0, amount: '0.00' },
    { merchantId: 'other', ownerPhone: '+573009876543', count: 2, amount: '12345678901234567890.05' }]);
  let n = 0; f.setReply(async () => { if (++n === 2) throw Error('unknown'); return new Response('{}', { status: 200 }); });
  assert.deepEqual(await f.service.sendDue(), { day: '2026-12-20', sent: 1, review: 1 });
  assert.equal(f.claims.get('2026-12-20:m'), 'sent');
  assert.equal(f.claims.get('2026-12-20:other'), 'review');
  assert.deepEqual(f.calls[0].body.template.components[0].parameters.map(p => p.text), ['2026-12-20', '0', '0.00']);
  assert.equal(f.calls[1].body.template.components[0].parameters[2].text, '12345678901234567890.05');
  assert.deepEqual(await f.service.sendDue(), { day: '2026-12-20', sent: 0, review: 0 });
  assert.equal(f.calls.length, 2);
});

test('stale recipients and overlapping cron invocations never send twice', async () => {
  const f = fixture();
  f.states.set('m', { ...initial(), ownerPhone: phone, dailyReport: true, verified: true });
  f.setRows([{ merchantId: 'm', ownerPhone: '+573009876543', count: 1, amount: '1.00' }]);
  await f.service.sendDue(); assert.equal(f.calls.length, 0);
  f.setRows([{ merchantId: 'm', ownerPhone: phone, count: 1, amount: '1.00' }]);
  await Promise.all([f.service.sendDue(), f.service.sendDue()]); assert.equal(f.calls.length, 1);
});

test('service connects to the actual HTTP port names', async () => {
  const f = fixture();
  const app = createMerchantHttp({ origin: 'https://merchant.example', ports: { ...f.service,
    verifySession: async () => ({ userId: 'u' }), memberships: async () => [{ id: 'm', role: 'admin' }] } });
  const headers = { authorization: 'Bearer fixture', 'content-type': 'application/json' };
  let r = await app(new Request('https://merchant.example/v1/merchant/daily-report', { method: 'PUT', headers,
    body: JSON.stringify({ ownerPhone: phone, dailyReport: true }) }));
  assert.equal(r.status, 200);
  r = await app(new Request('https://merchant.example/v1/merchant/daily-report/code', { method: 'POST', headers }));
  assert.equal(r.status, 204);
  r = await app(new Request('https://merchant.example/v1/merchant/daily-report/verify', { method: 'POST', headers,
    body: JSON.stringify({ code: codeSent(f) }) }));
  assert.equal(r.status, 204);
});

test('reports process multiple batches and reject provider errors without retry', async () => {
  const f = fixture(); const rows = [];
  for (let i = 0; i < 105; i++) {
    const merchantId = `shop-${i}`;
    f.states.set(merchantId, { ...initial(), ownerPhone: phone, dailyReport: true, verified: true });
    rows.push({ merchantId, ownerPhone: phone, count: 1, amount: '1.00' });
  }
  f.setRows(rows);
  f.setReply(async () => new Response(null, { status: 503 }));
  assert.deepEqual(await f.service.sendDue(), { day: '2026-12-20', sent: 0, review: 105 });
  assert.equal(f.calls.length, 105);
  assert.equal((await f.service.sendDue()).review, 0);
  assert.equal(f.calls.length, 105);
});

test('date selection uses Colombia local date on both sides of midnight', async () => {
  const f = fixture();
  f.advance(Date.parse('2027-01-01T04:59:59Z') - Date.parse('2026-12-21T13:00:00Z'));
  assert.equal((await f.service.sendDue()).day, '2026-12-30');
  f.advance(1000);
  assert.equal((await f.service.sendDue()).day, '2026-12-31');
});

test('phone changes and disabling invalidate pending challenges', async () => {
  const f = fixture(); await setup(f); await f.service.requestDailyReportCode('m');
  const first = codeSent(f);
  await f.service.putDailyReport('m', { ownerPhone: '+573009876543', dailyReport: true });
  await rejects(f.service.verifyDailyReportCode('m', first), 'conflict');
  await f.service.requestDailyReportCode('m'); const second = codeSent(f);
  await f.service.putDailyReport('m', { ownerPhone: '+573009876543', dailyReport: false });
  await f.service.putDailyReport('m', { ownerPhone: '+573009876543', dailyReport: true });
  await rejects(f.service.verifyDailyReportCode('m', second), 'conflict');
});
