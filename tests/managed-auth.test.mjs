import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createManagedAuth } from '../server/managed-auth.ts';

const origin = 'https://auth.example.test';
const publishableKey = 'public-test-key';

test('sign-in sends the password grant only to the configured identity provider', async () => {
  const calls = [];
  const auth = createManagedAuth({ origin, publishableKey, transport: async (url, init) => {
    calls.push([url.href, init.method, init.headers, init.body, init.redirect, init.cache]);
    return Response.json({ access_token: 'issued-test-token', expires_in: 3600, token_type: 'bearer', refresh_token: 'not-returned' });
  } });
  assert.deepEqual(await auth.signIn('  seller@example.test ', 'fake-password'), {
    status: 'signed_in', accessToken: 'issued-test-token', expiresIn: 3600,
  });
  assert.deepEqual(calls, [[
    `${origin}/auth/v1/token?grant_type=password`, 'POST',
    { Accept: 'application/json', apikey: publishableKey, 'Content-Type': 'application/json' },
    JSON.stringify({ email: 'seller@example.test', password: 'fake-password' }), 'error', 'no-store',
  ]]);
});

test('sign-in returns a generic result for invalid or unconfirmed credentials', async () => {
  for (const code of ['invalid_credentials', 'email_not_confirmed']) {
    const auth = createManagedAuth({ origin, publishableKey, transport: async () =>
      Response.json({ error_code: code, msg: 'private provider detail' }, { status: 400 }) });
    assert.deepEqual(await auth.signIn('seller@example.test', 'fake-password'), { status: 'invalid_credentials' });
  }
});

test('identity is resolved remotely and provider role metadata is not returned', async () => {
  const calls = [];
  const auth = createManagedAuth({ origin, publishableKey, transport: async (url, init) => {
    calls.push([url.href, init.method, init.headers, init.body]);
    return Response.json({ id: 'user-a', user_metadata: { role: 'admin' } });
  } });
  assert.deepEqual(await auth.verifyIdentity('issued-test-token'), { status: 'verified', userId: 'user-a' });
  assert.deepEqual(calls, [[`${origin}/auth/v1/user`, 'GET', {
    Accept: 'application/json', apikey: publishableKey, Authorization: 'Bearer issued-test-token',
  }, undefined]]);
});

test('empty and malformed access tokens never contact the provider; denied tokens are unauthenticated', async () => {
  let requests = 0;
  const auth = createManagedAuth({ origin, publishableKey, transport: async () => {
    requests++;
    return new Response('', { status: 401 });
  } });
  for (const token of ['', 'two tokens', 'line\r\nbreak']) {
    assert.deepEqual(await auth.verifyIdentity(token), { status: 'unauthenticated' });
  }
  assert.equal(requests, 0);
  assert.deepEqual(await auth.verifyIdentity('expired-token'), { status: 'unauthenticated' });
  assert.equal(requests, 1);
});

test('network failures and malformed provider responses do not grant access or disclose details', async () => {
  for (const transport of [
    async () => { throw new Error('sensitive network diagnostic'); },
    async () => Response.json({ access_token: 'bad expiry', expires_in: 0 }),
    async () => Response.json({ error_code: { toString: null } }, { status: 400 }),
    async () => new Response('invalid JSON'),
  ]) {
    const auth = createManagedAuth({ origin, publishableKey, transport });
    assert.deepEqual(await auth.signIn('seller@example.test', 'fake-password'), { status: 'unavailable' });
    assert.deepEqual(await auth.verifyIdentity('issued-test-token'), { status: 'unavailable' });
  }
});

test('invalid transport origins and public keys are rejected before any request', () => {
  for (const invalid of ['http://auth.example.test', 'https://user@auth.example.test', `${origin}/nested`]) {
    assert.throws(() => createManagedAuth({ origin: invalid, publishableKey }), /HTTPS project origin/);
  }
  assert.throws(() => createManagedAuth({ origin, publishableKey: '' }), /publishable key/);
});
