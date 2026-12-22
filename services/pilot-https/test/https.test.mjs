import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { createHttpsHandler, createPilotHttpsServer } from '../src/https.mjs';

function exchange(handler, { url = '/v1/merchant/session', method = 'GET', headers = { host: 'pilot.example' }, rawHeaders = Object.entries(headers).flat(), body = '', encrypted = true } = {}) {
  const req = Readable.from([Buffer.from(body)]);
  Object.assign(req, { url, method, headers, rawHeaders, socket: { encrypted } });
  const chunks = [];
  const res = new Writable({ write(chunk, _encoding, done) { chunks.push(chunk); done(); } });
  res.setHeader = (name, value) => { res.headers[name.toLowerCase()] = value; };
  res.headers = {};
  res.writeHead = (status, headers = {}) => { res.statusCode = status; for (const [name, value] of Object.entries(headers)) res.setHeader(name, value); return res; };
  const finished = new Promise((resolve, reject) => { res.on('finish', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() })); res.on('error', reject); });
  handler(req, res);
  return finished;
}
const make = (overrides = {}) => createHttpsHandler({ origin: 'https://pilot.example', merchant: async () => new Response('merchant'), factus: async () => new Response('factus'), ...overrides });

test('validates canonical origin and does not listen when creating a TLS server', () => {
  assert.throws(() => make({ origin: 'http://pilot.example' }));
  assert.throws(() => make({ origin: 'https://pilot.example/path' }));
  const server = createPilotHttpsServer({ origin: 'https://pilot.example', tls: {}, merchant: async () => new Response(), factus: async () => new Response() });
  assert.equal(server.listening, false);
});

test('routes only mounted paths, preserving callback query internally', async () => {
  let seen;
  const handler = make({ factus: async request => { seen = request.url; return new Response('ok'); } });
  assert.equal((await exchange(handler)).body, 'merchant');
  assert.equal((await exchange(handler, { url: '/integrations/factus/id/webhook?key=secret', method: 'POST' })).body, 'ok');
  assert.equal(seen, 'https://pilot.example/integrations/factus/id/webhook?key=secret');
  assert.equal((await exchange(handler, { url: '/api/auth/session' })).status, 404);
  assert.equal((await exchange(handler, { url: '/v1/merchantish' })).status, 404);
});

test('rejects wrong authority, insecure socket and ambiguous request targets; ignores forwarded headers', async () => {
  const handler = make();
  for (const options of [{ headers: { host: 'evil.example' } }, { encrypted: false }, { url: 'https://pilot.example/v1/merchant' }, { url: '//evil.example/v1/merchant' }, { url: '/v1/merchant\\session' }]) assert.equal((await exchange(handler, options)).status, 400);
  let forwarded;
  const check = make({ merchant: async request => { forwarded = request.headers.get('x-forwarded-host'); return new Response(request.url); } });
  assert.equal((await exchange(check, { headers: { host: 'pilot.example', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'http' } })).body, 'https://pilot.example/v1/merchant/session');
  assert.equal(forwarded, null);
});

test('removes all Connection-nominated fields case-insensitively and retains ordinary headers', async () => {
  let observed;
  const handler = make({ merchant: async request => {
    observed = Object.fromEntries(request.headers);
    return new Response(request.url);
  } });
  const headers = { host: 'pilot.example', connection: 'X-First,\tX-Second, x-ThIrD', 'x-first': 'one', 'x-second': 'two', 'x-third': 'three', 'x-fourth': 'four', 'x-ordinary': 'retained', 'x-forwarded-host': 'evil.example' };
  const rawHeaders = ['Host', 'pilot.example', 'Connection', 'X-First,\tX-Second', 'cOnNeCtIoN', ' x-ThIrD, X-Fourth ', 'X-First', 'one', 'X-Second', 'two', 'X-Third', 'three', 'X-Fourth', 'four', 'X-Ordinary', 'retained', 'X-Forwarded-Host', 'evil.example'];
  const response = await exchange(handler, { headers, rawHeaders });
  assert.equal(response.status, 200);
  assert.equal(response.body, 'https://pilot.example/v1/merchant/session');
  assert.deepEqual(observed, { 'x-ordinary': 'retained' });
  assert.equal((await exchange(handler, { headers: { ...headers, host: 'evil.example' }, rawHeaders: ['Host', 'evil.example', 'Connection', 'host'] })).status, 400);
});

test('bounds request bodies and rejects methods and encodings before calling handlers', async () => {
  let calls = 0;
  const handler = make({ merchant: async () => { calls++; return new Response('ok'); } });
  assert.equal((await exchange(handler, { method: 'TRACE' })).status, 405);
  assert.equal((await exchange(handler, { method: 'POST', headers: { host: 'pilot.example', 'content-encoding': 'gzip' } })).status, 415);
  assert.equal((await exchange(handler, { method: 'POST', body: 'x'.repeat(16385) })).status, 413);
  assert.equal((await exchange(handler, { method: 'POST', headers: { host: 'pilot.example', 'content-length': '16385' } })).status, 413);
  assert.equal(calls, 0);
  assert.equal((await exchange(handler, { method: 'POST', body: 'x'.repeat(16384) })).status, 200);
  assert.equal((await exchange(handler, { method: 'POST', headers: { host: 'pilot.example', 'transfer-encoding': 'chunked' }, body: 'x'.repeat(16385) })).status, 413);
  assert.equal(calls, 1);
});

test('preserves separate cookies, normalizes 204 and sanitizes exceptions', async () => {
  const cookies = make({ merchant: async () => { const h = new Headers(); h.append('set-cookie', 'a=1; Path=/'); h.append('set-cookie', 'b=2; Path=/'); return new Response('hello', { headers: h }); } });
  const response = await exchange(cookies, { url: '/v1/merchant' });
  assert.deepEqual(response.headers['set-cookie'], ['a=1; Path=/', 'b=2; Path=/']);
  assert.equal(response.headers['cache-control'], 'no-store');
  const empty = await exchange(make({ merchant: async () => new Response(null, { status: 204 }) }));
  assert.equal(empty.status, 204); assert.equal(empty.body, '');
  const failed = await exchange(make({ merchant: async () => { throw Error('secret callback key'); } }));
  assert.equal(failed.status, 503); assert.equal(failed.body, '{"error":{"code":"unavailable"}}'); assert.equal(failed.headers['cache-control'], 'no-store');
});
