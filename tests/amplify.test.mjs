import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { apiOrigin, packageWeb } from '../scripts/amplify/build.mjs';

const origin = 'https://api.example.test';

test('Amplify requires a canonical HTTPS origin and never echoes invalid values', () => {
  assert.equal(apiOrigin(origin), origin);
  for (const bad of [undefined, '', 'http://api.test', 'https://user:secret@api.test', origin + '/',
    origin + '/v1', origin + '?secret', origin + '#secret', origin + '/..']) {
    assert.throws(() => apiOrigin(bad), /^Error: RENCASH_API_ORIGIN [^:]*$/);
  }
});

test('Amplify packages a standalone compute handler and isolates Expo assets', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'rencash-amplify-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const web = join(dir, 'web');
  const output = join(dir, '.amplify-hosting');
  mkdirSync(join(web, '_android'), { recursive: true });
  writeFileSync(join(web, '_android/private.txt'), 'excluded');
  writeFileSync(join(web, 'index.html'), 'Expo');
  writeFileSync(join(web, 'favicon.ico'), 'icon');
  packageWeb(web, output, origin);
  assert.deepEqual(readdirSync(join(output, 'static')).sort(), ['favicon.ico', 'index.html']);
  const manifest = JSON.parse(readFileSync(join(output, 'deploy-manifest.json')));
  assert.deepEqual(manifest.routes.slice(0, 2).map(r => r.path), ['/v1/*', '/healthz']);
  assert.equal(manifest.routes.at(-1).path, '/*');
  const entry = join(output, 'compute/default', manifest.computeResources[0].entrypoint);
  const { createApp } = await import(pathToFileURL(entry));
  const calls = [];
  const server = createApp(async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/redirect')) return Response.redirect('https://elsewhere.test');
    if (url.endsWith('/error')) throw Error('private');
    if (url.endsWith('/denied')) return Response.json({ detail: 'private' }, { status: 401 });
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    return Response.json({ status: 'ok' }, { headers: { 'set-cookie': 'private=1' } });
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const request = (path, init) => fetch('http://127.0.0.1:' + server.address().port + path, init);
  for (const path of ['/', '/ingresar', '/settings', '/conectar', '/cobrar', '/cobro/abc-123', '/historial/']) {
    assert.equal(await (await request(path)).text(), 'Expo');
  }
  for (const path of ['/private', '//evil.test', '/v1/%2fsecret', '/v1/a%5cb', '/unknown']) {
    assert.equal((await request(path)).status, 404);
  }
  assert.equal((await request('/v1/test', { method: 'POST', body: 'x'.repeat(16385) })).status, 413);
  assert.equal(calls.length, 0);
  const path = '/v1/merchant/collections?q=a%20b';
  const response = await request(path, {
    method: 'POST', body: '{}',
    headers: { authorization: 'Bearer token', cookie: 'private=1', 'content-type': 'application/json', 'x-forwarded-host': 'evil.test' },
  });
  assert.equal(calls[0].url, origin + path);
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[0].init.body.toString(), '{}');
  assert.deepEqual(Object.fromEntries(calls[0].init.headers), { authorization: 'Bearer token', 'content-type': 'application/json' });
  assert.equal(response.headers.get('set-cookie'), null);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await response.json(), { status: 'ok' });
  assert.equal((await request('/v1/merchant/session', { method: 'DELETE' })).status, 204);
  assert.equal((await request('/healthz')).status, 200);
  assert.equal(calls.at(-1).url, origin + '/healthz');
  for (const [name, status] of [['redirect', 502], ['error', 502], ['denied', 401]]) {
    const failure = await request('/v1/' + name);
    assert.equal(failure.status, status);
    assert.doesNotMatch(await failure.text(), /private/);
  }
});
