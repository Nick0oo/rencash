import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createPostgresFactusAdapters } from '../src/adapters.mjs';

const tenant = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const credentials = { email: 'fixture@example.invalid', password: 'sandbox-fixture-only' };

test('stores distinct encrypted versions and decrypts a tenant-scoped reference', async () => {
  const stored = new Map();
  const encryptionKey = randomBytes(32);
  const pool = { async query(command, [merchantId, ref, encrypted]) {
    const k = `${merchantId}:${ref}`;
    if (command.startsWith('INSERT')) { stored.set(k, encrypted); return { rowCount: 1 }; }
    return { rows: stored.has(k) ? [{ encrypted: stored.get(k) }] : [] };
  } };
  const { vault } = createPostgresFactusAdapters({ pool, encryptionKey });
  const first = await vault.put(tenant, credentials);
  const second = await vault.put(tenant, credentials);
  assert.notEqual(first, second);
  const bytes = stored.get(`${tenant}:${first}`);
  assert.ok(Buffer.isBuffer(bytes));
  assert.equal(bytes.includes(credentials.email), false);
  assert.equal(bytes.includes(credentials.password), false);
  assert.notDeepEqual(bytes, stored.get(`${tenant}:${second}`));
  assert.deepEqual(await vault.get(tenant, first), credentials);
  await assert.rejects(vault.get(other, first), { message: 'Factus credentials unavailable' });
  stored.set(`${other}:${first}`, bytes);
  await assert.rejects(vault.get(other, first), { message: 'Factus credentials unavailable' });
  stored.set(`${tenant}:${second}`, bytes);
  await assert.rejects(vault.get(tenant, second), { message: 'Factus credentials unavailable' });
  const tampered = Buffer.from(bytes);
  tampered[tampered.length - 1] ^= 1;
  stored.set(`${tenant}:${first}`, tampered);
  await assert.rejects(vault.get(tenant, first), { message: 'Factus credentials unavailable' });
});

test('rejects invalid keys, inputs and database error without leaking details', async () => {
  let calls = 0;
  const pool = { async query() { calls++; throw new Error('fixture private details'); } };
  assert.throws(() => createPostgresFactusAdapters({ pool, encryptionKey: Buffer.alloc(31) }), /256-bit key/);
  const { vault } = createPostgresFactusAdapters({ pool, encryptionKey: randomBytes(32) });
  await assert.rejects(vault.put(tenant, { ...credentials, password: '' }), { message: 'Invalid Factus credentials' });
  assert.equal(calls, 0);
  await assert.rejects(vault.put(tenant, credentials), { message: 'Factus credentials unavailable' });
  assert.equal(calls, 1);
});

test('uses version-checked writes and reads only settings metadata', async () => {
  const calls = [];
  const next = { version: '20000000-0000-4000-8000-000000000001', secretRef: '30000000-0000-4000-8000-000000000001', connection: 'connected' };
  const rows = [{ version: next.version, secret_ref: next.secretRef, connection: next.connection }];
  const pool = { async query(sql, args) {
    calls.push({ sql, args });
    if (sql.startsWith('SELECT')) return { rows };
    return { rowCount: sql.startsWith('INSERT') ? 1 : 0 };
  } };
  const { repository } = createPostgresFactusAdapters({ pool, encryptionKey: randomBytes(32) });
  assert.deepEqual(await repository.read(tenant), next);
  assert.match(calls[0].sql, /^SELECT version, secret_ref, connection /);
  assert.equal(await repository.replace(tenant, null, next), true);
  assert.match(calls[1].sql, /ON CONFLICT \(merchant_id\) DO NOTHING/);
  assert.equal(await repository.replace(tenant, next.version, next), false);
  assert.match(calls[2].sql, /WHERE merchant_id = \$1 AND version = \$5/);
  assert.deepEqual(calls[2].args, [tenant, next.version, next.secretRef, next.connection, next.version]);
});
