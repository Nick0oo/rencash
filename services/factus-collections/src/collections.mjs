import { randomUUID } from 'node:crypto';

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const pageSize = 20;
const historyStatuses = ['ready', 'paid', 'pending_verification', 'expired'];
const periodDays = { today: 1, week: 7, month: 30 };
const bogotaToday = "(statement_timestamp() AT TIME ZONE 'America/Bogota')::date";
const collectionStatus = "CASE WHEN status = 'ready' AND expires_at <= statement_timestamp() THEN 'expired' ELSE status END";
const error = code => Object.assign(new Error(code), { code });
function daysForPeriod(period) {
  if (typeof period !== 'string' || !Object.hasOwn(periodDays, period)) throw error('invalid_input');
  return periodDays[period];
}
function bogotaPeriodFilter(daysParameter) {
  return `created_at >= ((${bogotaToday} + 1 - ${daysParameter}::int)::timestamp AT TIME ZONE 'America/Bogota')
    AND created_at < ((${bogotaToday} + 1)::timestamp AT TIME ZONE 'America/Bogota')
    AND created_at <> '1970-01-01T00:00:00Z'::timestamptz`;
}
function uuid(value) {
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw error('invalid_input');
  return value.toLowerCase();
}
function amount(value, provider = false) {
  if (provider && typeof value === 'number') value = String(value);
  if (typeof value !== 'string' || value.length > 11 || !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(value)) throw error('invalid_input');
  const [whole, fraction = ''] = value.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents < 100000n || cents > 1210000000n) throw error('invalid_input');
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}
function optionalText(value) {
  if (value == null) return null;
  if (typeof value !== 'string' || value.includes('\0') || !value.isWellFormed() || [...value].length > 140) throw error('invalid_input');
  return value.trim() || null;
}
function decodeCursor(value) {
  if (value == null) return [null, null];
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(value)) throw error('invalid_input');
  try {
    const tuple = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(tuple) || tuple.length !== 2) throw error('invalid_input');
    const [createdAt, id] = tuple;
    // Keep the database's six fractional digits for the ordering comparison.
    if (typeof createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(createdAt) || new Date(createdAt).toISOString().slice(0, 23) !== createdAt.slice(0, 23)) throw error('invalid_input');
    return [createdAt, uuid(id)];
  } catch {
    throw error('invalid_input');
  }
}
const publicItem = row => ({
  id: row.id,
  amount: row.amount,
  status: row.status,
  expiresAt: row.expires_at == null ? null : new Date(row.expires_at).toISOString(),
  createdAt: new Date(row.created_at).getTime() === 0 ? null : new Date(row.created_at).toISOString(),
  note: row.note,
});
const publicRow = row => ({ ...publicItem(row), qr: row.qr });

export function createCollections({ pool, ...options }) {
  if (!pool?.query) throw new TypeError('Missing collection ports or expiration');
  const store = {
    async findId(merchantId, id) {
      return (await pool.query('/* journal:id */ SELECT * FROM rencash.collection_attempts WHERE merchant_id = $1 AND id = $2', [merchantId, id])).rows[0];
    },
    async findRequest(merchant, request) {
      return (await pool.query('/* journal:request */ SELECT * FROM rencash.collection_attempts WHERE merchant_id = $1 AND request_id = $2', [merchant, request])).rows[0];
    },
    async findReference(merchantId, referenceCode) {
      return (await pool.query('SELECT id, merchant_id, reference_code, amount FROM rencash.collection_attempts WHERE merchant_id = $1 AND reference_code = $2', [merchantId, referenceCode])).rows[0];
    },
    async insert({ merchant, request, id, canonical, referenceCode, secretRef, note }) {
      return (await pool.query(`/* journal:insert */ INSERT INTO rencash.collection_attempts (merchant_id, request_id, id, amount, reference_code, secret_ref, note) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (merchant_id, request_id) DO NOTHING RETURNING *`, [merchant, request, id, canonical, referenceCode, secretRef, note])).rows[0];
    },
    async update(row, result) {
      return (await pool.query(`/* journal:update */ UPDATE rencash.collection_attempts SET status = $3, qr = $4, expires_at = rencash.parse_collection_expiry($5) WHERE merchant_id = $1 AND id = $2 AND status <> 'paid' RETURNING *`, [row.merchant_id, row.id, result.status, result.qr ?? null, result.qr_expires_at ?? null])).rows[0];
    },
    async history({ merchant, createdAt, id, status, query, limit, days }) {
      const args = [merchant, createdAt, id, status ?? null, query, limit];
      if (days != null) args.push(days);
      const { rows } = await pool.query(`/* journal:history */
        SELECT id, amount, status, expires_at, note,
          to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
        FROM (
          SELECT id, amount, expires_at, created_at, note,
            ${collectionStatus} AS status
          FROM rencash.collection_attempts
          WHERE merchant_id = $1
            AND ($2::timestamptz IS NULL OR (created_at, id) < ($2::timestamptz, $3::uuid))
            AND ($5::text IS NULL OR strpos(lower(note COLLATE pg_catalog.pg_c_utf8), lower($5 COLLATE pg_catalog.pg_c_utf8)) > 0
              OR strpos(reference_code::text, lower($5)) > 0 OR strpos(id::text, lower($5)) > 0)
            ${days != null ? `AND ${bogotaPeriodFilter('$7')}` : ''}
        ) history
        WHERE $4::text IS NULL OR status = $4
        ORDER BY history.created_at DESC, id DESC
        LIMIT $6`, args);
      return rows;
    },
    async summarize(merchant, days) {
      const { rows: [summary] } = await pool.query(`/* journal:summary */
        WITH attempts AS (
          SELECT (created_at AT TIME ZONE 'America/Bogota')::date AS day, amount::numeric AS amount,
            ${collectionStatus} AS status
          FROM rencash.collection_attempts
          WHERE merchant_id = $1 AND ${bogotaPeriodFilter('$2')}
        ), daily AS (
          SELECT day,
            sum(amount) FILTER (WHERE status = 'paid') AS paid_amount,
            count(*) FILTER (WHERE status = 'paid') AS paid_count,
            sum(amount) FILTER (WHERE status = 'ready') AS open_amount,
            count(*) FILTER (WHERE status = 'ready') AS open_count,
            count(*) FILTER (WHERE status = 'pending_verification') AS pending_count,
            count(*) FILTER (WHERE status = 'expired') AS expired_count
          FROM attempts
          GROUP BY day
        ), calendar AS (
          SELECT ${bogotaToday} - day_offset AS day
          FROM generate_series(0, $2::int - 1) AS offsets(day_offset)
        )
        SELECT coalesce(sum(daily.paid_amount), 0.00)::text AS paid_amount,
          coalesce(sum(daily.paid_count), 0) AS paid_count,
          coalesce(sum(daily.open_amount), 0.00)::text AS open_amount,
          coalesce(sum(daily.open_count), 0) AS open_count,
          coalesce(sum(daily.pending_count), 0) AS pending_count,
          coalesce(sum(daily.expired_count), 0) AS expired_count,
          json_agg(json_build_object('date', to_char(calendar.day, 'YYYY-MM-DD'),
            'amount', coalesce(daily.paid_amount, 0.00)::text, 'count', coalesce(daily.paid_count, 0))
            ORDER BY calendar.day) AS days
        FROM calendar LEFT JOIN daily USING (day)`, [merchant, days]);
      return summary;
    },
  };
  return createCollectionJournal({ ...options, store });
}

export function createCollectionJournal({ store, gateway, vault, settings, expiration, minimumAmount = 1000 }) {
  if (!store || !gateway?.authenticate || !gateway?.createCollection || !gateway?.getCollection || !vault?.get || !settings?.read || !Number.isInteger(expiration) || expiration < 1 || expiration > 525600) throw new TypeError('Missing collection ports or expiration');
  if (!Number.isInteger(minimumAmount) || minimumAmount < 1000 || minimumAmount > 12100000) throw new TypeError('Invalid minimum amount');

  const { findId, findRequest } = store;
  async function provider(row, create) {
    async function currentRow() {
      const current = await findId(row.merchant_id, row.id);
      if (!current) throw error('unavailable');
      return current;
    }
    let result, valid = false;
    try {
      const credentials = await vault.get(row.merchant_id, row.secret_ref);
      const token = await gateway.authenticate(credentials);
      const params = { token, referenceCode: row.reference_code };
      result = create ? await gateway.createCollection({ ...params, amount: row.amount, expiration }) : await gateway.getCollection(params);
      valid = !!result && result.reference_code === row.reference_code && amount(result.amount, true) === row.amount && ['ready', 'paid'].includes(result.status) && (result.status !== 'ready' || (typeof result.qr === 'string' && !!result.qr)) && (result.qr == null || typeof result.qr === 'string') && (result.qr_expires_at == null || typeof result.qr_expires_at === 'string');
    } catch { /* Re-read durable state after an ambiguous provider failure. */ }
    if (!valid) return { record: await currentRow(), evidence: null };
    const updated = await store.update(row, result);
    return { record: updated || await currentRow(), evidence: result };
  }
  return {
    async createCollection(merchantId, input) {
      const merchant = uuid(merchantId), request = uuid(input?.requestId), canonical = amount(input?.amount);
      const note = optionalText(input?.note);
      let row = await findRequest(merchant, request);
      if (row) {
        if (row.amount !== canonical || row.note !== note) throw error('conflict');
        return { created: false, collection: publicRow((await provider(row, false)).record) };
      }
      if (Number(canonical) < minimumAmount) throw error('invalid_input');
      const config = await settings.read(merchant);
      if (!config?.secretRef) throw error('unavailable');
      const secretRef = uuid(config.secretRef);
      row = await store.insert({ merchant, request, id: randomUUID(), canonical, referenceCode: randomUUID(), secretRef, note });
      if (row) return { created: true, collection: publicRow((await provider(row, true)).record) };
      row = await findRequest(merchant, request);
      if (!row) throw error('unavailable');
      if (row.amount !== canonical || row.note !== note) throw error('conflict');
      return { created: false, collection: publicRow((await provider(row, false)).record) };
    },
    async listCollections(merchantId, { cursor, status, q, period } = {}) {
      const merchant = uuid(merchantId);
      const [createdAt, id] = decodeCursor(cursor);
      if (status != null && !historyStatuses.includes(status)) throw error('invalid_input');
      const query = optionalText(q);
      const rows = await store.history({ merchant, createdAt, id, status, query, limit: pageSize + 1,
        days: period == null ? null : daysForPeriod(period) });
      const page = rows.slice(0, pageSize);
      const last = page.at(-1);
      return {
        items: page.map(publicItem),
        nextCursor: rows.length > pageSize ? Buffer.from(JSON.stringify([last.created_at, last.id])).toString('base64url') : null,
      };
    },
    async summarizeCollections(merchantId, period) {
      const merchant = uuid(merchantId);
      const days = daysForPeriod(period);
      const summary = await store.summarize(merchant, days);
      return {
        period,
        paidAmount: summary.paid_amount,
        paidCount: Number(summary.paid_count),
        openAmount: summary.open_amount,
        openCount: Number(summary.open_count),
        pendingCount: Number(summary.pending_count),
        expiredCount: Number(summary.expired_count),
        days: summary.days,
      };
    },
    async getCollection(merchantId, id) {
      const row = await findId(uuid(merchantId), uuid(id));
      return row ? publicRow((await provider(row, false)).record) : null;
    },
    async find({ merchantId, referenceCode }) {
      if (!uuidPattern.test(referenceCode)) return null;
      const row = await store.findReference(uuid(merchantId), referenceCode);
      return row ? { id: row.id, merchantId: row.merchant_id, referenceCode: row.reference_code, amount: row.amount } : null;
    },
    async reconcile({ merchantId, id }) {
      const row = await findId(uuid(merchantId), uuid(id));
      if (!row) return null;
      const { evidence } = await provider(row, false);
      return evidence ? { status: evidence.status, referenceCode: evidence.reference_code, amount: evidence.amount } : null;
    }
  };
}
