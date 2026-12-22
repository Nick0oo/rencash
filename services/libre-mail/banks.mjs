export const BANK_PROFILES = Object.freeze({
  bancolombia: Object.freeze({
    id: 'bancolombia',
    name: 'Bancolombia',
    domains: Object.freeze([
      'notificacionesbancolombia.com',
      'an.notificacionesbancolombia.com',
      'bancolombia.com.co',
    ]),
    rejectPatterns: Object.freeze([
      /\b(?:compra|compraste|retiro|retiraste|enviaste|pagaste|debito|avance)\b/i,
      /\b(?:clave\s+dinamica|codigo\s+de\s+(?:seguridad|verificacion)|otp)\b/i,
      /\bpago\s+(?:a|de\s+factura|de\s+servicio|en)\b/i,
      /\btransferencia\b[^.\n]{0,80}\bdesde\s+(?:su|tu|la)\s+cuenta\b/i,
    ]),
    creditPatterns: Object.freeze([
      /\brecepcion\s+(?:de\s+)?transferencia\b/i,
      /\btransferencia\s+recibida\b/i,
      /\brecib(?:iste|io)\s+(?:una\s+)?(?:transferencia|consignacion|un\s+pago|pago|plata|dinero|\$)/i,
      /\bconsignacion\s+en\s+(?:su|tu|la)\s+cuenta\b/i,
      /\babono\s+(?:en|a)\s+(?:su|tu|la)\s+cuenta\b/i,
      /\bpago\s+recibido\b/i,
    ]),
  }),
  nequi: Object.freeze({
    id: 'nequi',
    name: 'Nequi',
    domains: Object.freeze([
      'nequi.com',
      'nequi.com.co',
    ]),
    rejectPatterns: Object.freeze([
      /\b(?:enviaste|pagaste|retiraste|compraste|sacaste|debito)\b/i,
      /\b(?:codigo\s+de\s+(?:verificacion|seguridad)|clave\s+dinamica|otp)\b/i,
      /\bcompra\s+en\b/i,
    ]),
    creditPatterns: Object.freeze([
      /\brecibiste\s+(?:plata|dinero|una\s+transferencia|un\s+pago|un\s+abono|\$)/i,
      /\bte\s+(?:enviaron|llegaron|consignaron|pagaron|transfirieron)\s+(?:plata|dinero|\$)/i,
      /\btransferencia\s+recibida\b/i,
      /\bpago\s+recibido\b/i,
    ]),
  }),
});

export function normalizeDomain(domain) {
  if (typeof domain !== 'string') return '';
  return domain.trim().toLowerCase().replace(/\.+$/, '');
}

export function parseEnabledBanks(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const seen = new Set();
  for (const entry of raw.split(',')) {
    const id = entry.trim().toLowerCase();
    if (Object.hasOwn(BANK_PROFILES, id)) seen.add(id);
  }
  return [...seen];
}

export function matchBankDomain(domain, enabledBankIds) {
  const normalized = normalizeDomain(domain);
  if (!normalized || !Array.isArray(enabledBankIds) || !enabledBankIds.length) return null;
  for (const id of enabledBankIds) {
    const profile = BANK_PROFILES[id];
    if (!profile) continue;
    if (profile.domains.some(allowed => normalized === allowed || normalized.endsWith('.' + allowed))) {
      return profile;
    }
  }
  return null;
}

export function isAlignedBankDomain(fromDomain, signingDomain, bank) {
  const from = normalizeDomain(fromDomain);
  const signer = normalizeDomain(signingDomain);
  if (!from || !signer || !bank) return false;
  const signerAllowed = bank.domains.includes(signer);
  if (!signerAllowed) return false;
  const fromAllowed = bank.domains.some(allowed => from === allowed || from.endsWith('.' + allowed));
  if (!fromAllowed) return false;
  return from === signer || from.endsWith('.' + signer);
}

export function normalizeText(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripHtmlToText(html) {
  if (typeof html !== 'string' || !html) return '';
  return html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isInteger(n) && n >= 32 && n <= 126 ? String.fromCharCode(n) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseCopAmountToken(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^(?:COP|\$)\s*/i, '').trim();
  if (!cleaned) return null;
  let digits = null;
  if (/^\d{1,3}(?:\.\d{3})+(?:,00)?$/.test(cleaned)) {
    digits = cleaned.replace(/,00$/, '').replace(/\./g, '');
  } else if (/^\d{1,3}(?:,\d{3})+(?:\.00)?$/.test(cleaned)) {
    digits = cleaned.replace(/\.00$/, '').replace(/,/g, '');
  } else if (/^[1-9]\d{0,11}(?:[.,]00)?$/.test(cleaned)) {
    digits = cleaned.replace(/[.,]00$/, '');
  } else {
    return null;
  }
  if (!/^[1-9]\d{0,11}$/.test(digits)) return null;
  const amount = Number(digits);
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 999999999999) return null;
  return amount;
}

const AMOUNT_REGEX = /(?:(?:\$|COP)\s*\d[\d.,]*)/gi;
const REFERENCE_REGEX = /\b(?:referencia|comprobante|codigo\s+de\s+aprobacion|aprobacion|transaccion)\s*(?:#|no\.?|nro\.?|:)?\s*([A-Za-z0-9][A-Za-z0-9-]{3,39})\b/i;

export function extractReference(text) {
  const normalized = normalizeText(text);
  const match = REFERENCE_REGEX.exec(normalized);
  return match ? match[1].toLowerCase() : null;
}

export function parseBankCredit({ bankId, subject = '', text = '', html = '' }) {
  const bank = BANK_PROFILES[bankId];
  if (!bank) return null;
  const body = (typeof text === 'string' && text.trim()) ? text : stripHtmlToText(html);
  const combined = normalizeText([subject, body].filter(Boolean).join('\n'));
  if (!combined) return null;

  for (const rejectPattern of bank.rejectPatterns) {
    if (rejectPattern.test(combined)) return null;
  }
  if (!bank.creditPatterns.some(pattern => pattern.test(combined))) return null;

  const tokens = combined.match(AMOUNT_REGEX) ?? [];
  const amounts = new Set();
  for (const token of tokens) {
    const parsed = parseCopAmountToken(token);
    if (parsed !== null) amounts.add(parsed);
  }
  if (amounts.size !== 1) return null;

  const [amount] = amounts;
  const reference = extractReference(combined);
  return { bank: bank.id, amount, reference, normalizedBody: normalizeText(body) };
}
