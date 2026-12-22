import {
  isAlignedBankDomain,
  matchBankDomain,
  normalizeDomain,
  parseBankCredit,
} from './banks.mjs';

export const MAX_RAW_EMAIL_BYTES = 512 * 1024;
const DOH_ENDPOINT = 'https://cloudflare-dns.com/dns-query';
const FRESHNESS_PAST_MS = 900000;
const FRESHNESS_FUTURE_MS = 60000;
const REQUIRED_SIGNED_HEADERS = ['from', 'subject', 'date'];

const bytes = new TextEncoder();
const hex = data => Array.from(data, b => b.toString(16).padStart(2, '0')).join('');
const sha256Hex = async value => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.encode(value))));

function parseDnsTxtChunks(rawData) {
  if (typeof rawData !== 'string') return [];
  const chunks = [];
  const quoted = /"((?:\\.|[^"\\])*)"/g;
  let match;
  while ((match = quoted.exec(rawData)) !== null) {
    chunks.push(match[1].replace(/\\(.)/g, '$1'));
  }
  if (chunks.length) return chunks;
  const trimmed = rawData.trim();
  return trimmed ? [trimmed] : [];
}

export function createDohResolver(fetchImpl = fetch) {
  return async function resolveTxt(name, rrtype = 'TXT') {
    if (String(rrtype).toUpperCase() !== 'TXT') {
      const err = new Error('Unsupported RR type');
      err.code = 'ENOTIMP';
      throw err;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const url = `${DOH_ENDPOINT}?name=${encodeURIComponent(name)}&type=TXT`;
      const res = await fetchImpl(url, {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: { Accept: 'application/dns-json' },
      });
      if (!res.ok) {
        const err = new Error(`DoH HTTP ${res.status}`);
        err.code = 'ESERVFAIL';
        throw err;
      }
      const payload = await res.json();
      if (!payload || typeof payload.Status !== 'number') {
        const err = new Error('Malformed DoH payload');
        err.code = 'ESERVFAIL';
        throw err;
      }
      if (payload.Status === 3) {
        const err = new Error('NXDOMAIN');
        err.code = 'ENOTFOUND';
        throw err;
      }
      if (payload.Status !== 0 || !Array.isArray(payload.Answer)) {
        const err = new Error(`DNS status ${payload.Status}`);
        err.code = 'ENODATA';
        throw err;
      }
      const records = payload.Answer
        .filter(ans => ans && ans.type === 16 && typeof ans.data === 'string')
        .map(ans => parseDnsTxtChunks(ans.data))
        .filter(chunks => chunks.length > 0);
      if (!records.length) {
        const err = new Error('No TXT records');
        err.code = 'ENODATA';
        throw err;
      }
      return records;
    } finally {
      clearTimeout(timer);
    }
  };
}

export async function readBoundedRawEmail(raw, maxBytes = MAX_RAW_EMAIL_BYTES) {
  if (raw == null) return null;
  if (typeof raw === 'string') {
    const encoded = bytes.encode(raw);
    return encoded.byteLength <= maxBytes ? encoded : null;
  }
  if (raw instanceof Uint8Array) {
    return raw.byteLength <= maxBytes ? raw : null;
  }
  if (raw instanceof ArrayBuffer) {
    return raw.byteLength <= maxBytes ? new Uint8Array(raw) : null;
  }
  if (typeof raw.getReader === 'function') {
    const reader = raw.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
        total += chunk.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return null;
        }
        chunks.push(chunk);
      }
    } finally {
      reader.releaseLock();
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }
  return null;
}

function getSignedHeaderNames(result) {
  const raw = result?.signingHeaders;
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.keys)
      ? raw.keys
      : Array.isArray(raw?.headers)
        ? raw.headers.map(h => String(h).split(':')[0])
        : [];
  return new Set(list.map(name => String(name).trim().toLowerCase()).filter(Boolean));
}

function extractHeaderValue(line) {
  const text = typeof line === 'string' ? line : new TextDecoder().decode(line);
  const idx = text.indexOf(':');
  return idx >= 0 ? text.slice(idx + 1).trim() : '';
}

function extractDomainFromAddress(address) {
  if (typeof address !== 'string') return '';
  const at = address.lastIndexOf('@');
  if (at <= 0 || at === address.length - 1) return '';
  return normalizeDomain(address.slice(at + 1));
}

async function loadDirectDependencies() {
  const [{ dkimVerify }, postalMod] = await Promise.all([
    import('mailauth/lib/dkim/verify'),
    import('postal-mime'),
  ]);
  const PostalMime = postalMod.default ?? postalMod.PostalMime ?? postalMod;
  return { dkimVerify, PostalMime };
}

export async function verifyAndParseDirectBankEmail(rawInput, {
  enabledBanks,
  now,
  resolver = createDohResolver(),
  maxBytes = MAX_RAW_EMAIL_BYTES,
}) {
  if (!Array.isArray(enabledBanks) || !enabledBanks.length) return null;
  const rawBytes = await readBoundedRawEmail(rawInput, maxBytes);
  if (!rawBytes || !rawBytes.byteLength) return null;

  const { dkimVerify, PostalMime } = await loadDirectDependencies();

  const dkimResult = await dkimVerify(rawBytes, {
    resolver,
    curTime: new Date(now),
    strict: true,
    rejectRsaSha1: true,
    minBitLength: 1024,
    maxSignatures: 10,
  });

  if (!dkimResult || dkimResult.fromFields !== 1 || dkimResult.fromSyntax !== 'valid') return null;
  if (!Array.isArray(dkimResult.headerFrom) || dkimResult.headerFrom.length !== 1) return null;

  const parsedHeaders = dkimResult.headers?.parsed;
  if (!Array.isArray(parsedHeaders)) return null;

  const fromHeaders = parsedHeaders.filter(h => h.key === 'from');
  const subjectHeaders = parsedHeaders.filter(h => h.key === 'subject');
  const dateHeaders = parsedHeaders.filter(h => h.key === 'date');
  const messageIdHeaders = parsedHeaders.filter(h => h.key === 'message-id');
  if (fromHeaders.length !== 1 || subjectHeaders.length !== 1 || dateHeaders.length !== 1) {
    return null;
  }

  const fromDomain = extractDomainFromAddress(dkimResult.headerFrom[0]);
  const bank = matchBankDomain(fromDomain, enabledBanks);
  if (!bank) return null;

  const passingAligned = (dkimResult.results ?? []).find(entry => {
    if (!entry || entry.status?.result !== 'pass') return false;
    if (entry.canonBodyLengthLimited) return false;
    if (!isAlignedBankDomain(fromDomain, entry.signingDomain, bank)) return false;
    const signedNames = getSignedHeaderNames(entry);
    return REQUIRED_SIGNED_HEADERS.every(name => signedNames.has(name));
  });
  if (!passingAligned) return null;

  const dateValue = extractHeaderValue(dateHeaders[0].line);
  const at = Date.parse(dateValue);
  if (!Number.isSafeInteger(at) || at < now - FRESHNESS_PAST_MS || at > now + FRESHNESS_FUTURE_MS) {
    return null;
  }

  const parsedEmail = await PostalMime.parse(rawBytes);
  const credit = parseBankCredit({
    bankId: bank.id,
    subject: parsedEmail.subject ?? '',
    text: parsedEmail.text ?? '',
    html: parsedEmail.html ?? '',
  });
  if (!credit) return null;

  const signedNames = getSignedHeaderNames(passingAligned);
  let dedupeKey;
  if (credit.reference) {
    dedupeKey = `${bank.id}:ref:${credit.reference}`;
  } else if (messageIdHeaders.length === 1 && signedNames.has('message-id')) {
    const mid = extractHeaderValue(messageIdHeaders[0].line).toLowerCase();
    dedupeKey = `${bank.id}:mid:${mid}`;
  } else {
    const fingerprint = await sha256Hex(`${parsedEmail.subject ?? ''}\n${credit.normalizedBody}`);
    dedupeKey = `${bank.id}:sig:${credit.amount}:${at}:${fingerprint}`;
  }

  return {
    bank: bank.id,
    amount: credit.amount,
    at,
    dedupeKey,
  };
}
