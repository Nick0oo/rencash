// Opt-in harness: caller injects an already-connected pg Pool and pre-provisioned
// disposable merchant and secret reference. This module never opens connections.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createCollections } from '../src/collections.mjs';

export async function runPostgresHarness({ pool, merchantId, secretRef, otherMerchantId }) {
  let posts = 0;
  const gateway = {
    async authenticate() { return 'fixture-token'; },
    async createCollection() { posts++; throw new Error('fixture lost response'); },
    async getCollection({ referenceCode }) { return { reference_code: referenceCode, amount: '1000.00', status: 'paid', qr: null, qr_expires_at: null, collected_at: null }; }
  };
  const dependencies = { pool, gateway, vault: { async get() { return { email: 'fixture', password: 'fixture' }; } }, settings: { async read() { return { secretRef }; } }, expiration: 60 };
  const requestId = randomUUID();
  const note = `Árbol ${requestId}`;
  const api = createCollections(dependencies);
  const [a, b] = await Promise.all([api.createCollection(merchantId, { amount: '1000', requestId, note }), api.createCollection(merchantId, { amount: '1000.00', requestId, note })]);
  assert.equal(Number(a.created) + Number(b.created), 1);
  assert.equal(a.collection.id, b.collection.id);
  assert.equal(posts, 1);
  assert.equal(await api.getCollection(otherMerchantId, a.collection.id), null);
  const recovered = await createCollections(dependencies).getCollection(merchantId, a.collection.id);
  assert.equal(recovered.status, 'paid');
  assert.equal(recovered.note, note);
  await assert.rejects(api.createCollection(merchantId, { amount: '1001', requestId, note }), { code: 'conflict' });
  await assert.rejects(api.createCollection(merchantId, { amount: '1000', requestId, note: 'edited' }), { code: 'conflict' });
  assert.equal((await api.listCollections(merchantId, { status: 'paid', q: note.toUpperCase() })).items[0].id, a.collection.id);
  assert.deepEqual(await api.listCollections(otherMerchantId, { q: note }), { items: [], nextCursor: null });
  await assert.rejects(api.listCollections(merchantId, { cursor: 'invalid' }), { code: 'invalid_input' });

  const { rows: expected } = await pool.query(`
    INSERT INTO rencash.collection_attempts
      (merchant_id, id, request_id, reference_code, secret_ref, amount, status, note, created_at, expires_at, qr)
    SELECT $1, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), $2, '1000.00', 'ready', $3,
      '2026-01-01T00:00:00Z'::timestamptz + i * interval '1 microsecond', '2026-01-01T00:02:00Z', 'private QR'
    FROM generate_series(1, 21) AS i ORDER BY i
    RETURNING id`, [merchantId, secretRef, note]);
  const filters = { status: 'expired', q: requestId };
  const first = await api.listCollections(merchantId, filters);
  assert.equal(first.items.length, 20);
  assert.ok(first.nextCursor);
  const next = await api.listCollections(merchantId, { ...filters, cursor: first.nextCursor });
  assert.equal(next.nextCursor, null);
  const items = [...first.items, ...next.items];
  assert.deepEqual(items.map(({ id }) => id), expected.reverse().map(({ id }) => id));
  assert.ok(items.every(item => item.status === 'expired' && item.expiresAt === '2026-01-01T00:02:00.000Z' && !Object.hasOwn(item, 'qr')));
  assert.equal((await api.listCollections(merchantId, { ...filters, status: 'ready' })).items.length, 0);
  assert.equal(posts, 1);
  return { id: a.collection.id, requestId };
}
