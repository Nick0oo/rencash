import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';

const emailPattern = /^(?:[a-z0-9_'+-]+\.)*[a-z0-9_'+-]*[a-z0-9_+-]@(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/;
const phonePattern = /^\+573\d{9}$/;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const fail = (code) => {
  throw Object.assign(new Error(code), { code });
};

function validateIdentity({ email, password, merchantName }) {
  if (typeof email !== 'string' || typeof merchantName !== 'string' || typeof password !== 'string')
    fail('invalid_input');
  email = email.trim().toLowerCase();
  merchantName = merchantName.trim();
  if (
    email.length > 254 ||
    email.indexOf('@') > 64 ||
    !emailPattern.test(email) ||
    password.length < 8 ||
    password.length > 128 ||
    !password.trim() ||
    !merchantName ||
    [...merchantName].length > 160 ||
    /[\p{Cc}\p{Cs}]/u.test(merchantName)
  )
    fail('invalid_input');
  return { email, password, merchantName };
}

function validateDailyReport({ ownerPhone, dailyReport }) {
  if (
    !(ownerPhone === null || (typeof ownerPhone === 'string' && phonePattern.test(ownerPhone))) ||
    typeof dailyReport !== 'boolean' ||
    (dailyReport && ownerPhone === null)
  )
    fail('invalid_input');
  return { ownerPhone, dailyReport };
}

function derive(password, salt) {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, { N: 16384, r: 16, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

// Each self-service registration owns one isolated merchant. Sessions are opaque,
// revocable, and only their digests are persisted.
export function createSqliteAuth(sql) {
  sql.exec(
    'CREATE TABLE IF NOT EXISTS merchants (id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, salt TEXT NOT NULL, password_hash TEXT NOT NULL, owner_phone TEXT, daily_report INTEGER NOT NULL DEFAULT 0)',
  );
  const rows = (query, ...values) => sql.exec(query, ...values).toArray();
  const merchantColumns = new Set(rows('PRAGMA table_info(merchants)').map((row) => row.name));
  if (!merchantColumns.has('owner_phone')) {
    sql.exec('ALTER TABLE merchants ADD COLUMN owner_phone TEXT');
  }
  if (!merchantColumns.has('daily_report')) {
    sql.exec('ALTER TABLE merchants ADD COLUMN daily_report INTEGER NOT NULL DEFAULT 0');
  }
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
  // Keep merchant and initial daily-report preference creation atomic inside one SQLite statement
  // without issuing BEGIN/COMMIT (unsupported by Cloudflare Durable Object sql.exec).
  sql.exec(`CREATE TRIGGER IF NOT EXISTS merchants_daily_report_insert
    AFTER INSERT ON merchants
    WHEN NEW.owner_phone IS NOT NULL OR NEW.daily_report = 1
    BEGIN
      INSERT INTO daily_report_settings
        (merchant_id, owner_phone, daily_report, verified, version, code_hash, code_expires, attempts, sent_at)
      VALUES (NEW.id, NEW.owner_phone, NEW.daily_report, 0, 1, NULL, 0, 0, 0);
    END`);
  sql.exec(
    'CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES merchants(user_id), expires INTEGER NOT NULL)',
  );
  sql.exec('CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires)');
  let active = 0;
  async function hash(password, salt) {
    if (active >= 2) fail('rate_limited');
    active++;
    try {
      return await derive(password, salt);
    } finally {
      active--;
    }
  }
  function memberships(userId) {
    return rows("SELECT id, name, 'admin' AS role FROM merchants WHERE user_id = ?", userId);
  }
  return {
    memberships,
    loadAccess(userId) {
      return {
        memberships: memberships(userId).map(({ id, role }) => ({ merchantId: id, role, active: true })),
      };
    },
    async register(input) {
      const { email, password, merchantName } = validateIdentity(input ?? {});
      const merchantId = randomUUID();
      const salt = randomBytes(16).toString('hex');
      const key = await hash(password, salt);
      const saved = rows(
        'INSERT INTO merchants(id,user_id,email,name,salt,password_hash) VALUES(?,?,?,?,?,?) ON CONFLICT(email) DO NOTHING RETURNING id',
        merchantId,
        randomUUID(),
        email,
        merchantName,
        salt,
        key.toString('hex'),
      );
      if (!saved.length) fail('conflict');
      return { merchantId };
    },
    async registerWithDailyReport(input) {
      const { email, password, merchantName } = validateIdentity(input ?? {});
      const { ownerPhone, dailyReport } = validateDailyReport(input ?? {});
      const merchantId = randomUUID();
      const salt = randomBytes(16).toString('hex');
      const key = await hash(password, salt);
      const saved = rows(
        'INSERT INTO merchants(id,user_id,email,name,salt,password_hash,owner_phone,daily_report) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(email) DO NOTHING RETURNING id',
        merchantId,
        randomUUID(),
        email,
        merchantName,
        salt,
        key.toString('hex'),
        ownerPhone,
        dailyReport ? 1 : 0,
      );
      if (!saved.length) fail('conflict');
      return { merchantId };
    },
    async signIn({ email, password }) {
      if (
        typeof email !== 'string' ||
        typeof password !== 'string' ||
        password.length > 128 ||
        email.length > 254
      )
        return null;
      const account = rows(
        'SELECT user_id, salt, password_hash FROM merchants WHERE email=?',
        email.trim().toLowerCase(),
      )[0];
      const derived = await hash(password, account?.salt ?? '0'.repeat(32));
      if (!account || !timingSafeEqual(Buffer.from(account.password_hash, 'hex'), derived)) return null;
      const token = randomBytes(32).toString('base64url');
      sql.exec('DELETE FROM sessions WHERE expires <= ?', Date.now());
      sql.exec(
        'INSERT INTO sessions(digest,user_id,expires) VALUES(?,?,?)',
        digest(token),
        account.user_id,
        Date.now() + 8 * 3600000,
      );
      return { token, userId: account.user_id };
    },
    verifySession(token) {
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
      return (
        rows(
          'SELECT user_id AS userId FROM sessions WHERE digest=? AND expires>?',
          digest(token),
          Date.now(),
        )[0] ?? null
      );
    },
    revokeSession(token) {
      sql.exec('DELETE FROM sessions WHERE digest=?', digest(token));
    },
  };
}
