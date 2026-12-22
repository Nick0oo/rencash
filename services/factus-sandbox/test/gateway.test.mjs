import test from 'node:test';
import assert from 'node:assert/strict';
import { createFactusAuthenticator, createFactusSandboxGateway } from '../src/gateway.mjs';

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';
const record = { reference_code: 'order/1', amount: '1000.00', status: 'ready', qr: png, qr_expires_at: null, collected_at: null };
const response = (status, body, extra = {}) => new Response(JSON.stringify(body), { status, ...extra });
const success = (data = record, status = 201) => response(status, { status: 'success', data });
const args = { token: 'secret-token', referenceCode: 'order/1', amount: '1000.00', expiration: 30 };

test('concurrent operations share a bearer until Factus rejects it, without replaying the charge', async () => {
  let logins = 0, posts = 0;
  const credentials = { email: 'user@example.test', password: 'fake' };
  const gateway = createFactusSandboxGateway({ fetch: async url => {
    if (url.endsWith('/auth')) return response(200, { token: 'test-' + ++logins });
    posts++;
    return response(401, {});
  }});
  assert.deepEqual(await Promise.all([gateway.authenticate(credentials), gateway.authenticate(credentials)]), ['test-1','test-1']);
  assert.equal(await gateway.authenticate(credentials),'test-1');
  await assert.rejects(gateway.createCollection({...args, token:'test-1'}));
  assert.equal(posts,1);
  assert.equal(await gateway.authenticate(credentials),'test-2');
});

test('only explicit authentication rejection marks Factus credentials as failed', async () => {
  const input = { environment: 'sandbox', credentials: { email: 'test@example.test', password: 'fake-password' } };
  for (const status of [401, 422, 429, 500, 503, 302, 200]) {
    const auth = createFactusAuthenticator(createFactusSandboxGateway({ fetch: async () => response(status, {}) }));
    if ([401, 422].includes(status)) assert.equal(await auth.authenticate(input), 'failed');
    else await assert.rejects(auth.authenticate(input), { message: 'Factus Sandbox request failed' });
  }
});

test('authentication and collection requests use fixed origin, explicit no redirects and exact provider QR', async () => {
  const calls = [];
  const gateway = createFactusSandboxGateway({ fetch: async (url, init) => {
    calls.push({ url, init });
    return calls.length === 1 ? response(200, { token: 'secret-token' }) : success();
  } });
  assert.equal(await gateway.authenticate({ email: 'a@example.test', password: 'secret-password' }), 'secret-token');
  assert.deepEqual(await gateway.createCollection(args), record);
  assert.equal(calls[0].url, 'https://pay-api-sandbox.factus.com.co/auth');
  assert.deepEqual(JSON.parse(calls[0].init.body), { email: 'a@example.test', password: 'secret-password' });
  assert.equal(calls[1].url, 'https://pay-api-sandbox.factus.com.co/v1/collections');
  assert.deepEqual(JSON.parse(calls[1].init.body), { reference_code: 'order/1', amount: '1000.00', expiration: '30' });
  assert.equal(calls[1].init.headers.Authorization, 'Bearer secret-token');
  assert.ok(calls.every(({ init }) => init.redirect === 'error' && init.signal instanceof AbortSignal));
});

test('existing collections and read use encoded reference and preserve provider data', async () => {
  const calls = [];
  const gateway = createFactusSandboxGateway({ fetch: async (url, init) => { calls.push({ url, init }); return success(record, 200); } });
  assert.deepEqual(await gateway.createCollection(args), record);
  assert.deepEqual(await gateway.getCollection({ token: args.token, referenceCode: args.referenceCode }), record);
  assert.equal(calls[1].url, 'https://pay-api-sandbox.factus.com.co/v1/collections/order%2F1');
  assert.equal(calls[1].init.method, 'GET');
});

test('rejects provider mismatches, malformed QR, unsupported state and redirects without fallback', async () => {
  const responses = [success({ ...record, reference_code: 'other' }), success({ ...record, amount: '1001' }), success({ ...record, status: 'pending' }), success({ ...record, qr: null }), success({ ...record, qr: 'data:image/png;base64,AAAA' }), response(302, { token: 'fake' })];
  let calls = 0;
  const gateway = createFactusSandboxGateway({ fetch: async () => { calls++; return responses.shift(); } });
  for (let i = 0; i < 5; i++) await assert.rejects(gateway.createCollection(args));
  await assert.rejects(gateway.authenticate({ email: 'a@example.test', password: 'pw' }));
  assert.equal(calls, 6);
});

test('rejects truncated PNGs and damaged chunks without making a replacement QR', async () => {
  const prefix = 'data:image/png;base64,';
  const bytes = Buffer.from(png.slice(prefix.length), 'base64');
  const damaged = Buffer.from(bytes);
  damaged[44] ^= 1;
  for (const invalid of [bytes.subarray(0, 8), bytes.subarray(0, -12), damaged]) {
    const gateway = createFactusSandboxGateway({ fetch: async () => success({ ...record, qr: prefix + invalid.toString('base64') }) });
    await assert.rejects(gateway.createCollection(args), { message: 'Factus Sandbox request failed' });
  }
});

test('ambiguous POST failure is not retried and errors never expose secrets or provider bodies', async () => {
  let calls = 0;
  const gateway = createFactusSandboxGateway({ fetch: async () => { calls++; throw new Error('secret-token secret-password'); } });
  for (const operation of [() => gateway.createCollection(args), () => gateway.authenticate({ email: 'a@example.test', password: 'secret-password' })]) {
    await assert.rejects(operation(), error => !/secret-token|secret-password/.test(String(error)));
  }
  assert.equal(calls, 2);
  const bad = createFactusSandboxGateway({ fetch: async () => response(401, { error: 'secret-password secret-token' }) });
  await assert.rejects(bad.authenticate({ email: 'a@example.test', password: 'secret-password' }), error => !/secret-token|secret-password/.test(String(error)));
});

test('input bounds fail before fetch and paid records may omit QR', async () => {
  let calls = 0;
  const gateway = createFactusSandboxGateway({ fetch: async () => { calls++; return success({ ...record, status: 'paid', qr: null }, 200); } });
  for (const change of [{ amount: '999.99' }, { amount: '12100000.01' }, { amount: '1000.001' }, { referenceCode: 'x'.repeat(101) }, { expiration: 0 }]) await assert.rejects(gateway.createCollection({ ...args, ...change }));
  assert.equal(calls, 0);
  assert.equal((await gateway.getCollection({ token: args.token, referenceCode: args.referenceCode })).status, 'paid');
});

test('rejects oversized responses', async () => {
  const gateway = createFactusSandboxGateway({ fetch: async () => new Response('x'.repeat(262145), { status: 200 }) });
  await assert.rejects(gateway.authenticate({ email: 'a@example.test', password: 'pw' }));
});
