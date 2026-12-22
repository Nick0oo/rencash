import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { packageApk } from './package-apk.mjs';

// Build an isolated Pages deployment so updates never include an older APK
// or require a release on GitHub. Only explicitly supplied APKs are served.
const files = process.argv.slice(2);
if (![1, 3].includes(files.length)) throw Error('Provide signed APKs: Pro [Local Libre]');
const names = ['Rencash.apk', 'Rencash-Local.apk', 'Rencash-Libre.apk'];
mkdirSync('dist', { recursive: true });
const directory = mkdtempSync('dist/android-download-');
const releases = files.map((file, i) => ({name: names[i], hash: packageApk(file, directory).split('/')[2]}));
if (new Set(releases.map(r => r.hash)).size !== releases.length) throw Error('Each edition needs a different APK');
const stream = readFileSync(new URL('../services/pilot-cloudflare/src/android.mjs', import.meta.url), 'utf8');
writeFileSync(join(directory, '_worker.js'), stream.replace(/^export /, '') + `
const releases = ${JSON.stringify(releases)};
export default {
  async fetch(request, env) {
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
    const path = new URL(request.url).pathname;
    if (path === '/SHA256SUMS.txt') {
      const sums = releases.map(r => r.hash + '  ' + r.name + '\\n').join('');
      return new Response(request.method === 'HEAD' ? null : sums, {
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    const release = releases.find(r => path === '/' + r.name);
    if (!release) return new Response(null, { status: 404 });
    const response = await downloadAndroid(request, env.ASSETS, release.hash);
    if (response.ok) response.headers.set('Content-Disposition', 'attachment; filename="' + release.name + '"');
    response.headers.set('Cache-Control', 'no-store');
    return response;
  },
};
`);
console.log(directory);
