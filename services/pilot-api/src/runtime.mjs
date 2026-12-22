import { betterAuth } from 'better-auth';
import { createMerchantRegistration, createMerchantRegistrationWithDailyReport } from './registration.mjs';

export function createPilotRuntime({ pool, secret, origin, allowLoopbackHttp = false }) {
  let url;
  try { url = new URL(origin); } catch { throw new TypeError('Invalid origin'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.origin !== origin || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback && allowLoopbackHttp))) {
    throw new TypeError('Invalid origin');
  }
  if (!pool || typeof pool.query !== 'function' || typeof secret !== 'string' || secret.length < 32) {
    throw new TypeError('Pool and secret are required');
  }
  // The audience is persisted in the Better Auth session token, not in client input.
  // Only this private instance can mint merchant sessions.
  const merchantAuth = betterAuth({
    database: pool, secret, baseURL: origin,
    emailAndPassword: { enabled: true, disableSignUp: true },
    session: { expiresIn: 8 * 60 * 60, cookieCache: { enabled: false }, disableSessionRefresh: true },
    databaseHooks: { session: { create: { before: async (session) => ({ data: { ...session, token: `merchant_${session.token}` } }) } } },
    logger: { disabled: true },
  });
  const merchantToken = (token) => typeof token === 'string' && /^merchant_[A-Za-z0-9]{32}$/.test(token);
  const unavailable = () => new Error('Identity service unavailable');

  async function memberships(userId) {
    try {
      const result = await pool.query('SELECT m.merchant_id AS id, m.role, s.name FROM rencash.merchant_memberships m JOIN rencash.merchants s ON s.id = m.merchant_id WHERE m.user_id = $1 AND m.active = true AND s.active = true ORDER BY m.merchant_id', [userId]);
      return result.rows.map(({ id, role, name }) => ({ id, role, name }));
    } catch { throw unavailable(); }
  }
  async function revokeSession(token) {
    if (!merchantToken(token)) return;
    try { await pool.query('DELETE FROM "session" WHERE token = $1', [token]); }
    catch { throw unavailable(); }
  }
  const merchant = {
    register: createMerchantRegistration(pool),
    registerWithDailyReport: createMerchantRegistrationWithDailyReport(pool),
    memberships,
    revokeSession,
    async verifySession(token) {
      if (!merchantToken(token)) return null;
      try {
        const result = await pool.query('SELECT "userId" FROM "session" WHERE token = $1 AND "expiresAt" > now()', [token]);
        return result.rows.length === 1 ? { userId: result.rows[0].userId } : null;
      } catch { throw unavailable(); }
    },
    async signIn({ email, password }) {
      let token;
      try {
        const response = await merchantAuth.api.signInEmail({ body: { email, password }, asResponse: true });
        if (!response.ok) {
          if (response.status === 400 || response.status === 401) return null;
          throw unavailable();
        }
        const result = await response.json();
        token = result.token;
        if (!merchantToken(token) || typeof result.user?.id !== 'string') throw unavailable();
        if ((await memberships(result.user.id)).length !== 1) {
          await revokeSession(token);
          return null;
        }
        return { token, userId: result.user.id };
      } catch {
        if (merchantToken(token)) { try { await revokeSession(token); } catch { /* bounded expiry */ } }
        throw unavailable();
      }
    },
  };
  return { merchant };
}
