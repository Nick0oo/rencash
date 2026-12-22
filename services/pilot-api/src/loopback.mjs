import { createServer } from 'node:http';
import { Readable } from 'node:stream';

export function createLoopbackServer({ origin, fetch: dispatch }) {
  return createIngressServer({ origin, fetch: dispatch });
}

// The HTTPS origin is configured at startup. Requests cannot override it.
export function createIngressServer({ origin, fetch: dispatch, allowRemote = false }) {
  const canonical = new URL(origin);
  if (canonical.protocol !== 'https:' || canonical.origin !== origin || canonical.username || canonical.password || typeof dispatch !== 'function') throw new TypeError('Invalid ingress configuration');
  return createServer(async (req, res) => {
    try {
      const path = req.url?.split('?')[0];
      if ((!allowRemote && !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) || !req.url?.startsWith('/') || req.url.startsWith('//') || /[\\\x00-\x20\x7f]/.test(req.url) || /%(?:2f|5c|2e|00)/i.test(path) || path.split('/').some(segment => segment === '.' || segment === '..')) {
        res.writeHead(400, { 'cache-control': 'no-store' }); res.end(); return;
      }
      if (req.method === 'GET' && req.url === '/healthz') {
        res.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'application/json' }); res.end('{"status":"ok"}'); return;
      }
      const headers = new Headers();
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i].toLowerCase();
        if (name !== 'host' && name !== 'forwarded' && !name.startsWith('x-forwarded-')) headers.append(name, req.rawHeaders[i + 1]);
      }
      const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Readable.toWeb(req);
      const request = new Request(origin + req.url, { method: req.method, headers, ...(body ? { body, duplex: 'half' } : {}) });
      const result = await dispatch(request);
      res.statusCode = result.status;
      for (const [name, value] of result.headers) if (name !== 'set-cookie') res.setHeader(name, value);
      const cookies = result.headers.getSetCookie();
      if (cookies.length) res.setHeader('set-cookie', cookies);
      if (!result.body || req.method === 'HEAD') { res.end(); return; }
      Readable.fromWeb(result.body).on('error', () => res.destroy()).pipe(res);
    } catch { if (!res.headersSent) res.writeHead(503, { 'cache-control': 'no-store' }); res.end(); }
  });
}
