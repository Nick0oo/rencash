import assert from 'node:assert/strict';
import test from 'node:test';
import { translations, translateLibre, parseLibreLanguage } from '../components/libre/language-catalog.ts';

test('catalog covers each supported language with nonempty translations', () => {
  for (const [spanish, values] of Object.entries(translations)) {
    assert.equal(translateLibre('es', spanish), spanish);
    assert.ok(values.en.trim(), `English: ${spanish}`);
    assert.ok(values.zh.trim(), `Chinese: ${spanish}`);
    assert.match(values.zh, /[\u3400-\u9fff]/u, `Chinese characters: ${spanish}`);
    assert.doesNotMatch(values.en, /\?/u, `Unexpected replacement character: ${spanish}`);
    assert.equal(translateLibre('en', spanish), values.en);
    assert.equal(translateLibre('zh', spanish), values.zh);
  }
});

test('unknown and missing saved languages default to Spanish', () => {
  assert.equal(parseLibreLanguage(null), 'es');
  assert.equal(parseLibreLanguage('other'), 'es');
  assert.equal(parseLibreLanguage('en'), 'en');
  assert.equal(parseLibreLanguage('zh'), 'zh');
});
