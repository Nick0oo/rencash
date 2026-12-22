import https from 'node:https';

const MAX_BODY = 16 * 1024;
const TIMEOUT_MS = 30_000;
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

function configuration({ origin, merchant, factus }) {
  let url;
  try { url = new URL(origin); } catch { throw new TypeError('Invalid HTTPS origin'); }
  if (typeof origin !== 'string' || url.protocol !== 'https:' || url.origin !== origin || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new TypeError('Invalid HTTPS origin');
  if ([merchant, factus].some(handler => typeof handler !== 'function')) throw new TypeError('Handlers are required');
  return { url, merchant, factus };
}

function reply(res, status, code) {
  if (res.headersSent || res.destroyed) { res.destroy(); return; }
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ error: { code } }));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    const timer = setTimeout(() => finish('timeout'), TIMEOUT_MS);
    function finish(error) {
      clearTimeout(timer);
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
      req.removeListener('aborted', onError);
      if (error) { req.resume(); reject(error); } else resolve(Buffer.concat(chunks, size));
    }
    function onData(chunk) {
      size += chunk.length;
      if (size > MAX_BODY) return finish('large');
      chunks.push(chunk);
    }
    function onEnd() { finish(); }
    function onError() { finish('invalid'); }
    req.on('data', onData); req.on('end', onEnd); req.on('error', onError); req.on('aborted', onError);
  });
}

async function dispatch(req, res, config) {
  const raw = req.rawHeaders || [];
  const count = name => raw.filter((_, i) => i % 2 === 0 && raw[i].toLowerCase() === name).length;
  const host = req.headers.host;
  const target = req.url;
  if (!req.socket?.encrypted || count('host') !== 1 || host !== config.url.host || typeof target !== 'string' || !target.startsWith('/') || target.startsWith('//') || /[\\\x00-\x20\x7f#]/.test(target) || /%(?:2f|5c|2e|00)/i.test(target.split('?')[0])) return reply(res, 400, 'invalid_input');
  let url;
  try { url = new URL(target, config.url); } catch { return reply(res, 400, 'invalid_input'); }
  if (url.origin !== config.url.origin || url.pathname !== target.split('?')[0]) return reply(res, 400, 'invalid_input');
  let handler;
  if (url.pathname === '/v1/merchant' || url.pathname.startsWith('/v1/merchant/')) handler = config.merchant;
  else if (/^\/integrations\/factus\/[^/]+\/webhook$/.test(url.pathname)) handler = config.factus;
  else return reply(res, 404, 'not_found');
  if (!METHODS.has(req.method)) return reply(res, 405, 'invalid_input');
  if (req.headers['content-encoding'] && req.headers['content-encoding'].toLowerCase() !== 'identity') return reply(res, 415, 'invalid_input');
  const length = req.headers['content-length'];
  if (count('content-length') > 1 || (length !== undefined && (!/^\d+$/.test(length) || req.headers['transfer-encoding']))) return reply(res, 400, 'invalid_input');
  if (length !== undefined && Number(length) > MAX_BODY) return reply(res, 413, 'invalid_input');
  let body;
  try { body = await readBody(req); } catch (error) { return reply(res, error === 'large' ? 413 : error === 'timeout' ? 408 : 400, 'invalid_input'); }
  if ((req.method === 'GET' || req.method === 'HEAD') && body.length) return reply(res, 400, 'invalid_input');
  const nominated = new Set();
  const addConnection = value => {
    for (const token of value.split(',')) nominated.add(token.replace(/^[ \t]+|[ \t]+$/g, '').toLowerCase());
  };
  for (let i = 0; i + 1 < raw.length; i += 2) if (raw[i].toLowerCase() === 'connection') addConnection(raw[i + 1]);
  const connectionValues = req.headers.connection;
  for (const value of Array.isArray(connectionValues) ? connectionValues : connectionValues === undefined ? [] : [connectionValues]) addConnection(value);
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined && !HOP.has(name.toLowerCase()) && !nominated.has(name.toLowerCase()) && name.toLowerCase() !== 'host' && !name.toLowerCase().startsWith('x-forwarded-') && name.toLowerCase() !== 'forwarded') headers.set(name, Array.isArray(value) ? value.join(', ') : value);
  }
  const request = new Request(url, { method: req.method, headers, ...(['GET', 'HEAD'].includes(req.method) ? {} : { body }) });
  const response = await handler(request);
  if (!(response instanceof Response)) throw new TypeError('Invalid response');
  const connection = response.headers.get('connection');
  const excluded = new Set([...HOP, ...(connection ? connection.toLowerCase().split(',').map(s => s.trim()) : []), 'content-length', 'set-cookie', 'cache-control']);
  for (const [name, value] of response.headers) if (!excluded.has(name)) res.setHeader(name, value);
  const cookies = response.headers.getSetCookie();
  if (cookies.length) res.setHeader('set-cookie', cookies);
  res.setHeader('cache-control', 'no-store');
  res.writeHead(response.status);
  if (req.method === 'HEAD' || response.status === 204 || response.status === 304 || !response.body) { res.end(); return; }
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(value)) await new Promise((resolve, reject) => {
        const cleanup = () => { res.removeListener('drain', onDrain); res.removeListener('error', onError); res.removeListener('close', onError); };
        const onDrain = () => { cleanup(); resolve(); };
        const onError = () => { cleanup(); reject(new Error('Response closed')); };
        res.once('drain', onDrain); res.once('error', onError); res.once('close', onError);
      });
    }
    res.end();
  } finally { reader.releaseLock(); }
}

// Offline seam: the caller supplies Node-compatible request/response objects.
export function createHttpsHandler(options) {
  const config = configuration(options);
  return (req, res) => { dispatch(req, res, config).catch(() => reply(res, 503, 'unavailable')); };
}

// TLS materials and listening lifecycle are exclusively caller-owned.
export function createPilotHttpsServer({ tls, ...options }) {
  if (!tls || typeof tls !== 'object') throw new TypeError('TLS options are required');
  const server = https.createServer(tls, createHttpsHandler(options));
  server.requestTimeout = TIMEOUT_MS;
  server.headersTimeout = TIMEOUT_MS;
  return server;
}
