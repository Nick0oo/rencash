import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createPilotRuntime } from '../src/runtime.mjs';
import { createMerchantRegistration } from '../src/registration.mjs';

const secret = randomBytes(48).toString('base64url');
const pool = new pg.Pool({ host: '127.0.0.1', port: 55451, user: 'fixture', database: 'postgres', connectionTimeoutMillis: 200 });
pool.query = async () => { throw new Error('fixture storage unavailable'); };

test('merchant ports fail closed without exposing storage errors', async () => {
  const runtime = createPilotRuntime({ pool, secret, origin: 'http://127.0.0.1:3000', allowLoopbackHttp: true });
  assert.equal(typeof runtime.merchant.signIn, 'function');
  assert.equal(typeof runtime.merchant.register, 'function');
  assert.equal(typeof runtime.merchant.verifySession, 'function');
  assert.equal(typeof runtime.merchant.revokeSession, 'function');
  assert.equal(typeof runtime.merchant.memberships, 'function');
  await assert.rejects(runtime.merchant.memberships('fixture'), { message: 'Identity service unavailable' });
  await pool.end();
});

test('registration bounds concurrent password hashing before contacting storage', async () => {
  let queries = 0;
  let completeQueries;
  const pending = new Promise(resolve => { completeQueries = resolve; });
  const register = createMerchantRegistration({ async query() {
    queries += 1;
    await pending;
    return { rowCount: 1, rows: [{ merchantId: 'fixture' }] };
  } });
  const input = { email: 'shop@example.test', password: 'sample-password', merchantName: 'Shop' };
  const active = Array.from({ length: 4 }, (_, index) => register({ ...input, email: `shop${index}@example.test` }));
  try {
    await assert.rejects(register(input), { code: 'rate_limited' });
  } finally {
    completeQueries();
    await Promise.all(active);
  }
  assert.equal(queries, 4);
});
