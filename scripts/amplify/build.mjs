import { buildWeb } from '../build-web.mjs';
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

export function apiOrigin(value) {
  if (!URL.canParse(value) || !value.startsWith('https://') || new URL(value).origin !== value) {
    throw new Error('RENCASH_API_ORIGIN debe ser un origen HTTPS sin credenciales, ruta ni barra final.');
  }
  return value;
}

export function packageWeb(web, output, origin) {
  const compute = join(output, 'compute/default');
  mkdirSync(compute, { recursive: true });
  copyFileSync(join(web, 'index.html'), join(compute, 'index.html'));
  copyFileSync(new URL('./server.mjs', import.meta.url), join(compute, 'server.mjs'));
  writeFileSync(join(compute, 'origin.txt'), apiOrigin(origin));
  cpSync(web, join(output, 'static'), {
    recursive: true,
    filter: path => !/^_android$|\.apk$/i.test(basename(path)),
  });

  const target = { kind: 'Compute', src: 'default' };
  const expo = JSON.parse(readFileSync('node_modules/expo/package.json', 'utf8'));
  const manifest = {
    version: 1,
    framework: { name: 'expo', version: expo.version },
    routes: [
      { path: '/v1/*', target },
      { path: '/healthz', target },
      { path: '/_expo/*', target: { kind: 'Static' } },
      { path: '/assets/*', target: { kind: 'Static' } },
      { path: '/*.*', target: { kind: 'Static' } },
      { path: '/*', target },
    ],
    computeResources: [{ name: 'default', runtime: 'nodejs24.x', entrypoint: 'server.mjs' }],
  };
  writeFileSync(join(output, 'deploy-manifest.json'), JSON.stringify(manifest, null, 2));
}

if (import.meta.main) {
  const origin = apiOrigin(process.env.RENCASH_API_ORIGIN);
  const web = resolve('dist/amplify-web');
  const output = resolve('.amplify-hosting');
  buildWeb(web);
  rmSync(output, { recursive: true, force: true });
  packageWeb(web, output, origin);
}
