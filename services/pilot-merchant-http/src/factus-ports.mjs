import { canAccess } from '../../../server/merchant-access.ts';
import { createFactusSettingsService } from '../../../server/factus-settings.ts';

const reject = code => { throw Object.assign(new Error(code), { code }); };
const validId = value => typeof value === 'string' && value.length <= 255 && !!value.trim();

// This adapter must only receive userId from a verified server session.
export function createFactusPorts({ pool, loadAccess, repository, vault, provider, webhookStatus } = {}) {
  const service = createFactusSettingsService({ access: canAccess, repository, vault, provider });
  async function principal(userId) {
    if (!validId(userId)) reject('unavailable');
    let access;
    try {
      if (loadAccess) access = await loadAccess(userId);
      else {
        const result = await pool.query('SELECT rencash.load_access($1) AS access', [userId]);
        if (!Array.isArray(result?.rows) || result.rows.length !== 1 || !Object.hasOwn(result.rows[0] ?? {}, 'access')) reject('unavailable');
        access = result.rows[0].access;
      }
    } catch { reject('unavailable'); }
    if (access === null) reject('forbidden');
    if (!access || typeof access !== 'object' || Array.isArray(access) || !Array.isArray(access.memberships) ||
        !access.memberships.every(m => m && validId(m.merchantId) && ['seller', 'admin'].includes(m.role) && typeof m.active === 'boolean')) reject('unavailable');
    return { userId, memberships: access.memberships.map(({ merchantId, role, active }) => ({ merchantId, role, active })) };
  }
  async function run(userId, merchantId, operation, input) {
    if (!validId(merchantId)) reject('unavailable');
    const current = await principal(userId);
    if (operation === 'replaceCredentials' && (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 2 || typeof input.email !== 'string' || input.email.length > 254 || typeof input.password !== 'string' || input.password.length > 4096)) reject('invalid_input');
    let result;
    try { result = await service[operation](current, merchantId, input); }
    catch (error) {
      if (error?.message === 'Forbidden') reject('forbidden');
      if (error?.message === 'Invalid credentials') reject('invalid_input');
      reject('unavailable');
    }
    let webhook = 'unknown';
    if (webhookStatus !== undefined) {
      try { webhook = await webhookStatus(merchantId); } catch { reject('unavailable'); }
      if (!['unknown', 'verified'].includes(webhook)) reject('unavailable');
    }
    return { configured: result.configured, connection: result.connection, webhook };
  }
  return {
    factusStatus: (merchantId, userId) => run(userId, merchantId, 'status'),
    saveCredentials: (merchantId, input, userId) => run(userId, merchantId, 'replaceCredentials', input),
    checkFactus: (merchantId, userId) => run(userId, merchantId, 'checkConnection'),
  };
}
