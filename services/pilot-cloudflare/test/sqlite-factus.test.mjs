import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createFactusWebhook, createReceiptProcessor } from '../../factus-webhook/src/webhook.mjs';
import { createSqliteFactus } from '../src/sqlite-factus.mjs';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec(query, ...args) {
    const rows = db.prepare(query).all(...args.map(arg => arg instanceof ArrayBuffer ? new Uint8Array(arg) : arg));
    return { toArray: () => rows };
  } };
  const options = { sql, encryptionKey: randomBytes(32) };
  return { db, options, ...createSqliteFactus(options) };
}

test('encrypted SQLite versions survive reopening and reject substitution across merchants and references', async t => {
  const { db, options, vault, repository } = fixture(t);
  const tenant = randomUUID(), other = randomUUID();
  const creds = { email: 'fixture@example.invalid', password: 'fixture-only' };
  const ref = await vault.put(tenant, creds);
  const second = await vault.put(tenant, creds);
  const { encrypted } = db.prepare('SELECT encrypted FROM factus_secret_versions WHERE secret_ref = ?').get(ref);
  assert.ok(!Buffer.from(encrypted).includes(creds.password));
  assert.deepEqual(await createSqliteFactus(options).vault.get(tenant, ref), creds);
  const wrongKey = createSqliteFactus({ ...options, encryptionKey: randomBytes(32) });
  await assert.rejects(wrongKey.vault.get(tenant, ref), /credentials unavailable/);
  db.prepare('INSERT INTO factus_secret_versions VALUES (?, ?, ?)').run(other, ref, encrypted);
  db.prepare('UPDATE factus_secret_versions SET encrypted = ? WHERE secret_ref = ?').run(encrypted, second);
  await assert.rejects(vault.get(other, ref), /credentials unavailable/);
  await assert.rejects(vault.get(tenant, second), /credentials unavailable/);

  const first = { version: randomUUID(), secretRef: ref, connection: 'not_checked' };
  const next = { ...first, version: randomUUID(), connection: 'connected' };
  assert.equal(await repository.read(tenant), null);
  assert.equal(await repository.replace(tenant, null, first), true);
  assert.equal(await repository.replace(tenant, null, next), false);
  assert.equal(await repository.replace(tenant, first.version, next), true);
  assert.equal(await repository.replace(tenant, first.version, first), false);
  assert.deepEqual(await repository.read(tenant), next);
  await assert.rejects(repository.replace(randomUUID(), null, first), /settings unavailable/);
});

test('callbacks deduplicate by generation and require fresh paid evidence before verification', async t => {
  const { store } = fixture(t);
  const merchantId = randomUUID(), referenceCode = randomUUID(), amount = '10000.00';
  const webhook = createFactusWebhook({ origin: 'https://pilot.example', store });
  let paid = false;
  const processor = createReceiptProcessor({ store, journal: {
    async find() { return { merchantId, referenceCode, amount, id: randomUUID() }; },
    async reconcile() { return { status: paid ? 'paid' : 'ready', referenceCode, amount }; },
  } });
  const deliver = async ({ url, key }) => (await webhook.handle(new Request(url + '?key=' + key, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data: { status: 'paid', amount: 10000, reference_code: referenceCode } }),
  }))).status;
  const original = await webhook.issueWebhook(merchantId);
  assert.equal(await deliver(original), 200);
  assert.equal(await deliver(original), 200);
  assert.deepEqual(await processor.processPendingReceipts(20), { attempted: 1, verified: 0 });
  assert.equal(await store.webhookStatus(merchantId), 'unknown');
  const [id] = await store.listPending(20);
  const pending = await store.getReceipt(id);
  const endpointId = original.url.split('/').at(-2);
  const { keyDigest } = await store.findEndpoint(endpointId);
  const rotated = await webhook.issueWebhook(merchantId);
  assert.equal(rotated.url, original.url);
  assert.equal(await deliver(original), 401);
  assert.equal(await store.saveReceipt({ endpointId, keyDigest, referenceCode, amount }), false);
  assert.equal(await store.completeReceipt(pending), false);
  assert.deepEqual(await store.listPending(20), []);
  assert.equal(await deliver(rotated), 200);
  paid = true;
  assert.deepEqual(await processor.processPendingReceipts(20), { attempted: 1, verified: 1 });
  assert.equal(await store.webhookStatus(merchantId), 'verified');
  assert.equal(await deliver(rotated), 200);
  assert.deepEqual(await store.listPending(20), []);
  await webhook.issueWebhook(merchantId);
  assert.equal(await store.webhookStatus(merchantId), 'unknown');
});
