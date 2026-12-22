import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { createGzip } from 'node:zlib';

const contentTypes = {
  '.apk': 'application/vnd.android.package-archive',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

export function withExpoWeb(apiFetch, directory) {
  if (!directory) return apiFetch;
  const root = resolve(directory);

  return async request => {
    const { pathname } = new URL(request.url);
    if (!['GET', 'HEAD'].includes(request.method) || /^\/(?:v1|integrations)(?:\/|$)/.test(pathname)) {
      return apiFetch(request);
    }

    let route;
    try { route = decodeURIComponent(pathname); }
    catch { return new Response(null, { status: 400 }); }
    if (/[\\:\x00]/.test(route)) return new Response(null, { status: 400 });

    const asset = resolve(root, /^\/(?:(?:ingresar|settings|historial|conectar|cobrar|cobro\/[a-f0-9-]+)\/?)?$/i.test(route) ? 'index.html' : `.${route}`);
    if (!asset.startsWith(root + sep)) return new Response(null, { status: 404 });
    const file = await stat(asset).catch(() => null);
    if (!file?.isFile()) return new Response(null, { status: 404 });

    const script = extname(asset) === '.js';
    const compress = script && request.headers.get('accept-encoding')?.split(',')
      .some(encoding => encoding.trim().toLowerCase() === 'gzip');
    let body = null;
    if (request.method !== 'HEAD') {
      const stream = createReadStream(asset);
      if (compress) {
        const gzip = createGzip({ level: 4 });
        stream.once('error', error => gzip.destroy(error));
        gzip.once('close', () => stream.destroy());
        body = Readable.toWeb(stream.pipe(gzip));
      } else body = Readable.toWeb(stream);
    }
    return new Response(body, {
      headers: {
        'cache-control': 'no-store',
        ...(script ? { vary: 'Accept-Encoding' } : {}),
        ...(compress ? { 'content-encoding': 'gzip' } : { 'content-length': String(file.size) }),
        'content-type': contentTypes[extname(asset)] || 'application/octet-stream',
        'x-content-type-options': 'nosniff',
      },
    });
  };
}
