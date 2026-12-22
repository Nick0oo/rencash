const PHONE = /^\+573\d{9}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const BOGOTA_OFFSET = '-05:00';
const SENTINEL_UTC = '1970-01-01T00:00:00Z';
const SENTINEL_UTC_US = '1970-01-01T00:00:00.000000Z';

const fail = (code) => {
  throw Object.assign(new Error(code), { code });
};

const isNonEmptyString = (value) => typeof value === 'string' && value.length > 0;
const isNonNegSafeInt = (value) => Number.isSafeInteger(value) && value >= 0;

function requireMerchantId(merchantId) {
  if (!isNonEmptyString(merchantId)) fail('invalid_input');
  return merchantId;
}

function requirePhone(phone) {
  if (typeof phone !== 'string' || !PHONE.test(phone)) fail('invalid_input');
  return phone;
}

function requireDay(day) {
  if (typeof day !== 'string' || !DAY.test(day)) fail('invalid_input');
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== day) fail('invalid_input');
  return day;
}

function requireLimit(limit) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) fail('invalid_input');
  return limit;
}

function requireStatus(status) {
  if (status !== 'sent' && status !== 'review') fail('invalid_input');
  return status;
}

function requireNowMs(nowMs) {
  if (!isNonNegSafeInt(nowMs)) fail('invalid_input');
  return nowMs;
}

function requireWriteArgs(merchantId, expectedVersion, nextState) {
  requireMerchantId(merchantId);
  if (!isNonNegSafeInt(expectedVersion)) fail('invalid_input');
  if (!nextState || typeof nextState !== 'object' || Array.isArray(nextState)) fail('invalid_input');
  const { ownerPhone, dailyReport, verified, codeHash, codeExpires, attempts, sentAt } = nextState;
  if (!(ownerPhone === null || (typeof ownerPhone === 'string' && PHONE.test(ownerPhone)))) fail('invalid_input');
  if (typeof dailyReport !== 'boolean' || typeof verified !== 'boolean') fail('invalid_input');
  if ((dailyReport || verified) && ownerPhone === null) fail('invalid_input');
  if (!(codeHash === null || isNonEmptyString(codeHash))) fail('invalid_input');
  if (!isNonNegSafeInt(codeExpires) || !isNonNegSafeInt(attempts) || !isNonNegSafeInt(sentAt)) fail('invalid_input');
  return { ownerPhone, dailyReport, verified, codeHash, codeExpires, attempts, sentAt };
}

function defaultState() {
  return {
    ownerPhone: null,
    dailyReport: false,
    verified: false,
    version: 0,
    codeHash: null,
    codeExpires: 0,
    attempts: 0,
    sentAt: 0,
  };
}

function normalizeState(row) {
  if (!row) return defaultState();
  return {
    ownerPhone: row.owner_phone ?? null,
    dailyReport: Boolean(row.daily_report),
    verified: Boolean(row.verified),
    version: Number(row.version),
    codeHash: row.code_hash ?? null,
    codeExpires: Number(row.code_expires),
    attempts: Number(row.attempts),
    sentAt: Number(row.sent_at),
  };
}

const timestampUs = (ms) => new Date(ms).toISOString().replace('Z', '000Z');
const formatMoney = (cents) => {
  const value = typeof cents === 'bigint' ? cents : BigInt(cents ?? 0);
  const whole = value / 100n;
  const fraction = value % 100n;
  return `${whole}.${String(fraction).padStart(2, '0')}`;
};

function bogotaDayBoundsUs(day) {
  const startMs = Date.parse(`${day}T00:00:00${BOGOTA_OFFSET}`);
  return [timestampUs(startMs), timestampUs(startMs + DAY_MS)];
}

export function createSqliteReportStore(sql) {
  if (typeof sql?.exec !== 'function') throw new TypeError('Missing SQLite storage');

  sql.exec(`CREATE TABLE IF NOT EXISTS daily_report_settings (
    merchant_id TEXT PRIMARY KEY NOT NULL,
    owner_phone TEXT CHECK (owner_phone IS NULL OR (length(owner_phone) = 13 AND owner_phone GLOB '+573[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]')),
    daily_report INTEGER NOT NULL DEFAULT 0 CHECK (daily_report IN (0, 1)),
    verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    code_hash TEXT,
    code_expires INTEGER NOT NULL DEFAULT 0 CHECK (code_expires >= 0),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    sent_at INTEGER NOT NULL DEFAULT 0 CHECK (sent_at >= 0),
    CHECK (daily_report = 0 OR owner_phone IS NOT NULL),
    CHECK (verified = 0 OR owner_phone IS NOT NULL)
  )`);
  sql.exec(`CREATE INDEX IF NOT EXISTS daily_report_settings_active_idx
    ON daily_report_settings (merchant_id)
    WHERE daily_report = 1 AND verified = 1 AND owner_phone IS NOT NULL`);
  sql.exec(`CREATE TABLE IF NOT EXISTS daily_report_rate_limits (
    phone TEXT NOT NULL CHECK (length(phone) = 13 AND phone GLOB '+573[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'),
    slot INTEGER NOT NULL CHECK (slot IN (1, 2, 3)),
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (phone, slot)
  )`);
  sql.exec(`CREATE INDEX IF NOT EXISTS daily_report_rate_limits_sent_at_idx
    ON daily_report_rate_limits (sent_at)`);
  sql.exec(`CREATE TABLE IF NOT EXISTS daily_report_deliveries (
    merchant_id TEXT NOT NULL,
    day TEXT NOT NULL CHECK (length(day) = 10 AND day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    owner_phone TEXT NOT NULL CHECK (length(owner_phone) = 13 AND owner_phone GLOB '+573[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'),
    status TEXT NOT NULL DEFAULT 'claimed' CHECK (status IN ('claimed', 'sent', 'review')),
    claimed_at INTEGER NOT NULL,
    finished_at INTEGER,
    PRIMARY KEY (merchant_id, day),
    CHECK ((status = 'claimed') = (finished_at IS NULL))
  )`);
  sql.exec(`CREATE INDEX IF NOT EXISTS daily_report_deliveries_day_status_idx
    ON daily_report_deliveries (day, status)`);

  const rows = (query, ...params) => sql.exec(query, ...params).toArray();

  return {
    async read(merchantId) {
      requireMerchantId(merchantId);
      const [row] = rows(
        `SELECT owner_phone, daily_report, verified, version, code_hash, code_expires, attempts, sent_at
         FROM daily_report_settings WHERE merchant_id = ?`,
        merchantId,
      );
      return normalizeState(row);
    },

    async write(merchantId, expectedVersion, nextState) {
      const state = requireWriteArgs(merchantId, expectedVersion, nextState);
      const dailyReport = state.dailyReport ? 1 : 0;
      const verified = state.verified ? 1 : 0;
      if (expectedVersion === 0) {
        return rows(
          `INSERT INTO daily_report_settings
             (merchant_id, owner_phone, daily_report, verified, version, code_hash, code_expires, attempts, sent_at)
           VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)
           ON CONFLICT (merchant_id) DO NOTHING
           RETURNING merchant_id`,
          merchantId,
          state.ownerPhone,
          dailyReport,
          verified,
          state.codeHash,
          state.codeExpires,
          state.attempts,
          state.sentAt,
        ).length === 1;
      }
      return rows(
        `UPDATE daily_report_settings
         SET owner_phone = ?, daily_report = ?, verified = ?, version = version + 1,
             code_hash = ?, code_expires = ?, attempts = ?, sent_at = ?
         WHERE merchant_id = ? AND version = ?
         RETURNING merchant_id`,
        state.ownerPhone,
        dailyReport,
        verified,
        state.codeHash,
        state.codeExpires,
        state.attempts,
        state.sentAt,
        merchantId,
        expectedVersion,
      ).length === 1;
    },

    async limit(phone, nowMs) {
      requirePhone(phone);
      requireNowMs(nowMs);
      const cutoff = nowMs - HOUR_MS;
      return rows(
        `INSERT INTO daily_report_rate_limits (phone, slot, sent_at)
         SELECT ?, slots.slot, ?
         FROM (SELECT 1 AS slot UNION ALL SELECT 2 UNION ALL SELECT 3) AS slots
         WHERE NOT EXISTS (
           SELECT 1 FROM daily_report_rate_limits r
           WHERE r.phone = ? AND r.slot = slots.slot AND r.sent_at > ?
         )
         ORDER BY slots.slot
         LIMIT 1
         ON CONFLICT (phone, slot) DO UPDATE
           SET sent_at = excluded.sent_at
           WHERE daily_report_rate_limits.sent_at <= ?
         RETURNING slot`,
        phone,
        nowMs,
        phone,
        cutoff,
        cutoff,
      ).length === 1;
    },

    async due(day, limit) {
      requireDay(day);
      requireLimit(limit);
      const [start, end] = bogotaDayBoundsUs(day);
      const result = rows(
        `SELECT s.merchant_id AS merchantId,
                s.owner_phone AS ownerPhone,
                count(a.id) AS count,
                coalesce(sum(CAST(replace(a.amount, '.', '') AS INTEGER)), 0) AS cents
         FROM daily_report_settings s
         LEFT JOIN collection_attempts a
           ON a.merchant_id = s.merchant_id
           AND a.status = 'paid'
           AND a.created_at >= ?
           AND a.created_at < ?
           AND a.created_at <> ?
           AND a.created_at <> ?
         WHERE s.daily_report = 1
           AND s.verified = 1
           AND s.owner_phone IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM daily_report_deliveries d
             WHERE d.merchant_id = s.merchant_id AND d.day = ?
           )
         GROUP BY s.merchant_id, s.owner_phone
         ORDER BY s.merchant_id ASC
         LIMIT ?`,
        start,
        end,
        SENTINEL_UTC,
        SENTINEL_UTC_US,
        day,
        limit,
      );
      return result.map((row) => ({
        merchantId: row.merchantId,
        ownerPhone: row.ownerPhone,
        count: Number(row.count),
        amount: formatMoney(row.cents),
      }));
    },

    async claim(merchantId, day, ownerPhone) {
      requireMerchantId(merchantId);
      requireDay(day);
      requirePhone(ownerPhone);
      return rows(
        `INSERT INTO daily_report_deliveries (merchant_id, day, owner_phone, status, claimed_at)
         SELECT merchant_id, ?, owner_phone, 'claimed', ?
         FROM daily_report_settings
         WHERE merchant_id = ?
           AND owner_phone = ?
           AND daily_report = 1
           AND verified = 1
         ON CONFLICT (merchant_id, day) DO NOTHING
         RETURNING merchant_id`,
        day,
        Date.now(),
        merchantId,
        ownerPhone,
      ).length === 1;
    },

    async finish(merchantId, day, status) {
      requireMerchantId(merchantId);
      requireDay(day);
      requireStatus(status);
      rows(
        `UPDATE daily_report_deliveries
         SET status = ?, finished_at = ?
         WHERE merchant_id = ? AND day = ? AND status = 'claimed'`,
        status,
        Date.now(),
        merchantId,
        day,
      );
    },
  };
}

export function createPostgresReportStore(pool) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('Missing PostgreSQL pool');
  }

  return {
    async read(merchantId) {
      requireMerchantId(merchantId);
      const { rows } = await pool.query(
        `SELECT owner_phone, daily_report, verified, version, code_hash, code_expires, attempts, sent_at
         FROM rencash.daily_report_settings WHERE merchant_id = $1`,
        [merchantId],
      );
      return normalizeState(rows[0]);
    },

    async write(merchantId, expectedVersion, nextState) {
      const state = requireWriteArgs(merchantId, expectedVersion, nextState);
      if (expectedVersion === 0) {
        const result = await pool.query(
          `INSERT INTO rencash.daily_report_settings
             (merchant_id, owner_phone, daily_report, verified, version, code_hash, code_expires, attempts, sent_at)
           VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $8)
           ON CONFLICT (merchant_id) DO NOTHING
           RETURNING merchant_id`,
          [
            merchantId,
            state.ownerPhone,
            state.dailyReport,
            state.verified,
            state.codeHash,
            state.codeExpires,
            state.attempts,
            state.sentAt,
          ],
        );
        return result.rowCount === 1;
      }
      const result = await pool.query(
        `UPDATE rencash.daily_report_settings
         SET owner_phone = $2, daily_report = $3, verified = $4, version = version + 1,
             code_hash = $5, code_expires = $6, attempts = $7, sent_at = $8
         WHERE merchant_id = $1 AND version = $9
         RETURNING merchant_id`,
        [
          merchantId,
          state.ownerPhone,
          state.dailyReport,
          state.verified,
          state.codeHash,
          state.codeExpires,
          state.attempts,
          state.sentAt,
          expectedVersion,
        ],
      );
      return result.rowCount === 1;
    },

    async limit(phone, nowMs) {
      requirePhone(phone);
      requireNowMs(nowMs);
      const cutoff = nowMs - HOUR_MS;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended('daily_report_limit:' || $1, 0))",
          [phone],
        );
        const result = await client.query(
          `INSERT INTO rencash.daily_report_rate_limits (phone, slot, sent_at)
           SELECT $1, slots.slot, $2
           FROM (VALUES (1::smallint), (2::smallint), (3::smallint)) AS slots(slot)
           WHERE NOT EXISTS (
             SELECT 1 FROM rencash.daily_report_rate_limits r
             WHERE r.phone = $1 AND r.slot = slots.slot AND r.sent_at > $3
           )
           ORDER BY slots.slot
           LIMIT 1
           ON CONFLICT (phone, slot) DO UPDATE
             SET sent_at = EXCLUDED.sent_at
             WHERE rencash.daily_report_rate_limits.sent_at <= $3
           RETURNING slot`,
          [phone, nowMs, cutoff],
        );
        await client.query('COMMIT');
        return result.rowCount === 1;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          /* preserve original error */
        }
        throw error;
      } finally {
        client.release();
      }
    },

    async due(day, limit) {
      requireDay(day);
      requireLimit(limit);
      const { rows } = await pool.query(
        `SELECT s.merchant_id AS "merchantId",
                s.owner_phone AS "ownerPhone",
                count(a.id)::bigint AS count,
                coalesce(sum(a.amount::numeric), 0.00)::text AS amount
         FROM rencash.daily_report_settings s
         JOIN rencash.merchants m ON m.id = s.merchant_id AND m.active = true
         LEFT JOIN rencash.collection_attempts a
           ON a.merchant_id = s.merchant_id
           AND a.status = 'paid'
           AND a.created_at >= ($1::date::timestamp AT TIME ZONE 'America/Bogota')
           AND a.created_at < (($1::date + 1)::timestamp AT TIME ZONE 'America/Bogota')
           AND a.created_at <> $3::timestamptz
         WHERE s.daily_report = true
           AND s.verified = true
           AND s.owner_phone IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM rencash.daily_report_deliveries d
             WHERE d.merchant_id = s.merchant_id AND d.day = $1::date
           )
         GROUP BY s.merchant_id, s.owner_phone
         ORDER BY s.merchant_id ASC
         LIMIT $2`,
        [day, limit, SENTINEL_UTC],
      );
      return rows.map((row) => ({
        merchantId: row.merchantId,
        ownerPhone: row.ownerPhone,
        count: Number(row.count),
        amount: row.amount,
      }));
    },

    async claim(merchantId, day, ownerPhone) {
      requireMerchantId(merchantId);
      requireDay(day);
      requirePhone(ownerPhone);
      const result = await pool.query(
        `INSERT INTO rencash.daily_report_deliveries (merchant_id, day, owner_phone, status, claimed_at)
         SELECT s.merchant_id, $2::date, s.owner_phone, 'claimed', $4
         FROM rencash.daily_report_settings s
         JOIN rencash.merchants m ON m.id = s.merchant_id AND m.active = true
         WHERE s.merchant_id = $1
           AND s.owner_phone = $3
           AND s.daily_report = true
           AND s.verified = true
         FOR SHARE OF s
         ON CONFLICT (merchant_id, day) DO NOTHING
         RETURNING merchant_id`,
        [merchantId, day, ownerPhone, Date.now()],
      );
      return result.rowCount === 1;
    },

    async finish(merchantId, day, status) {
      requireMerchantId(merchantId);
      requireDay(day);
      requireStatus(status);
      await pool.query(
        `UPDATE rencash.daily_report_deliveries
         SET status = $3, finished_at = $4
         WHERE merchant_id = $1 AND day = $2::date AND status = 'claimed'`,
        [merchantId, day, status, Date.now()],
      );
    },
  };
}
