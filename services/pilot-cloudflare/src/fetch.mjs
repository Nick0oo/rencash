const MAX_BODY = 16 * 1024;
const TIMEOUT_MS = 30_000;
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const HOP = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'];

function error(status, code = 'invalid_input') {
  return new Response(JSON.stringify({ error: { code } }), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}

async function readBody(body) {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks = []; let size = 0; let timer;
  try {
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject('timeout'), TIMEOUT_MS); });
    while (true) {
      const { done, value } = await Promise.race([reader.read(), timeout]);
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) throw 'large';
      chunks.push(value);
    }
    const result = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
    return result;
  } catch (cause) {
    void reader.cancel().catch(() => {});
    throw cause;
  } finally { clearTimeout(timer); reader.releaseLock(); }
}

function cleanHeaders(source, response = false) {
  const nominated = (source.get('connection') || '').toLowerCase().split(',').map(value => value.trim());
  const excluded = new Set([...HOP, ...nominated, ...(response ? ['content-length', 'set-cookie', 'cache-control'] : ['host'])]);
  const headers = new Headers();
  for (const [name, value] of source) {
    if (!excluded.has(name) && (response || (name !== 'forwarded' && !name.startsWith('x-forwarded-')))) headers.append(name, value);
  }
  return headers;
}

export function createFetchHandler({ origin, merchant, factus } = {}) {
  let canonical;
  try { canonical = new URL(origin); } catch { throw new TypeError('Invalid HTTPS origin'); }
  if (typeof origin !== 'string' || canonical.protocol !== 'https:' || canonical.origin !== origin || canonical.username || canonical.password || canonical.pathname !== '/' || canonical.search || canonical.hash) throw new TypeError('Invalid HTTPS origin');
  if ([merchant, factus].some(handler => typeof handler !== 'function')) throw new TypeError('Handlers are required');
  return async request => {
    try {
      const url = new URL(request.url);
      const host = request.headers.get('host');
      if (url.origin !== origin || url.username || url.password || url.hash || (host !== null && host !== canonical.host) || /%(?:2f|5c|2e|00)/i.test(url.pathname) || /[\\\x00-\x20\x7f]/.test(url.pathname)) return error(400);
      let handler;
      if (url.pathname === '/v1/merchant' || url.pathname.startsWith('/v1/merchant/')) handler = merchant;
      else if (/^\/integrations\/factus\/[^/]+\/webhook$/.test(url.pathname)) handler = factus;
      else return error(404, 'not_found');
      if (!METHODS.has(request.method)) return error(405);
      const encoding = request.headers.get('content-encoding');
      if (encoding && encoding.toLowerCase() !== 'identity') return error(415);
      const length = request.headers.get('content-length');
      if (length !== null && (!/^\d+$/.test(length) || request.headers.has('transfer-encoding'))) return error(400);
      if (length !== null && Number(length) > MAX_BODY) return error(413);
      let body;
      try { body = await readBody(request.body); } catch (cause) { return error(cause === 'large' ? 413 : cause === 'timeout' ? 408 : 400); }
      if (length !== null && Number(length) !== body.byteLength) return error(400);
      if ((request.method === 'GET' || request.method === 'HEAD') && body.length) return error(400);
      const downstream = new Request(url, { method: request.method, headers: cleanHeaders(request.headers), ...(['GET', 'HEAD'].includes(request.method) ? {} : { body }) });
      const result = await handler(downstream);
      if (!(result instanceof Response)) throw new TypeError('Invalid response');
      const headers = cleanHeaders(result.headers, true);
      if (result.headers.has('set-cookie')) {
        if (typeof result.headers.getSetCookie !== 'function') throw new TypeError('Separate cookies unavailable');
        for (const cookie of result.headers.getSetCookie()) headers.append('set-cookie', cookie);
      }
      headers.set('cache-control', 'no-store');
      return new Response(request.method === 'HEAD' || result.status === 204 || result.status === 304 ? null : result.body, { status: result.status, headers });
    } catch { return error(503, 'unavailable'); }
  };
}
