import { parseEnabledBanks } from './banks.mjs';
import { verifyAndParseDirectBankEmail } from './dkim.mjs';

const bytes = new TextEncoder();
const hex = data => Array.from(data, b => b.toString(16).padStart(2, '0')).join('');
const random = length => hex(crypto.getRandomValues(new Uint8Array(length)));
const digest = async value => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.encode(value))));
const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const day = 86400000;
const response = (status, data) => new Response(data ? JSON.stringify(data) : null, {
  status, headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' },
});

function isConfigured(env) {
  if (!env?.MAIL_DOMAIN || env.MAIL_DOMAIN.endsWith('.invalid')) return false;
  return Boolean(env.ISSUER_SPKI) || parseEnabledBanks(env.DIRECT_BANKS).length > 0;
}

async function api(request, env, now) {
  const { pathname, searchParams, protocol } = new URL(request.url);
  if (protocol !== 'https:') return response(400);
  const auth = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') ?? '');
  if (!auth) return response(401);
  const hash = await digest(auth[1]);
  const sql = query => env.DB.prepare(query);
  if (pathname === '/v1/device' && request.method === 'POST') {
    if (!isConfigured(env)) return response(503);
    const mailbox = random(16);
    const token = random(32);
    const result = await sql(`UPDATE devices SET mailbox=?,credential=?,linked=?
      WHERE invite=? AND linked IS NULL AND expires>?`)
      .bind(mailbox, await digest(token), now, hash, now).run();
    if (!result.meta.changes) return response(403);
    return response(201, { address: mailbox + '@' + env.MAIL_DOMAIN, token });
  }
  if (pathname === '/v1/device' && request.method === 'DELETE') {
    await sql('DELETE FROM devices WHERE credential=?').bind(hash).run();
    return response(204);
  }
  if (pathname !== '/v1/notices' || request.method !== 'GET') return response(404);
  const after = searchParams.get('after') ?? '0';
  if (!/^\d{1,16}$/.test(after) || !Number.isSafeInteger(Number(after))) return response(400);
  const rows = await sql(`SELECT n.seq,n.id,n.amount,n.at,n.app FROM devices d LEFT JOIN notices n
    ON d.mailbox=n.mailbox AND n.seq>? AND n.at>?
    WHERE d.credential=? ORDER BY n.seq LIMIT 50`).bind(Number(after), now - day, hash).all();
  if (!rows.results.length) return response(401);
  return response(200, rows.results.filter(row => row.seq !== null));
}

async function parseSignedIntermediary(to, headers, env, now) {
  const record = headers.get('X-Rencash-Payment') ?? '';
  const signature = headers.get('X-Rencash-Signature') ?? '';
  const fields = /^v1 COP credit ([1-9]\d{0,11}) (\d{13}) ([a-f0-9]{32})$/.exec(record);
  if (!fields || !/^[A-Za-z0-9+/]{86}==$/.test(signature) || !env.ISSUER_SPKI) return null;
  const [, amount, timestamp, reference] = fields;
  const at = Number(timestamp);
  if (at < now - 900000 || at > now + 60000) return null;
  const key = await crypto.subtle.importKey('spki', decode(env.ISSUER_SPKI),
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key,
    decode(signature), bytes.encode('rencash-libre-mail\n' + to + '\n' + record));
  if (!valid) return null;
  return { amount: Number(amount), at, dedupeKey: reference };
}

// Accepts either:
// 1. Signed canonical headers (X-Rencash-Payment + X-Rencash-Signature verified with ISSUER_SPKI), OR
// 2. Direct forwarded bank alerts verified via aligned DKIM against allowlisted bank domains.
// Never trusts unauthenticated From or Authentication-Results headers, and never stores raw mail.
async function ingest(message, env, now) {
  if (!env?.MAIL_DOMAIN || env.MAIL_DOMAIN.endsWith('.invalid')) return;
  const to = typeof message?.to === 'string' ? message.to.trim().toLowerCase() : '';
  const mailbox = to.split('@')[0];
  if (!/^[a-f0-9]{32}$/.test(mailbox) || to !== mailbox + '@' + env.MAIL_DOMAIN.toLowerCase()) return;

  const headers = message.headers instanceof Headers ? message.headers : new Headers(message.headers ?? {});
  const hasSignedHeaders = headers.has('X-Rencash-Payment') || headers.has('X-Rencash-Signature');

  let notice = null;
  if (hasSignedHeaders) {
    notice = await parseSignedIntermediary(to, headers, env, now);
  } else {
    const enabledBanks = parseEnabledBanks(env.DIRECT_BANKS);
    if (enabledBanks.length && message.raw != null) {
      notice = await verifyAndParseDirectBankEmail(message.raw, {
        enabledBanks,
        now,
        resolver: typeof env.DKIM_RESOLVER === 'function' ? env.DKIM_RESOLVER : undefined,
      });
    }
  }
  if (!notice) return;

  const id = await digest(mailbox + ':' + notice.dedupeKey);
  const app = notice.bank === 'nequi' ? 'Nequi' : notice.bank === 'bancolombia' ? 'Bancolombia' : null;
  await env.DB.prepare(`INSERT INTO notices(mailbox,id,amount,at,app)
    SELECT mailbox,?,?,?,? FROM devices WHERE mailbox=? AND linked<=?
    ON CONFLICT(mailbox,id) DO NOTHING`).bind(id, notice.amount, notice.at, app, mailbox, notice.at).run();
}

export default {
  async fetch(request, env) {
    try { return await api(request, env, Date.now()); }
    catch { return response(503); }
  },
  async email(message, env) {
    try { await ingest(message, env, Date.now()); }
    catch { throw new Error('Email processing unavailable'); }
  },
  async scheduled(_, env) {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM notices WHERE at<=?').bind(now - day),
      env.DB.prepare('DELETE FROM devices WHERE linked IS NULL AND expires<=?').bind(now),
    ]);
  },
};
