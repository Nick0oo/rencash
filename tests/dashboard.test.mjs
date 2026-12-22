import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '../components/merchant-pilot/api.ts';
import { closingReport, dayLabel } from '../components/merchant-pilot/summary.ts';
import { money } from '../components/merchant-pilot/money.ts';

test('drilling into the dashboard preserves period, status, search and pagination', async () => {
  const requests = [];
  const api = createClient('https://example.test', async (url, options) => {
    requests.push(new URL(url));
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer merchant-token');
    return Response.json({});
  });
  await api.summary('merchant-token', 'week');
  const filters = { period: 'week', status: 'paid', q: 'café y té', cursor: 'a+b/c=' };
  await api.history('merchant-token', filters);
  assert.equal(requests[0].pathname, '/v1/merchant/summary');
  assert.equal(requests[0].searchParams.get('period'), 'week');
  assert.equal(requests[1].pathname, '/v1/merchant/collections');
  assert.deepEqual(Object.fromEntries(requests[1].searchParams), filters);
});

test('shared reports use only the summary, with unambiguous dates, counts and COP amounts', () => {
  const summary = {
    paidAmount: '10500.50', paidCount: 1, openAmount: '24500', openCount: 2,
    pendingCount: 3, expiredCount: 4, note: 'private', id: 'internal',
    days: [{ date: '2026-12-31' }, { date: '2027-01-01' }],
  };
  const report = closingReport(summary, money);
  assert.match(report, /2026-12-31 al 2027-01-01/);
  assert.match(report, /Pagados \(1\) · \$10\.500,5/);
  assert.match(report, /Por pagar \(2\) · \$24\.500/);
  assert.match(report, /En revisión · 3\nVencidos · 4/);
  assert.doesNotMatch(report, /private|internal/);
  assert.match(dayLabel('2027-01-01'), /^1\s/);
  assert.doesNotMatch(closingReport({...summary,days:summary.days.slice(1)},money),/2026-12-31| al /);
});
