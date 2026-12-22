import type { NoticeItem, WirePaymentFrame, WirePaymentKind } from './types';

export const MAX_ID_LENGTH = 128;
export const MAX_APP_LENGTH = 48;
export const MAX_HISTORY_SYNC_ITEMS = 200;

const BT_ADDRESS_RE = /^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/;
const PAIRING_CODE_RE = /^\d{6}$/;

export function sanitizeAppLabel(app: string): string {
  const cleaned = app.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, MAX_APP_LENGTH);
}

export function isValidBluetoothAddress(address: string): boolean {
  return typeof address === 'string' && BT_ADDRESS_RE.test(address.trim());
}

export function normalizePairingCode(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 6);
}

export function isValidPairingCode(code: string): boolean {
  return typeof code === 'string' && PAIRING_CODE_RE.test(code);
}

export function formatPairingCode(code: string): string {
  const digits = normalizePairingCode(code);
  if (digits.length <= 3) return digits;
  return `${digits.slice(0, 3)}-${digits.slice(3)}`;
}

/**
 * Only verified local credits (bank or email) with a positive integer COP
 * amount and valid epoch millis may cross the Bluetooth link.
 * Items with source === 'bluetooth' are rejected to prevent echo loops.
 */
export function isTransmittableNotice(item: unknown): item is NoticeItem {
  if (!item || typeof item !== 'object') return false;
  const candidate = item as Record<string, unknown>;
  if (candidate.verified !== true) return false;
  if (candidate.direction !== 'credit') return false;
  if (candidate.source !== 'bank' && candidate.source !== 'email') return false;

  const { id, amount, at, app } = candidate;
  if (typeof id !== 'string') return false;
  const trimmedId = id.trim();
  if (!trimmedId || trimmedId.length > MAX_ID_LENGTH) return false;

  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) return false;
  if (typeof at !== 'number' || !Number.isSafeInteger(at) || at <= 0) return false;

  if (typeof app !== 'string' || sanitizeAppLabel(app).length === 0) return false;
  return true;
}

/**
 * Projects a verified local NoticeItem into the minimal wire payload.
 * Never includes account, notification text, keys, or other sensitive fields.
 */
export function toWirePayment(
  item: unknown,
  kind: WirePaymentKind,
  seq: number,
): WirePaymentFrame | null {
  if (!isTransmittableNotice(item)) return null;
  if (kind !== 'live' && kind !== 'history') return null;
  if (!Number.isSafeInteger(seq) || seq <= 0) return null;

  return {
    id: item.id.trim(),
    amount: item.amount,
    at: item.at,
    app: sanitizeAppLabel(item.app),
    kind,
    seq,
  };
}

/**
 * Validates a decoded wire frame and converts it into a remote NoticeItem
 * ready for LibreEvents.receive(...). Fails closed on any malformed field.
 */
export function fromWirePaymentToNotice(
  frame: unknown,
): { notice: NoticeItem; kind: WirePaymentKind; seq: number } | null {
  if (!frame || typeof frame !== 'object') return null;
  const raw = frame as Record<string, unknown>;

  if (typeof raw.id !== 'string') return null;
  const id = raw.id.trim();
  if (!id || id.length > MAX_ID_LENGTH) return null;

  if (typeof raw.amount !== 'number' || !Number.isSafeInteger(raw.amount) || raw.amount <= 0) {
    return null;
  }
  if (typeof raw.at !== 'number' || !Number.isSafeInteger(raw.at) || raw.at <= 0) {
    return null;
  }
  if (typeof raw.app !== 'string') return null;
  const app = sanitizeAppLabel(raw.app);
  if (!app) return null;

  const kind = raw.kind;
  if (kind !== 'live' && kind !== 'history') return null;

  if (typeof raw.seq !== 'number' || !Number.isSafeInteger(raw.seq) || raw.seq <= 0) {
    return null;
  }

  return {
    notice: {
      id,
      amount: raw.amount,
      at: raw.at,
      app,
      direction: 'credit',
      account: '',
      source: 'bluetooth',
      verified: true,
    },
    kind,
    seq: raw.seq,
  };
}

/**
 * Filters, deduplicates, sorts chronologically, and bounds history items
 * before sending them over Bluetooth.
 */
export function filterHistoryForSync(
  items: readonly unknown[],
  limit = MAX_HISTORY_SYNC_ITEMS,
): NoticeItem[] {
  const cap = Math.max(0, Math.min(limit, MAX_HISTORY_SYNC_ITEMS));
  if (cap === 0) return [];

  const seen = new Set<string>();
  const valid: NoticeItem[] = [];
  for (const item of items) {
    if (!isTransmittableNotice(item)) continue;
    const id = item.id.trim();
    if (seen.has(id)) continue;
    seen.add(id);
    valid.push({
      id,
      amount: item.amount,
      at: item.at,
      app: sanitizeAppLabel(item.app),
      direction: 'credit',
      account: '',
      source: item.source,
      verified: true,
    });
  }

  valid.sort((a, b) => a.at - b.at);
  return valid.length > cap ? valid.slice(valid.length - cap) : valid;
}

/**
 * Bluetooth must deactivate whenever the active Libre session closes (null/blank)
 * or switches to a different session ID than the one bound to the link.
 */
export function shouldDeactivateForSession(
  boundSessionId: string | null | undefined,
  currentSessionId: string | null | undefined,
): boolean {
  const current = currentSessionId?.trim() ?? '';
  if (!current) return true;
  const bound = boundSessionId?.trim() ?? '';
  if (bound && bound !== current) return true;
  return false;
}
