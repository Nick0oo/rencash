import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkReady } from '../src/readiness.mjs';

function fixture({ rejectAt, failAt, rollbackFails = false, releaseFails = false } = {}) {
  const queries = [];
  let releases = 0;
  return { queries, get releases() { return releases; }, pool: { async connect() {
    return { async query(sql) {
      queries.push(sql);
      if (sql === 'ROLLBACK' && rollbackFails) throw new Error('private cleanup detail');
      if (sql.includes(failAt ?? '\0')) throw new Error('private database detail');
      if (sql.includes(rejectAt ?? '\0')) return { rows: [{ ok: false }] };
      return { rows: [{ ok: true }] };
    }, release(discard) { releases++; assert.equal(discard, true); if (releaseFails) throw new Error('private release detail'); } };
  } } };
}

test('accepts a safe profile', async () => {
  const db = fixture({ failAt: 'JOIN public."user"' });
  assert.equal(await checkReady({ pool: db.pool }), true);
  assert.equal(db.queries[0], 'BEGIN READ ONLY');
  assert.equal(db.queries.at(-1), 'ROLLBACK');
  assert.equal(db.releases, 1);
});

for (const [name, rejectAt] of [
  ['unsafe role', 'pg_roles'],
  ['missing persistent relation', 'pg_class'],
  ['missing required effective right', 'pg_class'],
  ['excessive effective right', 'pg_class'],
]) {
  test(`rejects ${name}`, async () => {
    const db = fixture({ rejectAt });
    await assert.rejects(checkReady({ pool: db.pool }), { message: 'Database readiness unavailable' });
    assert.equal(db.queries.at(-1), 'ROLLBACK');
    assert.equal(db.releases, 1);
  });
}

test('sanitizes query and cleanup failures and discards the connection', async () => {
  for (const state of [{ failAt: 'pg_roles' }, { rollbackFails: true }, { releaseFails: true }]) {
    const db = fixture(state);
    await assert.rejects(checkReady({ pool: db.pool }), { message: 'Database readiness unavailable' });
    assert.equal(db.releases, 1);
  }
});
