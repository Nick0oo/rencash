import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFactusSettingsService } from '../server/factus-settings.ts';
import { canAccess } from '../server/merchant-access.ts';

const admin = (merchantId) => ({ userId: 'user', memberships: [{ merchantId, role: 'admin', active: true }] });
const credentials = { email: 'synthetic@example.invalid', password: 'synthetic-password' };
function setup() {
  const records = new Map(), secrets = new Map(), calls = [], providerInputs = [];
  let sequence = 0, failure = '', result = 'authenticated', onAuthenticate = async () => {};
  const repository = {
    async read(merchant) { calls.push('read'); return records.get(merchant) ?? null; },
    async replace(merchant, expected, next) {
      calls.push('replace');
      if (failure === 'metadata') throw Error('vendor private detail');
      if ((records.get(merchant)?.version ?? null) !== expected) return false;
      records.set(merchant, next); return true;
    },
  };
  const vault = {
    async put(merchant, value) {
      calls.push('put'); if (failure === 'vault') throw Error('private vault detail');
      const ref = String(++sequence); secrets.set(`${merchant}:${ref}`, value); return ref;
    },
    async get(merchant, ref) { calls.push('get'); return secrets.get(`${merchant}:${ref}`); },
  };
  const provider = { async authenticate(input) { calls.push('authenticate'); providerInputs.push(input); assert.equal(input.environment, 'sandbox'); if (failure === 'provider') throw Error('vendor private detail'); await onAuthenticate(); return result; } };
  return { service: createFactusSettingsService({ access: canAccess, repository, vault, provider }), calls, providerInputs, fail: (value) => { failure = value; }, setResult: (value) => { result = value; }, setOnAuthenticate: (value) => { onAuthenticate = value; } };
}

test('denies non-admin, inactive, duplicate, cross-merchant and missing memberships without port calls', async () => {
  const { service, calls } = setup();
  const principals = [null, { userId: 'x', memberships: [] }, { userId: 'x', memberships: [{ merchantId: 'a', role: 'seller', active: true }] }, { userId: 'x', memberships: [{ merchantId: 'a', role: 'admin', active: false }] }, { userId: 'x', memberships: [...admin('a').memberships, ...admin('a').memberships] }, admin('b')];
  for (const principal of principals) for (const method of ['status', 'replaceCredentials', 'checkConnection']) {
    await assert.rejects(service[method](principal, 'a', credentials), { message: 'Forbidden' });
  }
  assert.deepEqual(calls, []);
});

test('validates credential inputs before port calls and rejects client environment', async () => {
  const { service, calls } = setup();
  for (const value of [null, {}, { ...credentials, email: '' }, { ...credentials, password: '' }, { ...credentials, environment: 'production' }, { ...credentials, email: 'invalid' }]) {
    await assert.rejects(service.replaceCredentials(admin('a'), 'a', value), { message: 'Invalid credentials' });
  }
  assert.deepEqual(calls, []);
});

test('not configured and rotations expose status only and isolate merchants', async () => {
  const { service } = setup();
  assert.deepEqual(await service.status(admin('a'), 'a'), { configured: false, environment: 'sandbox', connection: 'not_checked', webhook: 'unknown' });
  assert.deepEqual(await service.checkConnection(admin('a'), 'a'), { configured: false, environment: 'sandbox', connection: 'not_checked', webhook: 'unknown' });
  const expected = { configured: true, environment: 'sandbox', connection: 'not_checked', webhook: 'unknown' };
  assert.deepEqual(await service.replaceCredentials(admin('a'), 'a', credentials), expected);
  assert.deepEqual(await service.replaceCredentials(admin('a'), 'a', credentials), expected);
  assert.deepEqual(await service.status(admin('a'), 'a'), expected);
  assert.equal((await service.status(admin('b'), 'b')).configured, false);
});

test('vault and metadata failures leave previous good credentials usable', async () => {
  const { service, fail, providerInputs } = setup();
  await service.replaceCredentials(admin('a'), 'a', credentials);
  for (const error of ['vault', 'metadata']) {
    fail(error);
    await assert.rejects(service.replaceCredentials(admin('a'), 'a', { email: 'other@example.invalid', password: 'other' }), { message: 'Settings unavailable' });
    fail('');
    assert.equal((await service.checkConnection(admin('a'), 'a')).connection, 'connected');
    assert.deepEqual(providerInputs.at(-1).credentials, credentials);
  }
});

for (const [name, value] of [['false', false], ['error object', { error: 'private detail' }]]) {
  test(`${name} authentication response never reports connected`, async () => {
    const { service, setResult } = setup();
    await service.replaceCredentials(admin('a'), 'a', credentials);
    setResult(value);
    assert.deepEqual(await service.checkConnection(admin('a'), 'a'), { configured: true, environment: 'sandbox', connection: 'failed', webhook: 'unknown' });
    assert.equal((await service.status(admin('a'), 'a')).connection, 'failed');
  });
}

test('stale probe cannot overwrite a concurrent credential replacement', async () => {
  const { service, setOnAuthenticate, providerInputs } = setup();
  await service.replaceCredentials(admin('a'), 'a', credentials);
  setOnAuthenticate(async () => {
    await service.replaceCredentials(admin('a'), 'a', { email: 'other@example.invalid', password: 'other' });
  });
  await assert.rejects(service.checkConnection(admin('a'), 'a'), { message: 'Settings unavailable' });
  assert.deepEqual(await service.status(admin('a'), 'a'), { configured: true, environment: 'sandbox', connection: 'not_checked', webhook: 'unknown' });
  setOnAuthenticate(async () => {});
  assert.equal((await service.checkConnection(admin('a'), 'a')).connection, 'connected');
  assert.deepEqual(providerInputs.at(-1).credentials, { email: 'other@example.invalid', password: 'other' });
});

test('probe authenticates only, does not claim webhook readiness, and suppresses failure details', async () => {
  const { service, calls, fail, providerInputs } = setup();
  await service.replaceCredentials(admin('a'), 'a', credentials);
  calls.length = 0;
  assert.deepEqual(await service.checkConnection(admin('a'), 'a'), { configured: true, environment: 'sandbox', connection: 'connected', webhook: 'unknown' });
  assert.deepEqual(calls, ['read', 'get', 'authenticate', 'replace']);
  assert.deepEqual(providerInputs.at(-1).credentials, credentials);
  fail('provider');
  await assert.rejects(service.checkConnection(admin('a'), 'a'), { message: 'Settings unavailable' });
  assert.equal((await service.status(admin('a'), 'a')).connection, 'connected');
});
