import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { betterAuth } from 'better-auth';
import { createApplication } from '../src/composition.mjs';

const fixturePort = process.env.RENCASH_REGISTRATION_FIXTURE_PORT;

test('fresh PostgreSQL bootstrap supports public registration, duplicate protection and merchant login', {
  skip: !fixturePort && 'Set RENCASH_REGISTRATION_FIXTURE_PORT to a fresh disposable fixture cluster',
}, async t => {
  const port = Number(fixturePort);
  assert.ok(/^\d+$/.test(fixturePort) && port > 1023 && port <= 65535 && port !== 55449);
  const origin = 'https://merchant.example';
  const secret = randomBytes(48).toString('base64url');
  const runtimePassword = randomBytes(32).toString('hex');
  const owner = `postgresql://fixture@127.0.0.1:${port}/postgres`;
  const env = {
    AUTH_SECRET: secret,
    DATABASE_OWNER_URL: owner,
    DATABASE_URL: `postgresql://rencash_pilot_runtime:${runtimePassword}@127.0.0.1:${port}/postgres`,
    RENCASH_ORIGIN: origin,
    VAULT_KEY_HEX: randomBytes(32).toString('hex'),
  };
  execFileSync(process.execPath, [fileURLToPath(new URL('../src/bootstrap.mjs', import.meta.url))], { env: { ...process.env, ...env }, timeout: 30000 });
  const orders = [];
  let paid = false;
  // The server uses its real HTTPS gateway. Only the external provider is replaced.
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const endpoint = new URL(url);
    if (endpoint.origin !== 'https://pay-api-sandbox.factus.com.co') throw Error('Unexpected transport');
    if (endpoint.pathname === '/auth') return Response.json({token: 'fixture'});
    if (init.method === 'POST') orders.push(JSON.parse(init.body));
    const {reference_code, amount} = orders[0];
    const qr = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';
    return Response.json({status: 'success', data: {
      reference_code, amount, status: paid ? 'paid' : 'ready', qr: paid ? null : qr,
      qr_expires_at: new Date(Date.now() + 1200_000).toISOString(), collected_at: paid ? new Date().toISOString() : null,
    }});
  });
  const pool = new pg.Pool({ connectionString: owner });
  const app = await createApplication(env);
  const request = (path, { method = 'POST', body, token } = {}) => app.fetch(new Request(`${origin}/v1/merchant/${path}`, {
    method,
    headers: { ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
    ...(body && { body: JSON.stringify(body) }),
  }));
  const registration = { email: '  Nuevo@Example.Test ', password: 'Una clave segura', merchantName: '  Almacén Bogotá  ' };

  try {
    const initial = await pool.query(`SELECT count(*)::int AS users FROM public."user"`);
    assert.deepEqual(initial.rows[0], { users: 0 });

    for (const body of [{ ...registration, email: 'malformed@' }, { ...registration, password: 'short' }, { ...registration, merchantName: '   ' }]) {
      assert.equal((await request('register', { body })).status, 400);
    }
    const concurrent = await Promise.all([request('register', { body: registration }), request('register', { body: registration })]);
    assert.deepEqual(concurrent.map(response => response.status).sort(), [201, 409]);
    const created = concurrent.find(response => response.status === 201);
    assert.equal(created.headers.get('set-cookie'), null);
    const { merchantId } = await created.json();
    assert.match(merchantId, /^[a-f\d-]{36}$/);
    assert.deepEqual(await concurrent.find(response => response.status === 409).json(), { error: { code: 'conflict' } });
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM public.session')).rows[0].count, 0);
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM rencash.merchant_memberships')).rows[0].count, 1);

    const response = await request('session', { body: { email: 'nuevo@example.test', password: registration.password } });
    assert.equal(response.status, 200);
    const { token, merchant } = await response.json();
    assert.deepEqual(merchant, { id: merchantId, name: 'Almacén Bogotá', role: 'admin' });
    const sessionLifetime = await pool.query('SELECT extract(epoch FROM ("expiresAt" - "createdAt"))::int AS seconds FROM public.session WHERE token = $1', [token]);
    assert.equal(sessionLifetime.rows[0].seconds, 8 * 60 * 60);
    assert.deepEqual(await (await request('session', { method: 'GET', token })).json(), { merchant });
    await t.test('onboarding, retries, private notes, and verified payment history', async () => {
      const status = async () => (await request('factus', {method: 'GET', token})).json();
      assert.equal((await status()).configured, false);
      const credentials = {email: 'fixture@example.test', password: randomUUID()};
      assert.equal((await request('factus/credentials', {method: 'PUT', token, body: credentials})).status, 200);
      assert.equal((await (await request('factus/check', {token})).json()).connection, 'connected');
      const {url, key} = await (await request('factus/webhook', {token})).json();
      const body = {amount:'20000', note:'Café de la casa', requestId:randomUUID()};
      const created = await request('collections', {token, body});
      assert.equal(created.status, 201);
      const {id} = await created.json();
      assert.equal((await request('collections', {token, body})).status, 200);
      assert.equal(orders.length, 1);
      assert.deepEqual(Object.keys(orders[0]).sort(), ['amount','expiration','reference_code']);
      const history = async filter => (await request('collections?' + filter, {method:'GET',token})).json();
      const summary = async () => (await request('summary?period=today', {method:'GET',token})).json();
      const page = await history('status=ready&q=' + encodeURIComponent('CAFÉ'));
      assert.equal(page.items[0].note, body.note);
      assert.equal(page.items[0].id, id);
      assert.equal(Object.hasOwn(page.items[0], 'qr'), false);
      assert.equal((await summary()).openAmount, '20000.00');
      const callback = await app.fetch(new Request(url + '?key=' + key, {
        method: 'POST', headers: {'content-type':'application/json'},
        body: JSON.stringify({data:{...orders[0],status:'paid'}}),
      }));
      assert.equal(callback.status, 200);
      assert.equal((await app.processPendingReceipts()).verified, 0);
      assert.equal((await status()).webhook, 'unknown');
      assert.equal((await summary()).paidAmount, '0.00');
      paid = true;
      assert.equal((await app.processPendingReceipts()).verified, 1);
      assert.equal((await status()).webhook, 'verified');
      assert.equal((await history('status=paid')).items[0].id, id);
      assert.equal((await history('status=ready')).items.length, 0);
      const confirmed = await summary();
      assert.equal(confirmed.paidAmount, '20000.00');
      assert.equal(confirmed.openAmount, '0.00');
    });

    await t.test('merchant summaries and history use Bogotá calendar days', async () => {
      const { rows: [{ today }] } = await pool.query(`
        WITH local_day AS (SELECT (statement_timestamp() AT TIME ZONE 'America/Bogota')::date AS today),
        secret AS (SELECT secret_ref FROM rencash.collection_attempts WHERE merchant_id = $1 LIMIT 1),
        samples (day_offset, amount, status, lifetime) AS (VALUES
          (interval '0', '20000.01', 'paid', NULL::interval),
          (interval '-6 days', '20000.02', 'paid', NULL),
          (interval '-6 days -1 microsecond', '20000.04', 'paid', NULL),
          (interval '-29 days', '20000.08', 'paid', NULL),
          (interval '-29 days -1 microsecond', '20000.16', 'paid', NULL),
          (interval '1 day', '20000.32', 'paid', NULL),
          (NULL, '20000.64', 'paid', NULL),
          (interval '0', '20000.32', 'ready', interval '1 hour'),
          (interval '-1 day', '20000.64', 'ready', NULL),
          (interval '0', '20000.16', 'ready', interval '-1 second'),
          (interval '0', '20000.50', 'pending_verification', NULL)
        ), inserted AS (
          INSERT INTO rencash.collection_attempts
            (merchant_id, id, request_id, reference_code, secret_ref, amount, status, created_at, expires_at)
          SELECT $1, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), secret_ref, amount, status,
            coalesce((today + day_offset) AT TIME ZONE 'America/Bogota', '1970-01-01T00:00:00Z'::timestamptz),
            statement_timestamp() + lifetime
          FROM local_day CROSS JOIN secret CROSS JOIN samples
        )
        SELECT to_char(today, 'YYYY-MM-DD') AS today FROM local_day`, [merchantId]);
      const periods = [['today', 1, '40000.01', 2, '20000.32', 1], ['week', 7, '60000.03', 3, '40000.96', 2], ['month', 30, '100000.15', 5, '40000.96', 2]];
      const dailyPayments = { 0: ['40000.01', 2], 6: ['20000.02', 1], 7: ['20000.04', 1], 29: ['20000.08', 1] };
      const summary = async (period, sessionToken = token) => {
        const result = await request(`summary?period=${period}`, { method: 'GET', token: sessionToken });
        assert.equal(result.status, 200);
        return result.json();
      };
      for (const [period, length, paidAmount, paidCount, openAmount, openCount] of periods) {
        const days = Array.from({ length }, (_, index) => {
          const offset = length - index - 1;
          const date = new Date(Date.parse(today) - offset * 86_400_000).toISOString().slice(0, 10);
          const [amount, count] = dailyPayments[offset] ?? ['0.00', 0];
          return { date, amount, count };
        });
        assert.deepEqual(await summary(period), { period, paidAmount, paidCount, openAmount, openCount, pendingCount: 1, expiredCount: 1, days });
        const history = await request(`collections?status=paid&period=${period}`, { method: 'GET', token });
        assert.equal(history.status, 200);
        assert.equal((await history.json()).items.length, paidCount);
      }
      const other = { ...registration, email: 'isolated@example.test' };
      assert.equal((await request('register', { body: other })).status, 201);
      const { token: otherToken } = await (await request('session', { body: other })).json();
      assert.ok(otherToken);
      assert.deepEqual(await summary('today', otherToken), {
        period: 'today', paidAmount: '0.00', paidCount: 0, openAmount: '0.00', openCount: 0, pendingCount: 0, expiredCount: 0,
        days: [{ date: today, amount: '0.00', count: 0 }],
      });
    });
    assert.equal((await request('session', { method: 'DELETE', token })).status, 204);
    assert.equal((await request('session', { method: 'GET', token })).status, 401);

    const setup = betterAuth({ database: pool, secret, baseURL: origin, emailAndPassword: { enabled: true, autoSignIn: false }, logger: { disabled: true } });
    const existing = await setup.api.signUpEmail({ body: { email: 'existing@example.test', password: registration.password, name: 'Existing user' } });
    assert.equal((await request('register', { body: { ...registration, email: 'EXISTING@example.test' } })).status, 409);
    assert.equal((await request('session', { body: { email: existing.user.email, password: registration.password } })).status, 401);
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM public.session WHERE "userId" = $1', [existing.user.id])).rows[0].count, 0);
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM rencash.merchant_memberships WHERE user_id = $1', [existing.user.id])).rows[0].count, 0);

    await pool.query("ALTER TABLE rencash.merchants ADD CHECK (name <> 'rejected fixture')");
    const failed = await request('register', { body: { ...registration, email: 'retry@example.test', merchantName: 'rejected fixture' } });
    assert.equal(failed.status, 503);
    assert.deepEqual(await failed.json(), { error: { code: 'unavailable' } });
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM public."user" WHERE email = $1', ['retry@example.test'])).rows[0].count, 0);
    assert.equal((await request('register', { body: { ...registration, email: 'retry@example.test' } })).status, 201);
  } finally {
    await app.close();
    await pool.end();
  }
});
