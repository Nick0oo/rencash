import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { packageApk } from './package-apk.mjs';

// Build an isolated Pages deployment so updates never include an older APK
// or require a release on GitHub. Only the two public paths are served.
if (!process.argv[2]) throw Error('Specify the path to a signed APK');
mkdirSync('dist', { recursive: true });
const directory = mkdtempSync('dist/android-download-');
const hash = packageApk(process.argv[2], directory).split('/')[2];
const stream = readFileSync(new URL('../services/pilot-cloudflare/src/android.mjs', import.meta.url), 'utf8');
writeFileSync(join(directory, '_worker.js'), stream.replace(/^export /, '') + `
const hash = '${hash}';
export default {
  async fetch(request, env) {
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
    const path = new URL(request.url).pathname;
    if (path === '/SHA256SUMS.txt') {
      return new Response(request.method === 'HEAD' ? null : hash + '  Rencash.apk\\n', {
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    if (path !== '/Rencash.apk') return new Response(null, { status: 404 });
    const response = await downloadAndroid(request, env.ASSETS, hash);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  },
};
`);
console.log(directory);
