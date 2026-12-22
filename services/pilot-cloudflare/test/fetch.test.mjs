import test from 'node:test';
import assert from 'node:assert/strict';

import * as module from '../src/fetch.mjs';

test('routes only mounted paths and preserves webhook query', async () => {
  assert.equal(typeof module.createFetchHandler, 'function');
  const seen = [];
  const handler = module.createFetchHandler({ origin: 'https://pilot.example', merchant: async () => new Response('merchant'), factus: async request => { seen.push(request.url); return new Response('factus'); } });
  for (const [path, expected] of [['/v1/merchant/session', 'merchant'], ['/integrations/factus/id/webhook?key=synthetic', 'factus']]) {
    const response = await handler(new Request(`https://pilot.example${path}`));
    assert.equal(response.status, 200); assert.equal(await response.text(), expected);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.deepEqual(seen, ['https://pilot.example/integrations/factus/id/webhook?key=synthetic']);
  assert.equal((await handler(new Request('https://pilot.example/api/auth/session'))).status, 404);
});

test('rejects detectable authority, encoding and framing ambiguity before dispatch', async () => {
  let calls = 0;
  const handler = module.createFetchHandler({ origin: 'https://pilot.example', factus: async () => new Response(), merchant: async () => { calls++; return new Response(); } });
  for (const [url, init, status] of [
    ['https://evil.example/v1/merchant', {}, 400],
    ['https://pilot.example/v1/merchant', { headers: { host: 'evil.example' } }, 400],
    ['https://pilot.example/v1/merchant/%2fsecret', {}, 400],
    ['https://pilot.example/v1/merchant', { method: 'POST', headers: { 'content-encoding': 'gzip' } }, 415],
    ['https://pilot.example/v1/merchant', { method: 'POST', headers: { 'content-length': '1, 1' } }, 400],
    ['https://pilot.example/v1/merchant', { method: 'POST', headers: { 'content-length': '1', 'transfer-encoding': 'chunked' } }, 400],
  ]) {
    const response = await handler(new Request(url, init));
    assert.equal(response.status, status); assert.equal(await response.text(), '{"error":{"code":"invalid_input"}}');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.equal(calls, 0);
});

test('enforces the streamed byte boundary without trusting content length', async () => {
  let calls = 0;
  const handler = module.createFetchHandler({ origin: 'https://pilot.example', factus: async () => new Response(), merchant: async request => { calls++; return new Response(String((await request.arrayBuffer()).byteLength)); } });
  for (const [size, status] of [[16384, 200], [16385, 413]]) {
    const body = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(size)); controller.close(); } });
    const response = await handler(new Request('https://pilot.example/v1/merchant', { method: 'POST', body, duplex: 'half' }));
    assert.equal(response.status, status);
    assert.equal(await response.text(), status === 200 ? '16384' : '{"error":{"code":"invalid_input"}}');
  }
  const oversized = new Request('https://pilot.example/v1/merchant', { method: 'POST', body: 'x'.repeat(16385), headers: { 'content-length': '1' } });
  const rejected = await handler(oversized);
  assert.equal(rejected.status, 413); assert.equal(await rejected.text(), '{"error":{"code":"invalid_input"}}');
  assert.equal(calls, 1);
});

test('declared length must match actual body bytes', async t => {
  for (const [length, expected] of [['1', 400], ['3', 400], ['2', 200]]) {
    await t.test(`declared ${length}`, async () => {
      let calls = 0;
      const handler = module.createFetchHandler({ origin: 'https://pilot.example', factus: async () => new Response(), merchant: async request => { calls++; return new Response(await request.text()); } });
      const response = await handler(new Request('https://pilot.example/v1/merchant/session', { method: 'POST', body: 'ab', headers: { 'content-length': length } }));
      assert.equal(response.status, expected);
      assert.equal(await response.text(), expected === 200 ? 'ab' : '{"error":{"code":"invalid_input"}}');
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(calls, expected === 200 ? 1 : 0);
    });
  }
});

test('stalled request body times out and is cancelled', async t => {
  let calls = 0, cancelled = 0;
  const handler = module.createFetchHandler({ origin: 'https://pilot.example', factus: async () => new Response(), merchant: async () => { calls++; return new Response(); } });
  const body = new ReadableStream({ cancel() { cancelled++; } });
  const request = new Request('https://pilot.example/v1/merchant/session?key=synthetic', { method: 'POST', body, duplex: 'half' });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = handler(request);
  t.mock.timers.tick(30_000);
  const response = await pending;
  assert.equal(response.status, 408);
  assert.equal(await response.text(), '{"error":{"code":"invalid_input"}}');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(cancelled, 1); assert.equal(calls, 0);
});

test('strips forwarding and hop headers, preserves cookies, and sanitizes failures', async () => {
  let observed;
  const handler = module.createFetchHandler({ origin: 'https://pilot.example', factus: async () => { throw Error('synthetic secret'); }, merchant: async request => {
    observed = Object.fromEntries(request.headers);
    const headers = new Headers({ connection: 'x-private', 'x-private': 'no', 'cache-control': 'public' });
    headers.append('set-cookie', 'a=1; Path=/'); headers.append('set-cookie', 'b=2; Path=/');
    return new Response('ok', { headers });
  } });
  const response = await handler(new Request('https://pilot.example/v1/merchant', { headers: { connection: 'X-Private', 'x-private': 'no', forwarded: 'host=evil', 'x-forwarded-host': 'evil', 'x-ordinary': 'yes' } }));
  assert.deepEqual(observed, { 'x-ordinary': 'yes' });
  assert.deepEqual(response.headers.getSetCookie(), ['a=1; Path=/', 'b=2; Path=/']);
  assert.equal(response.headers.get('x-private'), null); assert.equal(response.headers.get('cache-control'), 'no-store');
  const failed = await handler(new Request('https://pilot.example/integrations/factus/id/webhook?key=synthetic'));
  assert.equal(failed.status, 503); assert.equal(await failed.text(), '{"error":{"code":"unavailable"}}');
});
