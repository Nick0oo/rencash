import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { registerHooks } from 'node:module';

const owner = 'a'.repeat(64),
  other = 'b'.repeat(64);
const sqlite = new DatabaseSync(':memory:');
const secrets = new Map(),
  calls = [];
let answer;
globalThis.localFixture = {
  db: {
    execSync: (sql) => sqlite.exec(sql),
    runSync: (sql, ...args) => sqlite.prepare(sql).run(...args),
    getFirstSync: (sql, ...args) => sqlite.prepare(sql).get(...args),
    getAllSync: (sql, ...args) => sqlite.prepare(sql).all(...args),
    withTransactionSync(fn) {
      sqlite.exec('BEGIN');
      try {
        fn();
        sqlite.exec('COMMIT');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  },
  secrets,
  fetch: async (url, options) => {
    calls.push({ url, ...options });
    return Response.json(answer);
  },
};
const mocks = {
  'expo-sqlite': 'export const openDatabaseSync=()=>globalThis.localFixture.db',
  'expo-secure-store':
    'const map=globalThis.localFixture.secrets;export const getItemAsync=k=>map.get(k),setItemAsync=(k,v)=>map.set(k,v),deleteItemAsync=k=>map.delete(k)',
  'expo-crypto': "let n=1;export const randomUUID=()=> '00000000-0000-4000-8000-00000000000'+(++n)",
  'expo/fetch': 'export const fetch=globalThis.localFixture.fetch',
};
registerHooks({
  resolve(id, ctx, next) {
    if (Object.hasOwn(mocks, id))
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mocks[id]) };
    return next(['./journal', '../../shared/factus-sandbox'].includes(id) ? id + '.ts' : id, ctx);
  },
});
const { createLocalData, sales } = await import('../components/local/client.ts');
const { pack, unpack } = await import('../components/local/archive.ts');
const { summary } = await import('../components/local/journal.ts');
const api = createLocalData(owner),
  db = sales(owner);
const attempt = {
  requestId: '00000000-0000-4000-8000-000000000001',
  amount: '10000.01',
  note: ' Café ',
};
const qr =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';
test('Factus, intento ambiguo, evidencia y consulta sin red', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T18:00:00Z') });
  answer = { token: 'fixture' };
  await api.credentials('', 'fixture@example.invalid', 'fixture-password');
  assert.equal((await createLocalData(other).status('')).configured, false);
  await assert.rejects(api.createCollection('', { ...attempt, amount: '9999' }));
  answer = { status: 'success', data: { status: 'paid', reference_code: 'otro' } };
  const sale = await api.createCollection('', attempt);
  assert.equal(sale.status, 'pending_verification');
  const sent = JSON.parse(calls.at(-1).body);
  assert.equal(calls.at(-1).headers.Authorization, 'Bearer fixture');
  const data = {
    ...sent,
    status: 'ready',
    qr,
    qr_expires_at: '21-12-2026 02:00:00 PM',
    collected_at: null,
  };
  answer = { status: 'success', data };
  const ready = await api.createCollection('', attempt);
  assert.equal(ready.expiresAt, '2026-12-21T19:00:00.000Z');
  assert.equal(calls.at(-1).method, 'GET');
  assert.equal(calls.filter((x) => x.method === 'POST').length, 2);
  await assert.rejects(api.createCollection('', { ...attempt, note: 'otro' }));
  answer = { status: 'success', data: { ...data, status: 'paid', amount: '11000' } };
  await api.reconcile();
  assert.equal(db.all()[0].status, 'ready');
  answer.data.amount = attempt.amount;
  await api.reconcile();
  db.update({ ...db.all()[0], status: 'ready' });
  const n = calls.length;
  assert.equal((await api.history('', { q: 'CAFÉ' })).items[0].status, 'paid');
  assert.equal((await api.summary('', 'today')).paidAmount, attempt.amount);
  assert.equal(calls.length, n);
  assert.doesNotMatch(JSON.stringify(db.all()), /fixture/);
});
test('corte de Bogotá y días vacíos', () => {
  const now = Date.parse('2026-02-01T05:00:00Z');
  const rows = [now - 1, now].map((ms) => ({
    createdAt: new Date(ms).toISOString(),
    status: 'paid',
    amount: '10000.01',
  }));
  assert.equal(summary(rows, 'today', now).paidCount, 1);
  assert.equal(summary(rows, 'week', now).paidAmount, '20000.02');
  assert.equal(summary(rows, 'month', now).days.length, 30);
});
test('copia autenticada, propietario, esquema y rollback SQLite', async () => {
  db.replace([
    {
      id: attempt.requestId,
      requestId: attempt.requestId,
      reference: attempt.requestId,
      amount: attempt.amount,
      note: null,
      status: 'pending_verification',
      qr: null,
      expiresAt: null,
      createdAt: '2026-12-21T18:00:00.000Z',
    },
  ]);
  const rows = db.all(),
    password = 'fixture-password';
  const file = await pack(owner, rows, password, new Uint8Array(40));
  const restored = await unpack(owner, file, password);
  assert.equal(JSON.stringify(restored), JSON.stringify(rows));
  await assert.rejects(unpack(other, file, password));
  await assert.rejects(unpack(owner, file, 'other-password'));
  file[60] ^= 1;
  await assert.rejects(unpack(owner, file, password));
  assert.throws(() => db.replace([{ ...rows[0], token: 'invalid' }]));
  assert.throws(() => db.replace([...rows, ...rows]));
  sqlite.exec(
    "CREATE TRIGGER fail BEFORE INSERT ON sales BEGIN SELECT RAISE(ABORT,'fixture'); END",
  );
  assert.throws(() => db.replace(restored), /fixture/);
  assert.deepEqual(db.all(), rows);
});
