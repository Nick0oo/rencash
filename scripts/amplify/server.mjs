import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const shell = /^\/(?:(?:ingresar|settings|historial|conectar|cobrar|cobro\/[a-f0-9-]+)\/?)?$/i;
const errors = {
  400: 'invalid_input', 401: 'unauthenticated', 403: 'forbidden', 404: 'not_found',
  409: 'conflict', 413: 'invalid_input', 429: 'rate_limited',
};

function fail(res, status) {
  if (status === 429) res.setHeader('retry-after', '3');
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: { code: errors[status] ?? 'unavailable' } }));
}

export function createApp(transport = fetch) {
  const origin = readFileSync(new URL('./origin.txt', import.meta.url), 'utf8');
  const index = readFileSync(new URL('./index.html', import.meta.url));
  return createServer(async (req, res) => {
    res.setHeader('cache-control', 'private, no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    try {
      const path = req.url.split('?')[0];
      if (['GET', 'HEAD'].includes(req.method) && shell.test(path)) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(index);
      }
      if (path === '/healthz' ? req.method !== 'GET' : !/^\/v1\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(path)) {
        return fail(res, 404);
      }
      if (!['GET', 'POST', 'PUT', 'DELETE'].includes(req.method) || req.headers['content-encoding']) {
        return fail(res, 400);
      }
      const headers = new Headers();
      for (const name of ['authorization', 'content-type']) {
        if (req.headers[name]) headers.set(name, req.headers[name]);
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 16384) return fail(res, 413);
        chunks.push(chunk);
      }
      if (size && req.method === 'GET') return fail(res, 400);
      const upstream = await transport(origin + req.url, {
        method: req.method, headers, body: size ? Buffer.concat(chunks) : undefined,
        redirect: 'error', signal: AbortSignal.timeout(30000),
      });
      if (!upstream.ok) {
        await upstream.body?.cancel();
        return fail(res, upstream.status >= 400 ? upstream.status : 502);
      }
      if (upstream.status === 204) return res.writeHead(204).end();
      if (!/^application\/json\b/i.test(upstream.headers.get('content-type') ?? '')) {
        await upstream.body?.cancel();
        return fail(res, 502);
      }
      const json = await upstream.json();
      res.writeHead(upstream.status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(json));
    } catch {
      fail(res, 502);
    }
  });
}

if (import.meta.main) createApp().listen(3000);
