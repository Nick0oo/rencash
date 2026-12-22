import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { createIngressServer, createLoopbackServer } from '../src/loopback.mjs';

async function invoke(server, { url = '/v1/merchant/factus', remote = '127.0.0.1', method = 'GET', headers = [], body } = {}) {
  const req = new PassThrough();
  req.url = url; req.method = method; req.rawHeaders = headers; req.socket = { remoteAddress: remote };
  const chunks = [], values = new Map();
  const res = new Writable({ write(chunk, encoding, done) { chunks.push(Buffer.from(chunk)); done(); } });
  res.setHeader = (key, value) => values.set(key, value);
  res.writeHead = (status, headers) => { res.statusCode = status; for (const [key, value] of Object.entries(headers)) res.setHeader(key, value); };
  const complete = new Promise((resolve, reject) => { res.on('finish', resolve); res.on('error', reject); });
  server.emit('request', req, res); req.end(body);
  await complete;
  return { status: res.statusCode, headers: values, body: Buffer.concat(chunks).toString() };
}

test('loopback ingress pins HTTPS authority, strips client forwarding and preserves cookies', async () => {
  let seen;
  const server = createLoopbackServer({ origin: 'https://pilot.example', fetch: async request => {
    seen = { url: request.url, forwarded: request.headers.get('x-forwarded-host'), host: request.headers.get('host'), body: await request.text() };
    const headers = new Headers(); headers.append('set-cookie', 'a=1; Secure'); headers.append('set-cookie', 'b=2; Secure');
    return new Response('done', { headers });
  } });
  const result = await invoke(server, { method: 'POST', headers: ['Host', 'localhost:8788', 'X-Forwarded-Host', 'evil.example'], body: 'input' });
  assert.equal(result.status, 200); assert.equal(result.body, 'done');
  assert.deepEqual(seen, { url: 'https://pilot.example/v1/merchant/factus', forwarded: null, host: null, body: 'input' });
  assert.deepEqual(result.headers.get('set-cookie'), ['a=1; Secure', 'b=2; Secure']);
});

test('loopback ingress rejects remote callers and ambiguous paths before dispatch', async () => {
  const server = createLoopbackServer({ origin: 'https://pilot.example', fetch: async () => { throw new Error('must not dispatch'); } });
  for (const options of [{ remote: '192.0.2.1' }, { url: '//evil.example/x' }, { url: '/other/../v1/merchant' }, { url: '/v1%2fmerchant' }]) assert.equal((await invoke(server, options)).status, 400);
  assert.deepEqual(JSON.parse((await invoke(server, { url: '/healthz' })).body), { status: 'ok' });
  assert.throws(() => createLoopbackServer({ origin: 'http://pilot.example', fetch() {} }), /configuration/);
});

test('public ingress accepts platform traffic with a fixed HTTPS origin', async () => {
  const server = createIngressServer({ origin: 'https://pilot.example', allowRemote: true, fetch: request => {
    assert.equal(request.headers.get('x-forwarded-host'), null);
    return new Response(request.url);
  } });
  const remote = '192.0.2.1';
  const headers = ['Host', 'untrusted.example', 'X-Forwarded-Host', 'untrusted.example'];
  const result = await invoke(server, { remote, headers });
  assert.equal(result.status, 200);
  assert.equal(result.body, 'https://pilot.example/v1/merchant/factus');
  assert.equal((await invoke(server, { remote, url: '//untrusted.example/x' })).status, 400);
});
