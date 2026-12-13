import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';

const emailPattern = /^(?:[a-z0-9_'+-]+\.)*[a-z0-9_'+-]*[a-z0-9_+-]@(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const fail = (code) => {
  throw Object.assign(new Error(code), { code });
};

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
    'CREATE TABLE IF NOT EXISTS merchants (id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, salt TEXT NOT NULL, password_hash TEXT NOT NULL)',
  );
  sql.exec(
    'CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES merchants(user_id), expires INTEGER NOT NULL)',
  );
  sql.exec('CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires)');
  const rows = (query, ...values) => sql.exec(query, ...values).toArray();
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
    async register({ email, password, merchantName }) {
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
