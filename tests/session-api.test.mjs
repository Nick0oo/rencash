import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSessionService } from '../server/session-api.ts';
import { createManagedAuth } from '../server/managed-auth.ts';

test('sign-in verifies the issued token and admits the freshly loaded membership', async () => {
  const calls = [];
  const service = createSessionService({
    auth: {
      async signIn(email, password) { calls.push(['signIn', email, password]); return { status: 'signed_in', accessToken: 'test-token', expiresIn: 60 }; },
      async verifyIdentity(token) { calls.push(['verify', token]); return { status: 'verified', userId: 'verified-user', role: 'admin' }; },
    },
    async loadAccess(userId) { calls.push(['load', userId]); return { memberships: [{ merchantId: 'merchant', role: 'seller', active: true }] }; },
  });
  assert.deepEqual(await service.signIn('a@example.test', 'fake-password'), {
    status: 'signed_in', accessToken: 'test-token', expiresIn: 60,
    principal: { userId: 'verified-user', memberships: [{ merchantId: 'merchant', role: 'seller', active: true }] },
  });
  assert.deepEqual(calls, [['signIn', 'a@example.test', 'fake-password'], ['verify', 'test-token'], ['load', 'verified-user']]);
});

test('principal resolution verifies each token and reloads current access', async () => {
  let loads = 0;
  const service = createSessionService({ auth: {
    async signIn() { throw Error('unused'); },
    async verifyIdentity() { return { status: 'verified', userId: 'verified-user', user_metadata: { role: 'admin' } }; },
  }, async loadAccess(id) { assert.equal(id, 'verified-user'); return { memberships: [{ merchantId: 'm', role: ++loads === 1 ? 'seller' : 'admin', active: true, secret: 'omit' }], metadata: 'omit' }; } });
  assert.deepEqual(await service.resolvePrincipal('test-token'), { status: 'authenticated', principal: { userId: 'verified-user', memberships: [{ merchantId: 'm', role: 'seller', active: true }] } });
  assert.deepEqual(await service.resolvePrincipal('test-token'), { status: 'authenticated', principal: { userId: 'verified-user', memberships: [{ merchantId: 'm', role: 'admin', active: true }] } });
});

test('admission requires an active membership', async () => {
  for (const access of [null, { memberships: [] }, { memberships: [{ merchantId: 'm', role: 'admin', active: false }] }]) {
    const service = createSessionService({ auth: {
      async signIn() { return { status: 'signed_in', accessToken: 'test-token', expiresIn: 60 }; },
      async verifyIdentity() { return { status: 'verified', userId: 'u' }; },
    }, async loadAccess() { return access; } });
    assert.deepEqual(await service.signIn('a@example.test', 'fake-password'), { status: 'unprovisioned' });
  }
});

test('auth and access failures fail closed without exposing provider details or issued tokens', async () => {
  const goodSignIn = async () => ({ status: 'signed_in', accessToken: 'test-token', expiresIn: 60, refreshToken: 'secret' });
  const goodVerify = async () => ({ status: 'verified', userId: 'u' });
  const goodLoad = async () => ({ memberships: [{ merchantId: 'm', role: 'seller', active: true }] });
  const cases = [
    [{ signIn: async () => ({ status: 'invalid_credentials', error: 'secret' }), verifyIdentity: goodVerify }, goodLoad, 'invalid_credentials'],
    [{ signIn: async () => { throw Error('secret'); }, verifyIdentity: goodVerify }, goodLoad, 'unavailable'],
    [{ signIn: goodSignIn, verifyIdentity: async () => ({ status: 'unauthenticated', error: 'secret' }) }, goodLoad, 'unauthenticated'],
    [{ signIn: goodSignIn, verifyIdentity: async () => { throw Error('secret'); } }, goodLoad, 'unavailable'],
    [{ signIn: goodSignIn, verifyIdentity: goodVerify }, async () => { throw Error('secret'); }, 'unavailable'],
    [{ signIn: goodSignIn, verifyIdentity: goodVerify }, async () => ({ memberships: null }), 'unavailable'],
    [{ signIn: goodSignIn, verifyIdentity: goodVerify }, async () => ({ memberships: [{ merchantId: 'm', role: 'root', active: true }] }), 'unavailable'],
  ];
  for (const [auth, loadAccess, status] of cases) {
    assert.deepEqual(await createSessionService({ auth, loadAccess }).signIn('a@example.test', 'fake-password'), { status });
  }
});

test('the existing managed auth adapter is compatible with the service', async () => {
  const requests = [];
  const auth = createManagedAuth({ origin: 'https://auth.example.test', publishableKey: 'public-test-key', transport: async (url, init) => {
    requests.push([url.pathname, init.method]);
    return url.pathname.endsWith('/token')
      ? Response.json({ access_token: 'test-token', token_type: 'bearer', expires_in: 60, refresh_token: 'secret' })
      : Response.json({ id: 'u', user_metadata: { role: 'admin' } });
  } });
  const service = createSessionService({ auth, async loadAccess() { return { memberships: [{ merchantId: 'm', role: 'seller', active: true }] }; } });
  assert.deepEqual(await service.signIn('a@example.test', 'fake-password'), { status: 'signed_in', accessToken: 'test-token', expiresIn: 60, principal: { userId: 'u', memberships: [{ merchantId: 'm', role: 'seller', active: true }] } });
  assert.deepEqual(requests, [['/auth/v1/token', 'POST'], ['/auth/v1/user', 'GET']]);
  assert.deepEqual(await service.resolvePrincipal(''), { status: 'unauthenticated' });
  assert.equal(requests.length, 2);
});
