import { createCollectionJournal } from '../../factus-collections/src/collections.mjs';

// Bogotá uses UTC-05:00 throughout the year. Keep creation times in the same
// six-digit UTC format as the journal's pagination cursor.
const dayMs = 86_400_000;
const offsetMs = 5 * 3_600_000;
const timestamp = ms => new Date(ms).toISOString().replace('Z', '000Z');
const localDay = ms => new Date(ms - offsetMs).toISOString().slice(0, 10);
const statusSql = "CASE WHEN status = 'ready' AND expires_at <= ? THEN 'expired' ELSE status END";

function periodBounds(now, days) {
  const end = Date.parse(localDay(now) + 'T00:00:00-05:00') + dayMs;
  return [timestamp(end - days * dayMs), timestamp(end)];
}

function parseExpiry(value) {
  if (!value) return null;
  const local = /^(\d{2})-(\d{2})-(\d{4}) (0[1-9]|1[0-2]):(\d{2}):(\d{2}) (AM|PM)$/.exec(value);
  if (local) {
    const [, day, month, year, hour, minutes, seconds, ampm] = local;
    const hours = Number(hour) % 12 + (ampm === 'PM' ? 12 : 0);
    value = `${year}-${month}-${day}T${String(hours).padStart(2, '0')}:${minutes}:${seconds}-05:00`;
  }
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/.test(value)) return null;
  const date = value.slice(0, 10);
  const ms = Date.parse(value.replace(' ', 'T'));
  if (!Number.isFinite(ms) || new Date(date).toISOString().slice(0, 10) !== date) return null;
  return new Date(ms).toISOString();
}

const money = cents => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

export function createSqliteCollections({ sql, ...options }) {
  if (typeof sql?.exec !== 'function') throw new TypeError('Missing SQLite storage');
  sql.exec(`CREATE TABLE IF NOT EXISTS collection_attempts (
    merchant_id TEXT NOT NULL, id TEXT NOT NULL, request_id TEXT NOT NULL,
    reference_code TEXT NOT NULL UNIQUE, secret_ref TEXT NOT NULL, amount TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending_verification' CHECK (status IN ('ready','paid','pending_verification')),
    created_at TEXT NOT NULL, expires_at TEXT, qr TEXT, note TEXT, note_lower TEXT,
    PRIMARY KEY (merchant_id, id), UNIQUE (merchant_id, request_id)
  )`);
  sql.exec(`CREATE INDEX IF NOT EXISTS collection_attempts_history_idx
    ON collection_attempts (merchant_id, created_at DESC, id DESC)`);

  const rows = (query, ...params) => sql.exec(query, ...params).toArray();
  const store = {
    findId(merchant, id) {
      return rows('SELECT * FROM collection_attempts WHERE merchant_id = ? AND id = ?', merchant, id)[0];
    },
    findRequest(merchant, request) {
      return rows('SELECT * FROM collection_attempts WHERE merchant_id = ? AND request_id = ?', merchant, request)[0];
    },
    findReference(merchant, reference) {
      return rows('SELECT * FROM collection_attempts WHERE merchant_id = ? AND reference_code = ?', merchant, reference.toLowerCase())[0];
    },
    insert({ merchant, request, id, canonical, referenceCode, secretRef, note }) {
      // SQLite lower() is ASCII-only. Fold notes in JS so accented searches work.
      return rows(`INSERT INTO collection_attempts
        (merchant_id, request_id, id, amount, reference_code, secret_ref, created_at, note, note_lower)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (merchant_id, request_id) DO NOTHING RETURNING *`,
      merchant, request, id, canonical, referenceCode, secretRef, timestamp(Date.now()), note, note?.toLowerCase() ?? null)[0];
    },
    update(row, result) {
      return rows(`UPDATE collection_attempts SET status = ?, qr = ?, expires_at = ?
        WHERE merchant_id = ? AND id = ? AND status <> 'paid' RETURNING *`,
      result.status, result.qr ?? null, parseExpiry(result.qr_expires_at), row.merchant_id, row.id)[0];
    },
    history({ merchant, createdAt, id, status, query, limit, days }) {
      const now = Date.now();
      const params = [new Date(now).toISOString(), merchant];
      const filters = ['merchant_id = ?'];
      if (createdAt) {
        filters.push('(created_at, id) < (?, ?)');
        params.push(createdAt, id);
      }
      if (days) {
        filters.push('created_at >= ? AND created_at < ?');
        params.push(...periodBounds(now, days));
      }
      if (query) {
        filters.push('(instr(note_lower, ?) OR instr(reference_code, ?) OR instr(id, ?))');
        const term = query.toLowerCase();
        params.push(term, term, term);
      }
      return rows(`SELECT * FROM (
          SELECT id, amount, note, expires_at, created_at, ${statusSql} AS status
          FROM collection_attempts WHERE ${filters.join(' AND ')}
        ) WHERE (? IS NULL OR status = ?) ORDER BY created_at DESC, id DESC LIMIT ?`,
      ...params, status ?? null, status ?? null, limit);
    },
    summarize(merchant, days) {
      const now = Date.now();
      const [start, end] = periodBounds(now, days);
      const daily = rows(`WITH attempts AS (
          SELECT date(created_at, '-5 hours') AS day, CAST(replace(amount, '.', '') AS INTEGER) AS cents,
            ${statusSql} AS status
          FROM collection_attempts WHERE merchant_id = ? AND created_at >= ? AND created_at < ?
        )
        SELECT day, sum(cents) FILTER (WHERE status = 'paid') AS paid,
          sum(cents) FILTER (WHERE status = 'ready') AS open,
          count(*) FILTER (WHERE status = 'paid') AS paid_count,
          count(*) FILTER (WHERE status = 'ready') AS open_count,
          count(*) FILTER (WHERE status = 'pending_verification') AS pending_count,
          count(*) FILTER (WHERE status = 'expired') AS expired_count
        FROM attempts GROUP BY day`, new Date(now).toISOString(), merchant, start, end);
      const totals = key => daily.reduce((sum, day) => sum + (day[key] ?? 0), 0);
      return {
        paid_amount: money(totals('paid')), paid_count: totals('paid_count'),
        open_amount: money(totals('open')), open_count: totals('open_count'),
        pending_count: totals('pending_count'), expired_count: totals('expired_count'),
        days: Array.from({ length: days }, (_, index) => {
          const date = localDay(Date.parse(start) + index * dayMs);
          const day = daily.find(row => row.day === date);
          return { date, amount: money(day?.paid ?? 0), count: day?.paid_count ?? 0 };
        }),
      };
    },
  };
  return createCollectionJournal({ ...options, store });
}
