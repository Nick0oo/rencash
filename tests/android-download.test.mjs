import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

test('the Android download and checksum describe one build without exposing raw segments', async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'rencash-apk-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const bytes = Buffer.from('PK\x03\x04fixture APK Sig Block 42');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const apk = join(tmp, 'fixture.apk');
  writeFileSync(apk, bytes);
  const folder = execFileSync(process.execPath, [resolve('scripts/android-download.mjs'), apk],
    { cwd: tmp, encoding: 'utf8' }).trim();
  const site = join(tmp, folder);
  const worker = new Miniflare(convertV4MiniflareOptions({ workers: [{
    name: 'download-check',
    compatibilityDate: '2026-11-01',
    modules: true,
    script: readFileSync(join(site, '_worker.js'), 'utf8'),
    serviceBindings: {
      ASSETS(request) {
        const path = new URL(request.url).pathname;
        if (![`/_android/${hash}/release.json`, `/_android/${hash}/0.bin`].includes(path))
          return new Response(null, { status: 404 });
        return new Response(readFileSync(join(site, path)));
      },
    },
  }] }));
  t.after(() => worker.dispose());
  const get = path => worker.dispatchFetch('https://download.example/' + path);
  const file = await get('Rencash.apk');
  assert.equal(file.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
  assert.equal(await (await get('SHA256SUMS.txt')).text(), hash + '  Rencash.apk\n');
  assert.equal((await get('_android/' + hash + '/0.bin')).status, 404);
  assert.equal((await get('healthz')).status, 404);
});
