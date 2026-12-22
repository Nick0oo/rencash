import { crc32 } from 'node:zlib';
import { createHmac, randomBytes } from 'node:crypto';

const ORIGIN = 'https://pay-api-sandbox.factus.com.co';
const MAX_RESPONSE = 256 * 1024;
const DEADLINE_MS = 10_000;
const failure = () => new Error('Factus Sandbox request failed');
const denied = Symbol('Factus rejected authentication');

export function createFactusAuthenticator(gateway) {
  return {
    async authenticate({ environment, credentials }) {
      if (environment !== 'sandbox') throw new TypeError('Sandbox required');
      try {
        await gateway.authenticate(credentials, { refresh: true });
        return 'authenticated';
      } catch (error) {
        if (error?.code === 'factus_credentials_rejected') return 'failed';
        throw failure();
      }
    },
  };
}

function boundedString(value, max) {
  return typeof value === 'string' && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
}
function reference(value) {
  if (!boundedString(value, 100) || value === '.' || value === '..') throw failure();
  try { return encodeURIComponent(value); } catch { throw failure(); }
}
function cents(value) {
  if (typeof value !== 'string' && typeof value !== 'number') throw failure();
  const text = String(value);
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(text) || text.length > 11) throw failure();
  const [whole, fraction = ''] = text.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (result < 100000 || result > 1210000000) throw failure();
  return result;
}
function validQr(value) {
  const prefix = 'data:image/png;base64,';
  if (typeof value !== 'string' || value.length > 200_000 || !value.startsWith(prefix)) return false;
  const encoded = value.slice(prefix.length);
  const bytes = Buffer.from(encoded, 'base64');
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (bytes.toString('base64') !== encoded || !bytes.subarray(0, 8).equals(signature)) return false;
  let hasImageData = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    const end = offset + 8 + size;
    if (end + 4 > bytes.length) return false;
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (!/^[A-Za-z]{4}$/.test(type) || crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)) return false;
    if (offset === 8) {
      if (type !== 'IHDR' || size !== 13) return false;
      const width = bytes.readUInt32BE(offset + 8);
      const height = bytes.readUInt32BE(offset + 12);
      if (width < 1 || height < 1 || width > 4096 || height > 4096) return false;
    } else if (type === 'IHDR') return false;
    if (type === 'IDAT' && size > 0) hasImageData = true;
    if (type === 'IEND') return size === 0 && hasImageData && end + 4 === bytes.length;
    offset = end + 4;
  }
  return false;
}
function collection(payload, expectedReference, expectedCents) {
  if (!payload || payload.status !== 'success' || !payload.data || typeof payload.data !== 'object' || Array.isArray(payload.data)) throw failure();
  const data = payload.data;
  if (data.reference_code !== expectedReference || (data.status !== 'ready' && data.status !== 'paid')) throw failure();
  const actualCents = cents(data.amount);
  if (expectedCents !== undefined && actualCents !== expectedCents) throw failure();
  if (data.status === 'ready' ? !validQr(data.qr) : data.qr != null && !validQr(data.qr)) throw failure();
  for (const field of ['qr_expires_at', 'collected_at']) {
    if (data[field] !== null && !boundedString(data[field], 100)) throw failure();
  }
  return { reference_code: data.reference_code, amount: data.amount, status: data.status, qr: data.qr ?? null, qr_expires_at: data.qr_expires_at, collected_at: data.collected_at };
}

export function createFactusSandboxGateway({ fetch: transport = globalThis.fetch } = {}) {
  if (typeof transport !== 'function') throw failure();
  // POST /auth revokes the user's preceding token. Share concurrent logins and
  // cache the bearer in this gateway only. Never retain the password as a key.
  const sessions = new Map();
  const cacheKey = randomBytes(32);
  async function request(path, method, body, token, allowedStatuses) {
    const controller = new AbortController();
    let timer;
    try {
      const operation = async () => {
        const headers = { Accept: 'application/json' };
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        if (token !== undefined) headers.Authorization = `Bearer ${token}`;
        const res = await transport(ORIGIN + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: 'error', signal: controller.signal });
        if (path === '/auth' && !res.redirected && [401, 422].includes(res.status)) throw denied;
        if (token && res.status === 401) {
          for (const [key, value] of sessions) if (value.token === token) sessions.delete(key);
        }
        if (!allowedStatuses.includes(res.status) || res.redirected || !res.body) throw failure();
        const reader = res.body.getReader();
        const chunks = [];
        let size = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > MAX_RESPONSE) { controller.abort(); throw failure(); }
          chunks.push(value);
        }
        return JSON.parse(Buffer.concat(chunks.map(chunk => Buffer.from(chunk))).toString('utf8'));
      };
      return await Promise.race([operation(), new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(failure()); }, DEADLINE_MS); })]);
    } catch (error) {
      if (error === denied) throw Object.assign(failure(), { code: 'factus_credentials_rejected' });
      throw failure();
    } finally { clearTimeout(timer); }
  }
  return {
    async authenticate({ email, password } = {}, { refresh = false } = {}) {
      if (!boundedString(email, 320) || !boundedString(password, 1024)) throw failure();
      const key = createHmac('sha256', cacheKey).update(JSON.stringify([email, password])).digest('hex');
      const cached = sessions.get(key);
      if (cached && (!refresh || cached.pending)) return cached.pending ?? cached.token;
      const entry = {};
      if (sessions.size >= 256) sessions.delete(sessions.keys().next().value);
      sessions.set(key, entry);
      entry.pending = request('/auth', 'POST', { email, password }, undefined, [200]).then(result => {
        if (!result || !boundedString(result.token, 4096) || /\s/.test(result.token)) throw failure();
        entry.token = result.token;
        delete entry.pending;
        return result.token;
      }).catch(error => {
        if (sessions.get(key) === entry) sessions.delete(key);
        throw error;
      });
      return entry.pending;
    },
    async createCollection({ token, referenceCode, amount, expiration } = {}) {
      reference(referenceCode);
      if (!boundedString(token, 4096) || /\s/.test(token)) throw failure();
      const expected = cents(amount);
      if (!Number.isSafeInteger(expiration) || expiration < 1 || expiration > 525600) throw failure();
      const result = await request('/v1/collections', 'POST', { reference_code: referenceCode, amount: (expected / 100).toFixed(2), expiration: String(expiration) }, token, [200, 201]);
      return collection(result, referenceCode, expected);
    },
    async getCollection({ token, referenceCode } = {}) {
      const encoded = reference(referenceCode);
      if (!boundedString(token, 4096) || /\s/.test(token)) throw failure();
      const result = await request(`/v1/collections/${encoded}`, 'GET', undefined, token, [200]);
      return collection(result, referenceCode);
    }
  };
}
