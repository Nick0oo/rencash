import { randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';

const EMAIL = /^(?:[a-z0-9_'+-]+\.)*[a-z0-9_'+-]*[a-z0-9_+-]@(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/;
const BURST = 8;
const REFILL_MS = 3000;
const MAX_CONCURRENT = 4;
let tokens = BURST;
let lastAttempt = performance.now();
let registrationsInProgress = 0;

function registrationError(code) {
  return Object.assign(new Error(code), { code });
}

function takeRegistrationSlot() {
  const now = performance.now();
  tokens = Math.min(BURST, tokens + (now - lastAttempt) / REFILL_MS);
  lastAttempt = now;
  if (tokens < 1 || registrationsInProgress >= MAX_CONCURRENT) throw registrationError('rate_limited');
  tokens -= 1;
  registrationsInProgress += 1;
}

// Keep the Better Auth credential, merchant, and initial membership in one statement.
// Only a newly inserted identity can feed the merchant and membership inserts.
const REGISTER_MERCHANT = `
  WITH new_user AS (
    INSERT INTO public."user" (id, email, name, "emailVerified", "createdAt", "updatedAt")
    SELECT $1, $2, $3, false, now(), now()
    WHERE NOT EXISTS (SELECT 1 FROM public."user" WHERE lower(email) = $2)
    ON CONFLICT (email) DO NOTHING
    RETURNING id
  ), new_account AS (
    INSERT INTO public.account (id, "userId", "accountId", "providerId", password, "createdAt", "updatedAt")
    SELECT $4, id, id, 'credential', $5, now(), now() FROM new_user
    RETURNING "userId"
  ), new_merchant AS (
    INSERT INTO rencash.merchants (id, name, active)
    SELECT $6, $3, true FROM new_account
    RETURNING id
  )
  INSERT INTO rencash.merchant_memberships (user_id, merchant_id, role, active)
  SELECT new_account."userId", new_merchant.id, 'admin', true FROM new_account CROSS JOIN new_merchant
  RETURNING merchant_id AS "merchantId"`;

export function createMerchantRegistration(pool) {
  return async function register({ email, password, merchantName }) {
    if (typeof email !== 'string' || typeof password !== 'string' || typeof merchantName !== 'string') throw registrationError('invalid_input');
    email = email.trim().toLowerCase();
    merchantName = merchantName.trim();
    if (email.length > 254 || email.indexOf('@') > 64 || !EMAIL.test(email) || password.length < 8 || password.length > 128 ||
        !password.trim() || !merchantName || [...merchantName].length > 160 || /[\p{Cc}\p{Cs}]/u.test(merchantName)) throw registrationError('invalid_input');

    takeRegistrationSlot();
    try {
      const hash = await hashPassword(password);
      const result = await pool.query(REGISTER_MERCHANT, [randomUUID(), email, merchantName, randomUUID(), hash, randomUUID()]);
      if (result.rowCount === 0) throw registrationError('conflict');
      return { merchantId: result.rows[0].merchantId };
    } catch (error) {
      if (error?.code === 'conflict') throw error;
      throw registrationError('unavailable');
    } finally {
      registrationsInProgress -= 1;
    }
  };
}
