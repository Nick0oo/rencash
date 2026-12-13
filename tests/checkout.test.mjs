import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClient } from '../components/merchant-pilot/api.ts';
import { createAttempts } from '../components/merchant-pilot/attempts.ts';
import {
  canonicalAmount,
  dateLabel,
  editAmount,
  money,
  stateOf,
} from '../components/merchant-pilot/money.ts';

test('the keypad preserves fractional COP and never silently rounds an invalid amount', () => {
  const type = (text) => [...text].reduce(editAmount, '');
  assert.equal(type('00010000,505'), '10000,50');
  assert.equal(canonicalAmount(type('10000,')), '10000');
  assert.equal(canonicalAmount(type('10000,05')), '10000.05');
  assert.equal(canonicalAmount('1234.500,99'), '');
  assert.equal(editAmount('12345678', '9'), '12345678');
  assert.equal(editAmount('12345', 'delete'), '1234');
  assert.equal(money('12500.50'), '$12.500,5');
});

test('expiration hides a ready QR without downgrading paid or pending charges', () => {
  const now = Date.parse('2026-10-15T21:00:00Z');
  const charge = { status: 'ready', expiresAt: new Date(now).toISOString() };
  assert.equal(stateOf(charge, now - 1), 'ready');
  assert.equal(stateOf(charge, now), 'expired');
  for (const status of ['paid', 'pending_verification'])
    assert.equal(stateOf({ ...charge, status }, now + 1), status);
  assert.match(dateLabel(null), /fecha no disponible/);
});

test('registration sends only account fields and history escapes search and retains pagination filters', async () => {
  const seen = [];
  const client = createClient('https://merchant.test', async (url, init) => {
    seen.push({ url: new URL(url), init });
    return Response.json({});
  });
  const input = { merchantName: 'Café', email: 'merchant@example.test', password: randomUUID() };
  await client.register(input);
  assert.equal(seen[0].url.pathname, '/v1/merchant/register');
  assert.deepEqual(JSON.parse(seen[0].init.body), input);
  assert.equal(seen[0].init.headers.Authorization, undefined);
  const filters = { q: 'Café & té #2', status: 'paid', cursor: 'opaque' };
  await client.history('session', filters);
  assert.equal(seen[1].url.pathname, '/v1/merchant/collections');
  assert.deepEqual(Object.fromEntries(seen[1].url.searchParams), filters);
  assert.equal(seen[1].init.headers.Authorization, 'Bearer session');
});

test('unconfirmed cash requests survive a restart with exactly the same private note and reference', async () => {
  const data = new Map();
  const store = {
    set: async (k, v) => data.set(k, v),
    get: async (k) => data.get(k) ?? null,
    remove: async (k) => data.delete(k),
  };
  const posts = [];
  const manager = () =>
    createAttempts(store, 'shop', randomUUID, async (attempt) => {
      posts.push(attempt);
      if (posts.length === 1) throw Error('timeout');
      return { id: 'confirmed' };
    });
  const one = manager();
  await one.load();
  await assert.rejects(one.submit('12000', '  Café molido  '), /timeout/);
  const two = manager();
  const saved = await two.load();
  assert.equal(saved.active.note, 'Café molido');
  await two.submit('30000', 'a different order');
  assert.deepEqual(posts[0], posts[1]);
  await two.startNew();
  assert.ok(!JSON.stringify([...data.values()]).includes('Café molido'));
  const three = manager();
  await three.load();
  await assert.rejects(three.submit('12000', 'x'.repeat(141)));
  assert.equal(posts.length, 2);
});
