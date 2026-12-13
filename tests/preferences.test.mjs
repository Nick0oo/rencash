import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaults, displayMode, readPreferences } from '../theme/preferences.ts';

test('a missing, invalid or obsolete preference never blocks the app', () => {
  for (const value of [null, '', 'false', 'null', '[]', '{', '{"appearance":"sepia","period":4,"hideOnReturn":"true"}']) {
    assert.deepEqual(readPreferences(value), defaults);
  }
});

test('system follows appearance changes and explicit choices override them', () => {
  for (const mode of ['light', 'dark', undefined, null]) {
    assert.equal(displayMode('system', mode), mode ?? 'light');
    assert.equal(displayMode('light', mode), 'light');
    assert.equal(displayMode('dark', mode), 'dark');
  }
});

test('only device preferences survive a round trip, with independent fallbacks', () => {
  for (const appearance of ['system', 'light', 'dark']) {
    for (const period of ['today', 'week', 'month']) {
      const value = { appearance, period, hideOnReturn: true };
      assert.deepEqual(readPreferences(JSON.stringify({ ...value, token: 'discard' })), value);
    }
  }
  assert.deepEqual(readPreferences('{"appearance":"invalid","period":"month","hideOnReturn":true}'),
    { appearance: 'system', period: 'month', hideOnReturn: true });
});
