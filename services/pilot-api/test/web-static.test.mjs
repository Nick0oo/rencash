import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {withExpoWeb} from '../src/web-static.mjs';

const directory = fileURLToPath(new URL('../../../public', import.meta.url)).replace(/[\\/]$/, '');
const serve = withExpoWeb(() => new Response('API', {status: 401}), directory);
const request = (path) => serve(new Request('https://shop.example' + path));

test('web bundles compress only for clients that accept gzip', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'rencash-web-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const script = 'console.log("Rencash");'.repeat(1000);
  await writeFile(join(directory, 'app.js'), script);
  const fetchWeb = withExpoWeb(() => new Response(null, {status: 404}), directory);
  const get = encoding => fetchWeb(new Request('https://shop.example/app.js', {headers: {'accept-encoding': encoding}}));
  const zipped = await get('br, gzip');
  assert.equal(zipped.headers.get('content-encoding'), 'gzip');
  assert.equal(zipped.headers.get('vary'), 'Accept-Encoding');
  assert.equal(zipped.headers.get('content-length'), null);
  assert.equal(gunzipSync(await zipped.arrayBuffer()).toString(), script);
  const plain = await get('gzip;q=0');
  assert.equal(plain.headers.get('content-encoding'), null);
  assert.equal(await plain.text(), script);
});

test('web entry points load the app shell, while authenticated routes still reach the API', async () => {
  for (const path of ['/', '/ingresar', '/conectar', '/cobrar', '/settings', '/historial', '/cobro/aa7fab45-266a-4f86-9826-07ae21bfd82e']) {
    const response = await request(path);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /apple-touch-icon/);
  }
  assert.equal((await request('/v1/merchant/collections')).status, 401);
  assert.equal((await request('/missing.asset')).status, 404);
});

test('standalone web app advertises a working start URL and correct icon dimensions', async () => {
  const manifest = await request('/manifest.webmanifest');
  assert.match(manifest.headers.get('content-type'), /^application\/manifest\+json/);
  const config = await manifest.json();
  assert.equal(config.display, 'standalone');
  assert.equal((await request(config.start_url)).status, 200);
  for (const { src, sizes } of [...config.icons, {src:'/apple-touch-icon.png',sizes:'180x180'}]) {
    const response = await request(src);
    assert.equal(response.headers.get('content-type'), 'image/png');
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.readUInt32BE(16) + 'x' + bytes.readUInt32BE(20), sizes);
  }
});
