import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createPostgresReportStore, createSqliteReportStore } from '../src/stores.mjs';
import { createSqliteAuth } from '../../pilot-cloudflare/src/sqlite-auth.mjs';
import { createSqliteCollections } from '../../pilot-cloudflare/src/sqlite-collections.mjs';
import { createMerchantRegistrationWithDailyReport } from '../../pilot-api/src/registration.mjs';
import { createPilotRuntime } from '../../pilot-api/src/runtime.mjs';

const PHONE_A = '+573001234567';
const PHONE_B = '+573109876543';
const DAY = '2026-12-12';
const HOUR_MS = 3_600_000;

function openSqlite(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...params) {
      const rows = db.prepare(query).all(...params);
      return { toArray: () => rows };
    },
  };
  return { db, sql };
}

function initCollections(sql) {
  return createSqliteCollections({
    sql,
    gateway: {
      authenticate: async () => 'token',
      createCollection: async () => null,
      getCollection: async () => null,
    },
    vault: { get: async () => ({}) },
    settings: { read: async () => ({ secretRef: randomUUID() }) },
    expiration: 30,
  });
}

function insertCollection(db, { merchantId, amount, status = 'paid', createdAt, expiresAt = null }) {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO collection_attempts
       (merchant_id, id, request_id, reference_code, secret_ref, amount, status, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(merchantId, id, randomUUID(), randomUUID(), randomUUID(), amount, status, createdAt, expiresAt);
  return id;
}

test('SQLite store handles defaults, CAS updates, validation, and concurrency', async (t) => {
  const { sql } = openSqlite(t);
  const store = createSqliteReportStore(sql);
  const merchantId = randomUUID();

  assert.deepEqual(await store.read(merchantId), {
    ownerPhone: null,
    dailyReport: false,
    verified: false,
    version: 0,
    codeHash: null,
    codeExpires: 0,
    attempts: 0,
    sentAt: 0,
  });

  const initial = {
    ownerPhone: PHONE_A,
    dailyReport: true,
    verified: false,
    codeHash: 'hash-1',
    codeExpires: 1_700_000_600_000,
    attempts: 1,
    sentAt: 1_700_000_000_000,
  };

  await assert.rejects(store.write(merchantId, 0, { ...initial, ownerPhone: null }), { code: 'invalid_input' });
  await assert.rejects(store.write(merchantId, 0, { ...initial, ownerPhone: '3001234567' }), { code: 'invalid_input' });
  await assert.rejects(store.write(merchantId, 0, { ...initial, ownerPhone: null, dailyReport: false, verified: true }), { code: 'invalid_input' });

  const creates = await Promise.all([
    store.write(merchantId, 0, initial),
    store.write(merchantId, 0, { ...initial, ownerPhone: PHONE_B }),
  ]);
  assert.deepEqual(creates.sort(), [false, true]);
  const created = await store.read(merchantId);
  assert.equal(created.version, 1);
  assert.equal(created.verified, false);
  assert.equal(created.codeHash, 'hash-1');

  assert.equal(await store.write(merchantId, 0, initial), false);
  assert.equal(await store.write(merchantId, 2, initial), false);

  const verifiedState = {
    ownerPhone: created.ownerPhone,
    dailyReport: true,
    verified: true,
    codeHash: null,
    codeExpires: 0,
    attempts: 0,
    sentAt: created.sentAt,
  };
  assert.equal(await store.write(merchantId, 1, verifiedState), true);
  assert.deepEqual(await store.read(merchantId), { ...verifiedState, version: 2 });
  assert.equal(await store.write(merchantId, 1, { ...verifiedState, dailyReport: false }), false);
  assert.equal((await store.read(merchantId)).dailyReport, true);

  // Restart preserves schema and state.
  const reopened = createSqliteReportStore(sql);
  assert.deepEqual(await reopened.read(merchantId), { ...verifiedState, version: 2 });
});

test('SQLite store enforces global 3/h per-phone rate limit with exact expiry', async (t) => {
  const { sql } = openSqlite(t);
  const store = createSqliteReportStore(sql);

  await assert.rejects(store.limit('3001234567', 1000), { code: 'invalid_input' });
  await assert.rejects(store.limit(PHONE_A, -1), { code: 'invalid_input' });

  const batch = await Promise.all([
    store.limit(PHONE_A, 1000),
    store.limit(PHONE_A, 2000),
    store.limit(PHONE_A, 3000),
    store.limit(PHONE_A, 4000),
    store.limit(PHONE_A, 5000),
  ]);
  assert.equal(batch.filter(Boolean).length, 3);
  assert.equal(await store.limit(PHONE_A, 1000 + HOUR_MS - 1), false);
  // Independent phone number keeps its own budget.
  assert.equal(await store.limit(PHONE_B, 1000 + HOUR_MS - 1), true);
  // Slot from t=1000 expires at t=1000+HOUR_MS.
  assert.equal(await store.limit(PHONE_A, 1000 + HOUR_MS), true);
  assert.equal(await store.limit(PHONE_A, 1000 + HOUR_MS + 1), false);
  // Slot from t=2000 expires at t=2000+HOUR_MS.
  assert.equal(await store.limit(PHONE_A, 2000 + HOUR_MS), true);
  assert.equal(await store.limit(PHONE_A, 2000 + HOUR_MS + 1), false);
});

test('SQLite due, claim, and finish match Colombia day boundaries and prevent duplicate sends', async (t) => {
  const { db, sql } = openSqlite(t);
  initCollections(sql);
  const store = createSqliteReportStore(sql);

  const mActive = '00000000-0000-4000-8000-000000000001';
  const mZero = '00000000-0000-4000-8000-000000000002';
  const mUnverified = '00000000-0000-4000-8000-000000000003';
  const mDisabled = '00000000-0000-4000-8000-000000000004';
  const mOther = '00000000-0000-4000-8000-000000000005';

  const base = { codeHash: null, codeExpires: 0, attempts: 0, sentAt: 0 };
  await store.write(mActive, 0, { ...base, ownerPhone: PHONE_A, dailyReport: true, verified: true });
  await store.write(mZero, 0, { ...base, ownerPhone: PHONE_B, dailyReport: true, verified: true });
  await store.write(mUnverified, 0, { ...base, ownerPhone: PHONE_A, dailyReport: true, verified: false });
  await store.write(mDisabled, 0, { ...base, ownerPhone: PHONE_A, dailyReport: false, verified: true });
  await store.write(mOther, 0, { ...base, ownerPhone: PHONE_B, dailyReport: true, verified: true });

  // Colombia 2026-12-12 spans [2026-12-12T05:00:00.000000Z, 2026-12-13T05:00:00.000000Z).
  insertCollection(db, { merchantId: mActive, amount: '1000.01', createdAt: '2026-12-12T04:59:59.999000Z' }); // prev day
  insertCollection(db, { merchantId: mActive, amount: '2000.02', createdAt: '2026-12-12T05:00:00.000000Z' }); // in
  insertCollection(db, { merchantId: mActive, amount: '3000.08', createdAt: '2026-12-13T04:59:59.999000Z' }); // in
  insertCollection(db, { merchantId: mActive, amount: '4000.04', createdAt: '2026-12-13T05:00:00.000000Z' }); // next day
  insertCollection(db, { merchantId: mActive, amount: '5000.00', status: 'ready', createdAt: '2026-12-12T12:00:00.000000Z' });
  insertCollection(db, { merchantId: mActive, amount: '6000.00', status: 'pending_verification', createdAt: '2026-12-12T12:00:00.000000Z' });
  insertCollection(db, { merchantId: mActive, amount: '7000.00', status: 'ready', createdAt: '2026-12-12T12:00:00.000000Z', expiresAt: '2026-12-12T12:01:00.000Z' });
  insertCollection(db, { merchantId: mActive, amount: '8000.00', createdAt: '1970-01-01T00:00:00.000000Z' });
  insertCollection(db, { merchantId: mActive, amount: '9000.00', createdAt: '1970-01-01T00:00:00Z' });
  insertCollection(db, { merchantId: mOther, amount: '1234.56', createdAt: '2026-12-12T15:00:00.000000Z' });

  await assert.rejects(store.due('2026-02-31', 10), { code: 'invalid_input' });
  await assert.rejects(store.due(DAY, 0), { code: 'invalid_input' });

  assert.deepEqual(await store.due('1970-01-01', 10), [
    { merchantId: mActive, ownerPhone: PHONE_A, count: 0, amount: '0.00' },
    { merchantId: mZero, ownerPhone: PHONE_B, count: 0, amount: '0.00' },
    { merchantId: mOther, ownerPhone: PHONE_B, count: 0, amount: '0.00' },
  ]);

  assert.deepEqual(await store.due(DAY, 2), [
    { merchantId: mActive, ownerPhone: PHONE_A, count: 2, amount: '5000.10' },
    { merchantId: mZero, ownerPhone: PHONE_B, count: 0, amount: '0.00' },
  ]);
  assert.deepEqual(await store.due(DAY, 10), [
    { merchantId: mActive, ownerPhone: PHONE_A, count: 2, amount: '5000.10' },
    { merchantId: mZero, ownerPhone: PHONE_B, count: 0, amount: '0.00' },
    { merchantId: mOther, ownerPhone: PHONE_B, count: 1, amount: '1234.56' },
  ]);

  // Recipient changed or disabled between due() and claim().
  assert.equal(await store.claim(mUnverified, DAY, PHONE_A), false);
  assert.equal(await store.claim(mDisabled, DAY, PHONE_A), false);
  assert.equal(await store.claim(mActive, DAY, PHONE_B), false);

  const claims = await Promise.all([
    store.claim(mActive, DAY, PHONE_A),
    store.claim(mActive, DAY, PHONE_A),
  ]);
  assert.deepEqual(claims.sort(), [false, true]);
  assert.equal(await store.claim(mActive, DAY, PHONE_A), false);

  // Claimed merchant is excluded from due() even before finish().
  assert.deepEqual((await store.due(DAY, 10)).map((r) => r.merchantId), [mZero, mOther]);

  await assert.rejects(store.finish(mActive, DAY, 'claimed'), { code: 'invalid_input' });
  await store.finish(mActive, DAY, 'sent');
  const firstFinish = db.prepare('SELECT status, finished_at FROM daily_report_deliveries WHERE merchant_id = ? AND day = ?').get(mActive, DAY);
  assert.equal(firstFinish.status, 'sent');
  assert.ok(Number.isSafeInteger(firstFinish.finished_at));

  // Monotone finish: cannot downgrade sent to review.
  await store.finish(mActive, DAY, 'review');
  const afterSecondFinish = db.prepare('SELECT status, finished_at FROM daily_report_deliveries WHERE merchant_id = ? AND day = ?').get(mActive, DAY);
  assert.equal(afterSecondFinish.status, 'sent');
  assert.equal(afterSecondFinish.finished_at, firstFinish.finished_at);

  // Review status path and unclaimed no-op.
  assert.equal(await store.claim(mZero, DAY, PHONE_B), true);
  await store.finish(mZero, DAY, 'review');
  assert.equal(db.prepare('SELECT status FROM daily_report_deliveries WHERE merchant_id = ? AND day = ?').get(mZero, DAY).status, 'review');
  await store.finish(mOther, DAY, 'sent');
  assert.equal(db.prepare('SELECT count(*) n FROM daily_report_deliveries WHERE merchant_id = ?').get(mOther).n, 0);

  // Disabling after due() blocks claim().
  await store.write(mOther, 1, { ...base, ownerPhone: PHONE_B, dailyReport: false, verified: true });
  assert.equal(await store.claim(mOther, DAY, PHONE_B), false);
});

test('SQLite auth upgrades legacy schema and registers daily report preferences atomically', async (t) => {
  const { db, sql } = openSqlite(t);
  // Simulate pre-existing production table without daily report columns.
  db.exec('CREATE TABLE merchants (id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, salt TEXT NOT NULL, password_hash TEXT NOT NULL)');
  const auth = createSqliteAuth(sql);
  const store = createSqliteReportStore(sql);

  const base = { email: 'owner@example.test', password: 'strong-password', merchantName: 'Tienda' };
  const legacy = await auth.register(base);
  assert.equal((await store.read(legacy.merchantId)).version, 0);

  await assert.rejects(
    auth.registerWithDailyReport({ ...base, email: 'bad@example.test', ownerPhone: null, dailyReport: true }),
    { code: 'invalid_input' },
  );
  await assert.rejects(
    auth.registerWithDailyReport({ ...base, email: 'bad2@example.test', ownerPhone: '3001234567', dailyReport: true }),
    { code: 'invalid_input' },
  );
  assert.equal(db.prepare('SELECT count(*) n FROM merchants').get().n, 1);

  const optedIn = await auth.registerWithDailyReport({
    ...base,
    email: 'wa@example.test',
    ownerPhone: PHONE_A,
    dailyReport: true,
    verified: true,
  });
  assert.deepEqual(await store.read(optedIn.merchantId), {
    ownerPhone: PHONE_A,
    dailyReport: true,
    verified: false,
    version: 1,
    codeHash: null,
    codeExpires: 0,
    attempts: 0,
    sentAt: 0,
  });

  // Never due before phone verification.
  initCollections(sql);
  assert.deepEqual(await store.due(DAY, 10), []);

  // Conflict must not insert another merchant or overwrite settings.
  await assert.rejects(
    auth.registerWithDailyReport({ ...base, email: 'WA@example.test', ownerPhone: PHONE_B, dailyReport: true }),
    { code: 'conflict' },
  );
  assert.equal((await store.read(optedIn.merchantId)).ownerPhone, PHONE_A);

  // Disabled/null registration succeeds and leaves default state.
  const optedOut = await auth.registerWithDailyReport({
    ...base,
    email: 'none@example.test',
    ownerPhone: null,
    dailyReport: false,
  });
  assert.equal((await store.read(optedOut.merchantId)).version, 0);

  // Trigger failure rolls back merchant creation atomically (no orphan merchant row).
  db.exec(`CREATE TRIGGER fail_daily_report_insert
    BEFORE INSERT ON daily_report_settings
    BEGIN SELECT RAISE(ABORT, 'simulated failure'); END`);
  const beforeCount = db.prepare('SELECT count(*) n FROM merchants').get().n;
  await assert.rejects(
    auth.registerWithDailyReport({ ...base, email: 'rollback@example.test', ownerPhone: PHONE_B, dailyReport: true }),
  );
  assert.equal(db.prepare('SELECT count(*) n FROM merchants').get().n, beforeCount);
  assert.equal(db.prepare('SELECT count(*) n FROM merchants WHERE email = ?').get('rollback@example.test').n, 0);
});

test('PostgreSQL runtime and registration expose registerWithDailyReport and validate inputs', async () => {
  const pool = {
    async query() { throw new Error('storage down'); },
    async connect() { throw new Error('storage down'); },
    async end() {},
  };
  const runtime = createPilotRuntime({ pool, secret: randomBytes(48).toString('base64url'), origin: 'http://127.0.0.1:3000', allowLoopbackHttp: true });
  assert.equal(typeof runtime.merchant.register, 'function');
  assert.equal(typeof runtime.merchant.registerWithDailyReport, 'function');

  const registerWithDailyReport = createMerchantRegistrationWithDailyReport(pool);
  await assert.rejects(
    registerWithDailyReport({ email: 'a@example.test', password: 'strong-password', merchantName: 'Shop', ownerPhone: null, dailyReport: true }),
    { code: 'invalid_input' },
  );
  const store = createPostgresReportStore(pool);
  await assert.rejects(store.due('2026-02-30', 10), { code: 'invalid_input' });
  await assert.rejects(store.limit('3001234567', 1000), { code: 'invalid_input' });
  await assert.rejects(store.finish(randomUUID(), DAY, 'claimed'), { code: 'invalid_input' });
});

const pgFixturePort = process.env.RENCASH_DAILY_REPORT_FIXTURE_PORT;

test('PostgreSQL report store and atomic registration work under least privilege and concurrency', {
  skip: !pgFixturePort && 'Set RENCASH_DAILY_REPORT_FIXTURE_PORT to a fresh disposable PostgreSQL 17 cluster',
}, async () => {
  const { default: pg } = await import('../../pilot-api/node_modules/pg/lib/index.js');
  const { migrateDailyReport } = await import('../../pilot-postgres-bootstrap/src/daily-report.mjs');
  const port = Number(pgFixturePort);
  assert.ok(/^\d+$/.test(pgFixturePort) && port > 1023 && port <= 65535 && port !== 55449);
  const origin = 'https://merchant.example';
  const secret = randomBytes(48).toString('base64url');
  const runtimePassword = randomBytes(32).toString('hex');
  const ownerUrl = `postgresql://fixture@127.0.0.1:${port}/postgres`;
  const runtimeUrl = `postgresql://rencash_pilot_runtime:${runtimePassword}@127.0.0.1:${port}/postgres`;
  const pgPassword = process.env.PGPASSWORD;
  const authOwnerUrl = pgPassword ? `postgresql://fixture:${encodeURIComponent(pgPassword)}@127.0.0.1:${port}/postgres` : ownerUrl;
  const authRuntimeUrl = `postgresql://rencash_pilot_runtime:${runtimePassword}@127.0.0.1:${port}/postgres`;

  execFileSync(process.execPath, [fileURLToPath(new URL('../../pilot-api/src/bootstrap.mjs', import.meta.url))], {
    env: {
      ...process.env,
      AUTH_SECRET: secret,
      DATABASE_OWNER_URL: authOwnerUrl,
      DATABASE_URL: authRuntimeUrl,
      RENCASH_ORIGIN: origin,
      VAULT_KEY_HEX: randomBytes(32).toString('hex'),
    },
    timeout: 30000,
  });

  const ownerPool = new pg.Pool({ connectionString: authOwnerUrl });
  const runtimePool = new pg.Pool({ connectionString: authRuntimeUrl, max: 6 });
  try {
    // Migration must be idempotent.
    await migrateDailyReport(ownerPool);
    await migrateDailyReport(ownerPool);
    const sqlText = readFileSync(new URL('../../../db/migrations/002_daily_report.sql', import.meta.url), 'utf8');
    assert.ok(sqlText.includes('daily_report_settings'));

    const runtime = createPilotRuntime({ pool: runtimePool, secret, origin });
    const store = createPostgresReportStore(runtimePool);

    const reg = await runtime.merchant.registerWithDailyReport({
      email: 'pg-owner@example.test',
      password: 'strong-password',
      merchantName: 'Tienda PG',
      ownerPhone: PHONE_A,
      dailyReport: true,
      verified: true,
    });
    assert.deepEqual(await store.read(reg.merchantId), {
      ownerPhone: PHONE_A,
      dailyReport: true,
      verified: false,
      version: 1,
      codeHash: null,
      codeExpires: 0,
      attempts: 0,
      sentAt: 0,
    });
    assert.deepEqual(await store.due(DAY, 10), []);

    // Verify conflict leaves existing row intact.
    await assert.rejects(
      runtime.merchant.registerWithDailyReport({
        email: 'PG-OWNER@example.test',
        password: 'strong-password',
        merchantName: 'Dup',
        ownerPhone: PHONE_B,
        dailyReport: true,
      }),
      { code: 'conflict' },
    );

    // Verify atomic rollback when daily_report_settings insert fails.
    await ownerPool.query("ALTER TABLE rencash.daily_report_settings ADD CONSTRAINT reject_phone CHECK (owner_phone <> '+573999999999')");
    await assert.rejects(
      runtime.merchant.registerWithDailyReport({
        email: 'pg-rollback@example.test',
        password: 'strong-password',
        merchantName: 'Rollback',
        ownerPhone: '+573999999999',
        dailyReport: true,
      }),
      { code: 'unavailable' },
    );
    assert.equal((await ownerPool.query('SELECT count(*)::int AS n FROM public."user" WHERE email = $1', ['pg-rollback@example.test'])).rows[0].n, 0);
    await ownerPool.query('ALTER TABLE rencash.daily_report_settings DROP CONSTRAINT reject_phone');

    // CAS update to verified.
    assert.equal(await store.write(reg.merchantId, 0, {
      ownerPhone: PHONE_A, dailyReport: true, verified: false, codeHash: null, codeExpires: 0, attempts: 0, sentAt: 0,
    }), false);
    assert.equal(await store.write(reg.merchantId, 1, {
      ownerPhone: PHONE_A, dailyReport: true, verified: true, codeHash: null, codeExpires: 0, attempts: 0, sentAt: 0,
    }), true);
    assert.equal((await store.read(reg.merchantId)).version, 2);

    // Zero-sale merchant.
    const zero = await runtime.merchant.registerWithDailyReport({
      email: 'pg-zero@example.test',
      password: 'strong-password',
      merchantName: 'Zero',
      ownerPhone: PHONE_B,
      dailyReport: true,
    });
    assert.equal(await store.write(zero.merchantId, 1, {
      ownerPhone: PHONE_B, dailyReport: true, verified: true, codeHash: null, codeExpires: 0, attempts: 0, sentAt: 0,
    }), true);

    // Seed secret version + collections covering Colombia midnight boundaries and sentinel.
    const secretRef = randomUUID();
    await ownerPool.query(
      'INSERT INTO rencash.factus_secret_versions (merchant_id, secret_ref, encrypted) VALUES ($1, $2, $3)',
      [reg.merchantId, secretRef, Buffer.alloc(32, 1)],
    );
    const seed = async (amount, status, createdAt) => {
      await ownerPool.query(
        `INSERT INTO rencash.collection_attempts
           (merchant_id, id, request_id, reference_code, secret_ref, amount, status, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [reg.merchantId, randomUUID(), randomUUID(), randomUUID(), secretRef, amount, status, createdAt],
      );
    };
    await seed('1000.01', 'paid', '2026-12-12T04:59:59.999999Z');
    await seed('2000.02', 'paid', '2026-12-12T05:00:00.000000Z');
    await seed('3000.08', 'paid', '2026-12-13T04:59:59.999999Z');
    await seed('4000.04', 'paid', '2026-12-13T05:00:00.000000Z');
    await seed('5000.00', 'ready', '2026-12-12T12:00:00Z');
    await seed('6000.00', 'pending_verification', '2026-12-12T12:00:00Z');
    await seed('7000.00', 'paid', '1970-01-01T00:00:00Z');

    const due = await store.due(DAY, 10);
    assert.deepEqual(
      due,
      [
        { merchantId: reg.merchantId, ownerPhone: PHONE_A, count: 2, amount: '5000.10' },
        { merchantId: zero.merchantId, ownerPhone: PHONE_B, count: 0, amount: '0.00' },
      ].sort((a, b) => (a.merchantId < b.merchantId ? -1 : a.merchantId > b.merchantId ? 1 : 0)),
    );

    // Concurrent rate limits: exactly 3 of 6 succeed under advisory lock.
    const limits = await Promise.all(Array.from({ length: 6 }, (_, i) => store.limit(PHONE_A, 1000 + i)));
    assert.equal(limits.filter(Boolean).length, 3);
    assert.equal(await store.limit(PHONE_A, 1000 + HOUR_MS - 1), false);
    assert.equal(await store.limit(PHONE_A, 1000 + HOUR_MS), true);

    // Concurrent claims: exactly 1 succeeds.
    const claims = await Promise.all([
      store.claim(reg.merchantId, DAY, PHONE_A),
      store.claim(reg.merchantId, DAY, PHONE_A),
      store.claim(reg.merchantId, DAY, PHONE_A),
    ]);
    assert.equal(claims.filter(Boolean).length, 1);
    assert.equal((await store.due(DAY, 10)).length, 1);

    await store.finish(reg.merchantId, DAY, 'sent');
    await store.finish(reg.merchantId, DAY, 'review');
    assert.equal(
      (await ownerPool.query('SELECT status FROM rencash.daily_report_deliveries WHERE merchant_id = $1 AND day = $2::date', [reg.merchantId, DAY])).rows[0].status,
      'sent',
    );

    // Inactive merchant cannot be returned by due() or claimed.
    await ownerPool.query('UPDATE rencash.merchants SET active = false WHERE id = $1', [zero.merchantId]);
    assert.deepEqual(await store.due(DAY, 10), []);
    assert.equal(await store.claim(zero.merchantId, DAY, PHONE_B), false);

    // Re-enable merchant and verify phone mismatch / disable block claim(), and review status persists.
    await ownerPool.query('UPDATE rencash.merchants SET active = true WHERE id = $1', [zero.merchantId]);
    assert.equal(await store.claim(zero.merchantId, DAY, PHONE_A), false);
    assert.equal(await store.claim(zero.merchantId, DAY, PHONE_B), true);
    await store.finish(zero.merchantId, DAY, 'review');
    assert.equal(
      (await ownerPool.query('SELECT status FROM rencash.daily_report_deliveries WHERE merchant_id = $1 AND day = $2::date', [zero.merchantId, DAY])).rows[0].status,
      'review',
    );
  } finally {
    await runtimePool.end();
    await ownerPool.end();
  }
});
