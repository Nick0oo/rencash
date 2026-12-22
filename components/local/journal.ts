import type { Collection, HistoryItem, Period, Summary } from '../merchant-pilot/api';
import type { SQLiteDatabase } from 'expo-sqlite';
import { PILOT_MINIMUM_AMOUNT_COP, MAXIMUM_AMOUNT_COP } from '../../shared/factus-sandbox';

export type Sale = Required<Collection> & {
  createdAt: string;
  requestId: string;
  reference: string;
};
export function ensure(ok: unknown): asserts ok {
  if (!ok) throw new Error('Datos de cobro o copia no válidos.');
}
export function uuid(value: string) {
  ensure(typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value));
  return value.toLowerCase();
}
export function amount(value: unknown) {
  ensure(
    (typeof value === 'string' || typeof value === 'number') &&
      /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(String(value)),
  );
  ensure(Number(value) >= PILOT_MINIMUM_AMOUNT_COP && Number(value) <= MAXIMUM_AMOUNT_COP);
  return Number(value).toFixed(2);
}
export function note(value?: string | null) {
  if (value == null) return null;
  ensure(typeof value === 'string' && !value.includes('\0') && [...value].length <= 140);
  encodeURIComponent(value);
  return value.trim() || null;
}
function png(qr: string) {
  ensure(typeof qr === 'string' && qr.length <= 200000 && qr.startsWith('data:image/png;base64,'));
  const encoded = qr.slice(22),
    raw = atob(encoded);
  ensure(btoa(raw) === encoded && raw.startsWith('\x89PNG\r\n\x1a\n'));
  const bytes = new DataView(Uint8Array.from(raw, (c) => c.charCodeAt(0)).buffer);
  let data = false;
  for (let i = 8; i + 12 <= raw.length; ) {
    const n = bytes.getUint32(i),
      end = i + 8 + n,
      type = raw.slice(i + 4, i + 8);
    ensure(end + 4 <= raw.length && /^[a-zA-Z]{4}$/.test(type));
    let crc = -1;
    for (let j = i + 4; j < end; j++) {
      crc ^= bytes.getUint8(j);
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    ensure(~crc >>> 0 === bytes.getUint32(end));
    if (i === 8) {
      ensure(type === 'IHDR' && n === 13);
      for (const d of [bytes.getUint32(16), bytes.getUint32(20)]) ensure(d > 0 && d <= 4096);
    } else ensure(type !== 'IHDR');
    if (type === 'IDAT' && n) data = true;
    if (type === 'IEND') {
      ensure(data && !n && end + 4 === raw.length);
      return;
    }
    i = end + 4;
  }
  throw Error('QR inválido.');
}
export function expiry(value: string | null) {
  if (value === null) return null;
  ensure(typeof value === 'string');
  const local = /^(\d{2})-(\d{2})-(\d{4}) (0[1-9]|1[0-2]):(\d{2}):(\d{2}) (AM|PM)$/.exec(value);
  if (local) {
    const [, d, m, y, h, min, s, ap] = local;
    value =
      y +
      '-' +
      m +
      '-' +
      d +
      'T' +
      String((Number(h) % 12) + (ap === 'PM' ? 12 : 0)).padStart(2, '0') +
      ':' +
      min +
      ':' +
      s +
      '-05:00';
  }
  ensure(/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:?\d\d)$/.test(value));
  ensure(new Date(value.slice(0, 10)).toISOString().slice(0, 10) === value.slice(0, 10));
  return new Date(value.replace(' ', 'T')).toISOString();
}
export function validate(s: Sale) {
  ensure(
    Object.keys(s).sort().join() ===
      'amount,createdAt,expiresAt,id,note,qr,reference,requestId,status',
  );
  for (const id of [s.id, s.reference, s.requestId]) ensure(uuid(id) === id);
  ensure(amount(s.amount) === s.amount && note(s.note) === s.note);
  ensure(s.createdAt && expiry(s.createdAt) === s.createdAt && expiry(s.expiresAt) === s.expiresAt);
  ensure(['ready', 'paid', 'pending_verification'].includes(s.status));
  if (s.status === 'pending_verification') ensure(s.qr === null && s.expiresAt === null);
  if (s.status === 'ready' || s.qr !== null) png(s.qr!);
}
const date = (ms: number) => new Date(ms - 18000000).toISOString().slice(0, 10);
function calendar(period: Period, now: number) {
  const size = { today: 1, week: 7, month: 30 }[period];
  ensure(Number.isInteger(size));
  return Array.from({ length: size }, (_, i) => date(now - (size - i - 1) * 86400000));
}
export function summary(items: HistoryItem[], period: Period, now: number): Summary {
  let paid = 0,
    open = 0,
    paidCount = 0,
    openCount = 0,
    pendingCount = 0,
    expiredCount = 0;
  const days = calendar(period, now).map((date) => ({ date, cents: 0, count: 0 }));
  for (const item of items) {
    const key = date(Date.parse(item.createdAt!)),
      day = days.find((d) => d.date === key);
    if (!day) continue;
    const cents = Math.round(Number(item.amount) * 100);
    switch (item.status) {
      case 'paid':
        paid += cents;
        paidCount++;
        day.cents += cents;
        day.count++;
        break;
      case 'ready':
        open += cents;
        openCount++;
        break;
      case 'expired':
        expiredCount++;
        break;
      case 'pending_verification':
        pendingCount++;
    }
  }
  const money = (n: number) => (n / 100).toFixed(2);
  return {
    period,
    paidAmount: money(paid),
    openAmount: money(open),
    paidCount,
    openCount,
    pendingCount,
    expiredCount,
    days: days.map(({ date, cents, count }) => ({ date, count, amount: money(cents) })),
  };
}
export function journal(db: SQLiteDatabase) {
  db.execSync(
    'CREATE TABLE IF NOT EXISTS sales(id TEXT PRIMARY KEY, requestId TEXT UNIQUE, reference TEXT UNIQUE, amount TEXT, note TEXT, createdAt TEXT, status TEXT, expiresAt TEXT, qr TEXT)',
  );
  function insert(s: Sale) {
    db.runSync(
      'INSERT INTO sales VALUES(?,?,?,?,?,?,?,?,?)',
      s.id,
      s.requestId,
      s.reference,
      s.amount,
      s.note,
      s.createdAt,
      s.status,
      s.expiresAt,
      s.qr,
    );
  }
  function items(now: number, period?: Period, q = '') {
    const dates = period ? calendar(period, now) : null;
    const query = q.trim().toLowerCase();
    return db
      .getAllSync<HistoryItem & { reference: string }>(
        'SELECT id,reference,amount,note,createdAt,status,expiresAt FROM sales ORDER BY createdAt DESC,id DESC',
      )
      .filter(
        (s) =>
          (!dates || dates.includes(date(Date.parse(s.createdAt!)))) &&
          [s.note || '', s.id, s.reference].some((x) => x.toLowerCase().includes(query)),
      )
      .map(({ reference, ...s }) =>
        s.status === 'ready' && s.expiresAt && Date.parse(s.expiresAt) <= now
          ? { ...s, status: 'expired' as const }
          : s,
      );
  }
  return {
    insert,
    items,
    byId: (id: string) => db.getFirstSync<Sale>('SELECT * FROM sales WHERE id=?', id),
    byRequest: (id: string) => db.getFirstSync<Sale>('SELECT * FROM sales WHERE requestId=?', id),
    all: () => db.getAllSync<Sale>('SELECT * FROM sales'),
    update(s: Sale) {
      validate(s);
      db.runSync(
        "UPDATE sales SET status=?,expiresAt=?,qr=? WHERE id=? AND reference=? AND status!='paid'",
        s.status,
        s.expiresAt,
        s.qr,
        s.id,
        s.reference,
      );
    },
    replace(rows: Sale[]) {
      ensure(Array.isArray(rows));
      rows.forEach(validate);
      for (const key of ['id', 'reference', 'requestId'] as const)
        ensure(new Set(rows.map((s) => s[key])).size === rows.length);
      db.withTransactionSync(() => {
        db.execSync('DELETE FROM sales');
        rows.forEach(insert);
      });
    },
  };
}
