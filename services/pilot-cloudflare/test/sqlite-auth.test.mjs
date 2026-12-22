import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createSqliteAuth } from '../src/sqlite-auth.mjs';

test('Cloudflare sign-in scopes accounts, stores no raw tokens and revokes across restarts', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      return { toArray: () => rows };
    },
  };
  const auth = createSqliteAuth(sql);
  const first = { email: 'cafe@example.test', merchantName: 'Café', password: 'test-account-1' };
  const second = { ...first, email: 'tienda@example.test', merchantName: 'Tienda' };
  await assert.rejects(auth.register({ ...first, password: 'short' }), { code: 'invalid_input' });
  const { merchantId } = await auth.register(first);
  await auth.register(second);
  await assert.rejects(auth.register({ ...first, email: 'CAFE@example.test' }), { code: 'conflict' });
  assert.equal(await auth.signIn({ ...first, password: 'wrong password' }), null);
  const a = await auth.signIn(first),
    b = await auth.signIn(second);
  const next = createSqliteAuth(sql);
  assert.deepEqual(next.verifySession(a.token)?.userId, a.userId);
  assert.equal(next.memberships(a.userId)[0].id, merchantId);
  assert.notEqual(next.memberships(b.userId)[0].id, merchantId);
  assert.equal(next.loadAccess(a.userId).memberships[0].merchantId, merchantId);
  assert.equal(db.prepare('SELECT count(*) n FROM sessions WHERE digest=?').get(a.token).n, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM merchants WHERE password_hash=?').get(first.password).n, 0);
  next.revokeSession(a.token);
  assert.equal(auth.verifySession(a.token), null);
  assert.ok(auth.verifySession(b.token));
  db.exec('UPDATE sessions SET expires=0');
  assert.equal(auth.verifySession(b.token), null);
});
