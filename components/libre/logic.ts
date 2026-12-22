import type { NoticeItem } from './bridge';

export const BOGOTA_TZ = 'America/Bogota';
const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const DEBIT_DEDUPE_WINDOW_MS = 120_000;
export const MAX_IMPORT_BYTES = 4 * 1024 * 1024;
export const BREB_CODE_MIN_LENGTH = 8;
export const BREB_CODE_MAX_LENGTH = 4096;
export const BREB_PAYLOAD_MIN_LENGTH = 16;
export const BREB_PAYLOAD_MAX_LENGTH = 4096;

const BRE_B_GUI = 'CO.COM.RBM.LLA';
const BRE_B_MARKER = 'CO.COM.RBM';
const MIN_KEY_DIGITS = 6;
const MAX_KEY_DIGITS = 20;

export type DaySchedule = { startHour: number; endHour: number };
export type AccountProduct = 'ahorro' | 'corriente' | 'bajo_monto' | 'desconocido';

export type AccountPref = {
  product: AccountProduct;
  marked: boolean;
  label?: string;
};

export type LibrePrefs = {
  onboardingDone: boolean;
  listenerActivated: boolean;
  hideAmounts: boolean;
  schedule: DaySchedule;
  breBPayload: string | null;
  requireBiometricForQr: boolean;
  showAllNotices: boolean;
  accounts: Record<string, AccountPref>;
};

export const DEFAULT_LIBRE_PREFS: LibrePrefs = {
  onboardingDone: false,
  listenerActivated: false,
  hideAmounts: false,
  schedule: { startHour: 0, endHour: 0 },
  breBPayload: null,
  requireBiometricForQr: true,
  showAllNotices: false,
  accounts: {},
};

export function librePrefsKey(accountId: string): string {
  const safe = accountId.trim().replace(/[^A-Za-z0-9._-]/g, '_') || 'default';
  return `rencash_libre_prefs_v1_${safe}`;
}

export function normalizeHour(hour: unknown): number {
  if (typeof hour !== 'number' || !Number.isFinite(hour)) return 0;
  const n = Math.trunc(hour);
  return n >= 0 && n <= 23 ? n : 0;
}

export function formatHour(hour: number): string {
  return `${String(normalizeHour(hour)).padStart(2, '0')}:00`;
}

export function formatCop(amount: number): string {
  const whole = Number.isFinite(amount) ? Math.round(amount) : 0;
  return '$' + new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(whole);
}

export function bogotaCalendarDate(ms: number): { year: number; month: number; day: number; hour: number; weekday: number } {
  const d = new Date(ms - BOGOTA_OFFSET_MS);
  // getUTC* on shifted date yields America/Bogota wall clock (UTC-5, no DST).
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    weekday: d.getUTCDay(), // 0 Sun .. 6 Sat
  };
}

function bogotaWallToEpoch(year: number, month: number, day: number, hour = 0): number {
  return Date.UTC(year, month - 1, day, hour, 0, 0, 0) + BOGOTA_OFFSET_MS;
}

export type TimeRange = { startMs: number; endMs: number };

/**
 * Half-open business-day window [startMs, endMs) in America/Bogota.
 * - endHour > startHour: same-day range (e.g. 08:00 to 20:00)
 * - endHour < startHour: crosses midnight (e.g. 20:00 to 04:00)
 * - endHour === startHour: full 24h cycle starting at startHour:00
 */
export function localDayRange(nowMs: number, schedule: DaySchedule = { startHour: 0, endHour: 0 }): TimeRange {
  const start = normalizeHour(schedule.startHour);
  const end = normalizeHour(schedule.endHour);
  const now = bogotaCalendarDate(nowMs);
  const todayStart = bogotaWallToEpoch(now.year, now.month, now.day, start);
  const startMs = nowMs < todayStart ? todayStart - DAY_MS : todayStart;
  const startDate = bogotaCalendarDate(startMs);
  const endMs =
    end > start
      ? bogotaWallToEpoch(startDate.year, startDate.month, startDate.day, end)
      : bogotaWallToEpoch(startDate.year, startDate.month, startDate.day + 1, end);
  return { startMs, endMs };
}

/**
 * Half-open business-week window [startMs, endMs) from Monday at startHour:00
 * to next Monday at startHour:00 in America/Bogota. Includes credits outside
 * the daily end hour, matching the reference rule.
 */
export function localWeekRange(nowMs: number, startHour = 0): TimeRange {
  const start = normalizeHour(startHour);
  const day = localDayRange(nowMs, { startHour: start, endHour: start });
  const business = bogotaCalendarDate(day.startMs);
  const daysSinceMonday = (business.weekday + 6) % 7;
  const startMs = bogotaWallToEpoch(business.year, business.month, business.day - daysSinceMonday, start);
  const endMs = startMs + 7 * DAY_MS;
  return { startMs, endMs };
}

/** Half-open calendar month window [startMs, endMs) in America/Bogota. */
export function monthWindow(nowMs: number): TimeRange {
  const now = bogotaCalendarDate(nowMs);
  const startMs = bogotaWallToEpoch(now.year, now.month, 1, 0);
  const endMs = bogotaWallToEpoch(now.year, now.month + 1, 1, 0);
  return { startMs, endMs };
}

export function formatDateTimeBogota(at: number): string {
  return new Date(at).toLocaleString('es-CO', {
    timeZone: BOGOTA_TZ,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatMovementStamp(at: number): string {
  const d = bogotaCalendarDate(at);
  const raw = new Date(at - BOGOTA_OFFSET_MS);
  const hh = String(raw.getUTCHours()).padStart(2, '0');
  const mm = String(raw.getUTCMinutes()).padStart(2, '0');
  return `${d.day}/${String(d.month).padStart(2, '0')} ${hh}:${mm}`;
}

export function formatScheduleLabel(schedule: DaySchedule): string {
  const s = normalizeHour(schedule.startHour);
  const e = normalizeHour(schedule.endHour);
  if (s === e) {
    return s === 0 ? 'Todo el día (00:00 a 00:00)' : `24 horas desde las ${formatHour(s)}`;
  }
  return e < s
    ? `${formatHour(s)} a ${formatHour(e)} (cruza medianoche)`
    : `${formatHour(s)} a ${formatHour(e)}`;
}

export function formatPeriodLabel(range: TimeRange): string {
  const fmt = new Intl.DateTimeFormat('es-CO', {
    timeZone: BOGOTA_TZ,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${fmt.format(new Date(range.startMs))} – ${fmt.format(new Date(range.endMs))}`;
}

// ---------------------------------------------------------------------------
// Bre-B EMVCo QR validation, CRC-16/CCITT-FALSE, key & merchant extraction
// ---------------------------------------------------------------------------

export function normalizeBreBCode(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length < BREB_CODE_MIN_LENGTH || trimmed.length > BREB_CODE_MAX_LENGTH) return null;
  return trimmed;
}

export function crc16CcittFalse(text: string): number {
  const bytes = new TextEncoder().encode(text);
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

export function breBCrcValid(payload: string): boolean {
  const trimmed = payload.trim();
  if (trimmed.length < 8) return false;
  const hex = trimmed.slice(-4);
  if (!/^[0-9A-Fa-f]{4}$/.test(hex)) return false;
  const body = trimmed.slice(0, -4);
  if (!body.endsWith('6304')) return false;
  return crc16CcittFalse(body) === parseInt(hex, 16);
}

export function isBreBPayload(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < BREB_PAYLOAD_MIN_LENGTH || trimmed.length > BREB_PAYLOAD_MAX_LENGTH) return false;
  if (!trimmed.startsWith('0002')) return false;
  if (!trimmed.includes('6304')) return false;
  if (!breBCrcValid(trimmed)) return false;
  return trimmed.includes(BRE_B_MARKER);
}

function isAsciiDigitStr(value: string): boolean {
  return /^\d+$/.test(value);
}

/**
 * Reads a flat EMVCo TLV string into two-digit tag/value pairs.
 * Fails closed (returns null) if any tag, length, or bound is malformed.
 */
export function readEmvTlv(text: string): Record<string, string> | null {
  const fields: Record<string, string> = {};
  let index = 0;
  while (index < text.length) {
    if (index + 4 > text.length) return null;
    const tag = text.slice(index, index + 2);
    const lengthText = text.slice(index + 2, index + 4);
    if (!isAsciiDigitStr(tag) || !isAsciiDigitStr(lengthText)) return null;
    const length = Number(lengthText);
    const start = index + 4;
    const end = start + length;
    if (end > text.length) return null;
    fields[tag] = text.slice(start, end);
    index = end;
  }
  return fields;
}

function isValidKeyDigits(key: string): boolean {
  return key.length >= MIN_KEY_DIGITS && key.length <= MAX_KEY_DIGITS && isAsciiDigitStr(key);
}

/**
 * Extracts the Bre-B key from EMVCo merchant-account templates (tags 26..51)
 * whose GUI (tag 00) is CO.COM.RBM.LLA; tag 01 holds the key (6..20 digits).
 */
export function breBKey(payload: string): string | null {
  const top = readEmvTlv(payload.trim());
  if (!top) return null;
  for (const [tag, value] of Object.entries(top)) {
    const num = Number(tag);
    if (!Number.isInteger(num) || num < 26 || num > 51) continue;
    const template = readEmvTlv(value);
    if (!template) return null;
    if (template['00'] !== BRE_B_GUI) continue;
    const candidate = template['01']?.trim().replace(/\s+/g, '') ?? '';
    return isValidKeyDigits(candidate) ? candidate : null;
  }
  return null;
}

export type BreBMerchant = {
  name: string | null;
  city: string | null;
  key: string | null;
};

function hasLetter(value: string): boolean {
  return /\p{L}/u.test(value);
}

export function breBMerchant(payload: string): BreBMerchant {
  const trimmed = payload.trim();
  const top = isBreBPayload(trimmed) ? readEmvTlv(trimmed) : null;
  const rawName = top?.['59']?.trim() ?? '';
  const rawCity = top?.['60']?.trim() ?? '';
  const extractedKey = breBKey(trimmed);
  const pastedKey = trimmed.replace(/\s+/g, '');
  return {
    name: rawName && hasLetter(rawName) ? rawName : null,
    city: rawCity && hasLetter(rawCity) ? rawCity : null,
    key: extractedKey ?? (isValidKeyDigits(pastedKey) ? pastedKey : null),
  };
}

export type BreBValidationResult =
  | { ok: true; payload: string; merchant: BreBMerchant }
  | { ok: false; reason: 'empty' | 'too_short' | 'too_long' | 'format' | 'crc' | 'provider' };

export function validateBreBInput(raw: string): BreBValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: 'empty' };
  if (trimmed.length < BREB_PAYLOAD_MIN_LENGTH) return { ok: false, reason: 'too_short' };
  if (trimmed.length > BREB_PAYLOAD_MAX_LENGTH) return { ok: false, reason: 'too_long' };
  if (!trimmed.startsWith('0002') || !trimmed.includes('6304')) return { ok: false, reason: 'format' };
  if (!breBCrcValid(trimmed)) return { ok: false, reason: 'crc' };
  if (!trimmed.includes(BRE_B_MARKER)) return { ok: false, reason: 'provider' };
  return { ok: true, payload: trimmed, merchant: breBMerchant(trimmed) };
}

// ---------------------------------------------------------------------------
// Entity resolution, deduplication, and totals
// ---------------------------------------------------------------------------

export function entityKeyForAccount(account: string, app: string): string {
  const combined = `${account} ${app}`.toLowerCase();
  if (combined.includes('nequi')) return 'nequi';
  if (combined.includes('daviplata')) return 'daviplata';
  if (combined.includes('bancolombia')) return 'bancolombia';
  if (combined.includes('davivienda')) return 'davivienda';
  if (combined.includes('bbva')) return 'bbva';
  if (combined.includes('nu ') || combined.includes('nubank') || account.trim().toLowerCase() === 'nu') return 'nu';
  const base = (account.trim() || app.trim() || 'otra').toLowerCase();
  return base.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'otra';
}

export function entityDisplayName(entityKey: string): string {
  switch (entityKey) {
    case 'nequi':
      return 'Nequi';
    case 'daviplata':
      return 'Daviplata';
    case 'bancolombia':
      return 'Bancolombia';
    case 'davivienda':
      return 'Davivienda';
    case 'bbva':
      return 'BBVA';
    case 'nu':
      return 'Nu';
    default:
      return entityKey.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
  }
}

export function defaultProductForEntity(entityKey: string): AccountProduct {
  if (entityKey === 'nequi' || entityKey === 'daviplata') return 'bajo_monto';
  return 'desconocido';
}

export function showsMarkedQuestion(entityKey: string): boolean {
  return entityKey !== 'nequi' && entityKey !== 'daviplata';
}

const SOURCE_PRIORITY: Record<NoticeItem['source'], number> = {
  bank: 0,
  email: 1,
  bluetooth: 2,
};

/**
 * Collapses duplicate notices sharing the same entity, direction, and exact
 * integer peso amount within windowMs across any source (bank/email/bluetooth).
 */
export function dedupeCrossChannel(
  items: NoticeItem[],
  windowMs: number = DEBIT_DEDUPE_WINDOW_MS,
): NoticeItem[] {
  const ordered = [...items].sort((a, b) => {
    const p = (SOURCE_PRIORITY[a.source] ?? 9) - (SOURCE_PRIORITY[b.source] ?? 9);
    return p !== 0 ? p : a.at - b.at;
  });
  const kept: NoticeItem[] = [];
  // Two customers often pay exactly the same price. Each observation can
  // match at most one observation per other channel, never its own channel.
  const groups = new Map<string, {at: number; sources: Set<NoticeItem['source']>}[]>();
  const seen = new Set<string>();
  for (const candidate of ordered) {
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    const entity = entityKeyForAccount(candidate.account, candidate.app);
    const key = [entity, candidate.amount, candidate.direction].join('/');
    const group = groups.get(key) ?? [];
    const match = group.find(entry => !entry.sources.has(candidate.source) &&
      Math.abs(entry.at - candidate.at) <= windowMs);
    if (match) match.sources.add(candidate.source);
    else {
      group.push({at: candidate.at, sources: new Set([candidate.source])});
      groups.set(key, group);
      kept.push(candidate);
    }
  }
  return kept.sort((a, b) => b.at - a.at);
}

export type PeriodTotal = {
  amount: number;
  count: number;
  unverifiedCount: number;
  startMs: number;
  endMs: number;
};

export type TotalsSummary = {
  day: PeriodTotal;
  week: PeriodTotal;
  month: PeriodTotal;
};

function summarizeRange(items: NoticeItem[], range: TimeRange): PeriodTotal {
  const inRange = items.filter((it) => it.direction === 'credit' && it.at >= range.startMs && it.at < range.endMs);
  const verified = dedupeCrossChannel(inRange.filter((it) => it.verified));
  const unverified = inRange.filter((it) => !it.verified);
  return {
    amount: verified.reduce((sum, it) => sum + Math.max(0, Math.trunc(it.amount)), 0),
    count: verified.length,
    unverifiedCount: unverified.length,
    startMs: range.startMs,
    endMs: range.endMs,
  };
}

export function computeTotals(items: NoticeItem[], schedule: DaySchedule, nowMs: number): TotalsSummary {
  const dayRange = localDayRange(nowMs, schedule);
  const weekRange = localWeekRange(nowMs, schedule.startHour);
  const mRange = monthWindow(nowMs);
  return {
    day: summarizeRange(items, dayRange),
    week: summarizeRange(items, weekRange),
    month: summarizeRange(items, mRange),
  };
}

export type DailyBucket = {
  key: string;
  shortLabel: string;
  label: string;
  amount: number;
  count: number;
};

export function dailyBucketsForWeek(items: NoticeItem[], weekStartMs: number): DailyBucket[] {
  const verified = dedupeCrossChannel(items.filter((it) => it.direction === 'credit' && it.verified));
  const buckets: DailyBucket[] = [];
  const shortFmt = new Intl.DateTimeFormat('es-CO', { timeZone: BOGOTA_TZ, weekday: 'short' });
  const labelFmt = new Intl.DateTimeFormat('es-CO', { timeZone: BOGOTA_TZ, day: 'numeric', month: 'short' });
  for (let i = 0; i < 7; i++) {
    const startMs = weekStartMs + i * DAY_MS;
    const endMs = startMs + DAY_MS;
    const matches = verified.filter((it) => it.at >= startMs && it.at < endMs);
    const refDate = new Date(startMs + 12 * HOUR_MS);
    buckets.push({
      key: String(startMs),
      shortLabel: shortFmt.format(refDate).replace(/\./g, ''),
      label: labelFmt.format(refDate).replace(/\./g, ''),
      amount: matches.reduce((sum, it) => sum + Math.max(0, Math.trunc(it.amount)), 0),
      count: matches.length,
    });
  }
  return buckets;
}

// ---------------------------------------------------------------------------
// 4x1000 Radar (GMF) — Colombian rules 2025 & 2026
// ---------------------------------------------------------------------------

export type GmfRule = {
  year: number;
  uvtPesos: number;
  generalLimitUvt: number;
  lowAmountLimitUvt: number;
  ratePerThousand: number;
  source: string;
};

export const GMF_RULES: Record<number, GmfRule> = {
  2025: {
    year: 2025,
    uvtPesos: 49_799,
    generalLimitUvt: 350,
    lowAmountLimitUvt: 65,
    ratePerThousand: 4,
    source: 'Art. 872 y 879 E.T.; Resolución DIAN 000193/2024 (UVT 2025)',
  },
  2026: {
    year: 2026,
    uvtPesos: 52_374,
    generalLimitUvt: 350,
    lowAmountLimitUvt: 65,
    ratePerThousand: 4,
    source: 'Art. 872 y 879 E.T.; Resolución DIAN 000238/2025 (UVT 2026)',
  },
};

export function gmfRuleForYear(year: number): GmfRule | null {
  return GMF_RULES[year] ?? null;
}

/** Art. 868 E.T.: round UVT * value half-up to the nearest 1,000 COP. */
export function limitPesos(uvt: number, rule: GmfRule): number {
  return Math.floor((uvt * rule.uvtPesos + 500) / 1000) * 1000;
}

export type CupoStatus = 'remaining' | 'exhausted' | 'no_exemption' | 'not_configured';

export type AccountSummary = {
  entityKey: string;
  displayName: string;
  product: AccountProduct;
  marked: boolean;
  received: number;
  receivedCount: number;
  spent: number;
  limit: number | null;
  remaining: number | null;
  gmf: number;
  configured: boolean;
  status: CupoStatus;
  debits: NoticeItem[];
};

export type RadarSummary = {
  accounts: AccountSummary[];
  totalReceived: number;
  totalSpent: number;
  totalGmf: number;
  rule: GmfRule | null;
  limitingAccount: AccountSummary | null;
  window: TimeRange;
  exemptKey: string | null;
};

/**
 * Enforces the Colombian single-exempt-account invariant: only one ahorro
 * account may be marked as exempt at a time.
 */
export function setSingleExemptAccount(
  accounts: Record<string, AccountPref>,
  entityKey: string,
  marked: boolean,
): Record<string, AccountPref> {
  const next: Record<string, AccountPref> = {};
  for (const [k, v] of Object.entries(accounts)) {
    next[k] = marked ? { ...v, marked: false } : { ...v };
  }
  const existing = next[entityKey] ?? {
    product: defaultProductForEntity(entityKey),
    marked: false,
  };
  next[entityKey] = {
    ...existing,
    product: existing.product === 'desconocido' && marked ? 'ahorro' : existing.product,
    marked: marked && (existing.product === 'ahorro' || existing.product === 'desconocido'),
  };
  return next;
}

export function setAccountProduct(
  accounts: Record<string, AccountPref>,
  entityKey: string,
  product: AccountProduct,
): Record<string, AccountPref> {
  const existing = accounts[entityKey] ?? { product, marked: false };
  return {
    ...accounts,
    [entityKey]: {
      ...existing,
      product,
      marked: product === 'ahorro' ? existing.marked : false,
    },
  };
}

export function summarizeRadar(
  items: NoticeItem[],
  accountPrefs: Record<string, AccountPref>,
  nowMs: number,
  explicitRule?: GmfRule | null,
): RadarSummary {
  const window = monthWindow(nowMs);
  const year = bogotaCalendarDate(nowMs).year;
  const rule = explicitRule === undefined ? gmfRuleForYear(year) : explicitRule;

  const inMonth = items.filter((it) => it.at >= window.startMs && it.at < window.endMs);
  const verifiedCredits = dedupeCrossChannel(inMonth.filter((it) => it.direction === 'credit' && it.verified));
  const uniqueDebits = dedupeCrossChannel(inMonth.filter((it) => it.direction === 'debit'));

  const keySet = new Set<string>(Object.keys(accountPrefs));
  for (const it of [...verifiedCredits, ...uniqueDebits]) {
    keySet.add(entityKeyForAccount(it.account, it.app));
  }

  const keys = Array.from(keySet).sort((a, b) => entityDisplayName(a).localeCompare(entityDisplayName(b), 'es'));

  // Resolve products and guarantee at most one marked ahorro account.
  let exemptKey: string | null = null;
  const resolved = keys.map((entityKey) => {
    const pref = accountPrefs[entityKey];
    const product = pref?.product ?? defaultProductForEntity(entityKey);
    const wantsMarked = product === 'ahorro' && pref?.marked === true;
    const marked = wantsMarked && exemptKey === null;
    if (marked) exemptKey = entityKey;
    return {
      entityKey,
      displayName: pref?.label?.trim() || entityDisplayName(entityKey),
      product,
      marked,
    };
  });

  const generalLimit = rule ? limitPesos(rule.generalLimitUvt, rule) : null;
  const lowAmountLimit = rule ? limitPesos(rule.lowAmountLimitUvt, rule) : null;

  const markedTaxable: Record<string, number> = {};
  let markedRemaining = generalLimit ?? 0;
  if (exemptKey && generalLimit !== null && rule) {
    const markedDebits = uniqueDebits
      .filter((d) => entityKeyForAccount(d.account, d.app) === exemptKey)
      .sort((a, b) => a.at - b.at);
    for (const d of markedDebits) {
      const amount = Math.max(0, Math.trunc(d.amount));
      const taxable = Math.max(0, amount - markedRemaining);
      markedRemaining = Math.max(0, markedRemaining - amount);
      markedTaxable[exemptKey] = (markedTaxable[exemptKey] ?? 0) + taxable;
    }
  }

  const accounts: AccountSummary[] = resolved.map((acc) => {
    const credits = verifiedCredits.filter((c) => entityKeyForAccount(c.account, c.app) === acc.entityKey);
    const debits = uniqueDebits
      .filter((d) => entityKeyForAccount(d.account, d.app) === acc.entityKey)
      .sort((a, b) => b.at - a.at);
    const received = credits.reduce((sum, c) => sum + Math.max(0, Math.trunc(c.amount)), 0);
    const spent = debits.reduce((sum, d) => sum + Math.max(0, Math.trunc(d.amount)), 0);

    if (!rule || acc.product === 'desconocido') {
      return {
        ...acc,
        received,
        receivedCount: credits.length,
        spent,
        limit: null,
        remaining: null,
        gmf: 0,
        configured: false,
        status: 'not_configured',
        debits,
      };
    }

    if (acc.product === 'ahorro' && acc.marked && generalLimit !== null) {
      const taxed = markedTaxable[acc.entityKey] ?? 0;
      const remaining = Math.max(0, generalLimit - spent);
      return {
        ...acc,
        received,
        receivedCount: credits.length,
        spent,
        limit: generalLimit,
        remaining,
        gmf: Math.floor((taxed * rule.ratePerThousand) / 1000),
        configured: true,
        status: remaining <= 0 ? 'exhausted' : 'remaining',
        debits,
      };
    }

    if (acc.product === 'bajo_monto' && lowAmountLimit !== null) {
      let remaining = lowAmountLimit;
      let taxed = 0;
      const asc = [...debits].sort((a, b) => a.at - b.at);
      for (const d of asc) {
        const amount = Math.max(0, Math.trunc(d.amount));
        taxed += Math.max(0, amount - remaining);
        remaining = Math.max(0, remaining - amount);
      }
      const left = Math.max(0, lowAmountLimit - spent);
      return {
        ...acc,
        received,
        receivedCount: credits.length,
        spent,
        limit: lowAmountLimit,
        remaining: left,
        gmf: Math.floor((taxed * rule.ratePerThousand) / 1000),
        configured: true,
        status: left <= 0 ? 'exhausted' : 'remaining',
        debits,
      };
    }

    // corriente or unmarked ahorro: 4x1000 from peso 1
    return {
      ...acc,
      received,
      receivedCount: credits.length,
      spent,
      limit: null,
      remaining: null,
      gmf: Math.floor((spent * rule.ratePerThousand) / 1000),
      configured: true,
      status: 'no_exemption',
      debits,
    };
  });

  const limitingAccount =
    accounts
      .filter((a) => a.configured && a.remaining !== null && a.remaining > 0)
      .sort((a, b) => (a.remaining ?? Infinity) - (b.remaining ?? Infinity))[0] ?? null;

  return {
    accounts,
    totalReceived: accounts.reduce((sum, a) => sum + a.received, 0),
    totalSpent: accounts.reduce((sum, a) => sum + a.spent, 0),
    totalGmf: accounts.reduce((sum, a) => sum + a.gmf, 0),
    rule,
    limitingAccount,
    window,
    exemptKey,
  };
}

// ---------------------------------------------------------------------------
// History filtering & clipboard formatting
// ---------------------------------------------------------------------------

export type NoticeFilter = {
  query?: string;
  app?: string;
  direction?: 'all' | 'credit' | 'debit';
  verified?: 'all' | 'verified' | 'unverified';
  range?: TimeRange;
};

export function sourceLabel(source: NoticeItem['source']): string {
  switch (source) {
    case 'bank':
      return 'Notificación';
    case 'bluetooth':
      return 'Bluetooth';
    case 'email':
      return 'Correo';
  }
}

export function filterNotices(items: NoticeItem[], filter: NoticeFilter): NoticeItem[] {
  const q = (filter.query ?? '').trim().toLowerCase();
  const qDigits = q.replace(/\D+/g, '');
  return items
    .filter((item) => {
      if (filter.app && item.app !== filter.app) return false;
      if (filter.direction === 'credit' && item.direction !== 'credit') return false;
      if (filter.direction === 'debit' && item.direction !== 'debit') return false;
      if (filter.verified === 'verified' && !item.verified) return false;
      if (filter.verified === 'unverified' && item.verified) return false;
      if (filter.range && (item.at < filter.range.startMs || item.at >= filter.range.endMs)) return false;
      if (!q) return true;
      const haystack = [
        item.app,
        item.account,
        sourceLabel(item.source),
        item.direction === 'credit' ? 'abono recibido ingreso' : 'salida debito envío',
        item.verified ? 'verificado' : 'no verificado sin sumar',
        formatCop(item.amount),
        String(item.amount),
        formatDateTimeBogota(item.at),
        item.id,
      ]
        .join(' ')
        .toLowerCase();
      if (haystack.includes(q)) return true;
      if (qDigits && String(item.amount).includes(qDigits)) return true;
      return false;
    })
    .sort((a, b) => b.at - a.at);
}

export function formatNoticeCopy(item: NoticeItem): string {
  const dir = item.direction === 'credit' ? 'Abono detectado' : 'Salida detectada';
  const status = item.verified
    ? 'Origen verificado · no es confirmación del banco'
    : 'Aviso detectado · no verificado por el banco';
  return [
    `Rencash Libre · ${dir}`,
    `Monto: ${formatCop(item.amount)} COP`,
    `App: ${item.app}`,
    `Cuenta: ${item.account || entityDisplayName(entityKeyForAccount(item.account, item.app))}`,
    `Origen: ${sourceLabel(item.source)}`,
    `Fecha: ${formatDateTimeBogota(item.at)}`,
    `Estado: ${status}`,
    `ID: ${item.id}`,
  ].join('\n');
}

export function formatClosingSummary(totals: TotalsSummary, period: 'day' | 'week' | 'month'): string {
  const target = totals[period];
  const label = period === 'day' ? 'Hoy' : period === 'week' ? 'Esta semana' : 'Este mes';
  return [
    `Rencash Libre · Resumen (${label})`,
    `Total detectado (COP): ${formatCop(target.amount)}`,
    `Avisos sumados: ${target.count}`,
    `Período: ${formatPeriodLabel({ startMs: target.startMs, endMs: target.endMs })}`,
    'Nota: los avisos son observaciones locales, no confirmaciones bancarias.',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Export / Import JSON backup
// ---------------------------------------------------------------------------

export function exportFileName(nowMs: number): string {
  const d = bogotaCalendarDate(nowMs);
  return `rencash-libre-avisos-${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}.json`;
}

export function exportNoticesJson(items: NoticeItem[]): string {
  const ordered = [...items].sort((a, b) => b.at - a.at);
  return JSON.stringify(
    ordered.map((it) => ({
      id: it.id,
      amount: Math.trunc(it.amount),
      at: Math.trunc(it.at),
      app: it.app,
      direction: it.direction,
      account: it.account,
      source: it.source,
      verified: Boolean(it.verified),
    })),
    null,
    2,
  );
}

export type ParsedNoticesImport = {
  items: NoticeItem[];
  invalid: number;
  tooLarge: boolean;
  malformed: boolean;
};

function isValidDirection(v: unknown): v is NoticeItem['direction'] {
  return v === 'credit' || v === 'debit';
}

function isValidSource(v: unknown): v is NoticeItem['source'] {
  return v === 'bank' || v === 'bluetooth' || v === 'email';
}

export function parseNoticesImport(raw: string): ParsedNoticesImport {
  const byteLen = new TextEncoder().encode(raw).length;
  if (byteLen > MAX_IMPORT_BYTES) {
    return { items: [], invalid: 0, tooLarge: true, malformed: false };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.trim());
  } catch {
    return { items: [], invalid: 1, tooLarge: false, malformed: true };
  }
  if (!Array.isArray(parsed)) {
    return { items: [], invalid: 1, tooLarge: false, malformed: true };
  }
  const items: NoticeItem[] = [];
  let invalid = 0;
  for (let i = 0; i < parsed.length; i++) {
    const row = parsed[i];
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      invalid++;
      continue;
    }
    const r = row as Record<string, unknown>;
    const app = typeof r.app === 'string' ? r.app.trim() : '';
    const account = typeof r.account === 'string' ? r.account.trim() : '';
    const amount = typeof r.amount === 'number' && Number.isFinite(r.amount) ? Math.trunc(r.amount) : -1;
    const at = typeof r.at === 'number' && Number.isFinite(r.at) ? Math.trunc(r.at) : -1;
    const direction = isValidDirection(r.direction) ? r.direction : null;
    const source: NoticeItem['source'] = isValidSource(r.source) ? r.source : 'bank';
    const verified = r.verified === true;
    const id =
      typeof r.id === 'string' && r.id.trim()
        ? r.id.trim()
        : `imp_${at}_${amount}_${app.replace(/[^a-z0-9]/gi, '').slice(0, 12)}_${i}`;

    if (!app || amount < 0 || at <= 0 || !direction) {
      invalid++;
      continue;
    }
    items.push({ id, amount, at, app, direction, account, source, verified });
  }
  return { items, invalid, tooLarge: false, malformed: false };
}

export function mergeImportedNotices(existing: NoticeItem[], incoming: NoticeItem[]): {
  merged: NoticeItem[];
  added: number;
  skipped: number;
} {
  const seenIds = new Set(existing.map((e) => e.id));
  const fresh: NoticeItem[] = [];
  let skipped = 0;
  for (const item of incoming) {
    if (seenIds.has(item.id)) {
      skipped++;
      continue;
    }
    const key = entityKeyForAccount(item.account, item.app);
    const dup = existing.some(
      (e) =>
        e.direction === item.direction &&
        e.amount === item.amount &&
        entityKeyForAccount(e.account, e.app) === key &&
        Math.abs(e.at - item.at) <= DEBIT_DEDUPE_WINDOW_MS,
    );
    if (dup) {
      skipped++;
      continue;
    }
    seenIds.add(item.id);
    fresh.push(item);
  }
  return {
    merged: [...existing, ...fresh].sort((a, b) => b.at - a.at),
    added: fresh.length,
    skipped,
  };
}

// ---------------------------------------------------------------------------
// Per-account UI preferences codec
// ---------------------------------------------------------------------------

function isProduct(v: unknown): v is AccountProduct {
  return v === 'ahorro' || v === 'corriente' || v === 'bajo_monto' || v === 'desconocido';
}

export function readLibrePrefs(raw: string | null): LibrePrefs {
  if (!raw) return { ...DEFAULT_LIBRE_PREFS, schedule: { ...DEFAULT_LIBRE_PREFS.schedule }, accounts: {} };
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ...DEFAULT_LIBRE_PREFS, schedule: { ...DEFAULT_LIBRE_PREFS.schedule }, accounts: {} };
    }
    const sched = (value.schedule && typeof value.schedule === 'object' ? value.schedule : {}) as Record<
      string,
      unknown
    >;
    const rawBreB = typeof value.breBPayload === 'string' ? value.breBPayload.trim() : '';
    const breBPayload = rawBreB && isBreBPayload(rawBreB) ? rawBreB : null;

    const accounts: Record<string, AccountPref> = {};
    let exemptTaken = false;
    if (value.accounts && typeof value.accounts === 'object' && !Array.isArray(value.accounts)) {
      for (const [k, v] of Object.entries(value.accounts as Record<string, unknown>)) {
        if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
        const entry = v as Record<string, unknown>;
        const product = isProduct(entry.product) ? entry.product : defaultProductForEntity(k);
        const wantsMarked = product === 'ahorro' && entry.marked === true;
        const marked = wantsMarked && !exemptTaken;
        if (marked) exemptTaken = true;
        accounts[k] = {
          product,
          marked,
          ...(typeof entry.label === 'string' && entry.label.trim() ? { label: entry.label.trim().slice(0, 40) } : {}),
        };
      }
    }

    return {
      onboardingDone: value.onboardingDone === true,
      listenerActivated: value.listenerActivated === true,
      hideAmounts: value.hideAmounts === true,
      schedule: {
        startHour: normalizeHour(sched.startHour),
        endHour: normalizeHour(sched.endHour),
      },
      breBPayload,
      requireBiometricForQr: value.requireBiometricForQr !== false,
      showAllNotices: value.showAllNotices === true,
      accounts,
    };
  } catch {
    return { ...DEFAULT_LIBRE_PREFS, schedule: { ...DEFAULT_LIBRE_PREFS.schedule }, accounts: {} };
  }
}
