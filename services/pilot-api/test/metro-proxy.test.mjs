import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { withExpoMetro } from '../src/metro-proxy.mjs';

test('one HTTPS origin serves Expo Go and the web app while preserving private API routes', async () => {
  const seen = [];
  const metro = createServer((request, response) => {
    seen.push({ url: request.url, headers: request.headers });
    response.setHeader('set-cookie', 'metro=private');
    response.end('metro');
  });
  metro.listen(0, '127.0.0.1');
  await once(metro, 'listening');

  const app = request => new Response('app', { status: request.url.endsWith('/assets/native.png') ? 404 : 200 });
  const dispatch = withExpoMetro(app, metro.address().port);
  const get = (path, options) => dispatch(new Request('https://rencash.example' + path, options));
  try {
    for (const path of ['/', '/ingresar', '/_expo/static/js/web/entry.js', '/v1/merchant/a.bundle']) {
      assert.equal(await (await get(path)).text(), 'app');
    }
    const manifest = await get('/', { headers: { 'expo-platform': 'ios', authorization: 'Bearer private', cookie: 'private=1' } });
    assert.equal(await manifest.text(), 'metro');
    assert.equal(manifest.headers.has('set-cookie'), false);
    assert.equal(seen[0].headers['expo-platform'], 'ios');
    assert.equal(seen[0].headers.authorization, undefined);
    assert.equal(seen[0].headers.cookie, undefined);
    for (const path of ['/_expo/open?runtime=expo', '/node_modules/expo-router/entry.bundle?platform=android', '/assets/native.png']) {
      assert.equal(await (await get(path)).text(), 'metro');
      assert.equal(seen.at(-1).url, path);
    }
    assert.equal(await (await get('/_expo/open', { method: 'POST' })).text(), 'app');
  } finally {
    metro.close();
    await once(metro, 'close');
  }
});
