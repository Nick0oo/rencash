import { openDatabaseSync } from 'expo-sqlite';
import * as secure from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';
import { fetch } from 'expo/fetch';
import type { createClient, Collection, Factus } from '../merchant-pilot/api';
import { amount, ensure, expiry, journal, note, summary, uuid, type Sale } from './journal';

type Local = Pick<
  ReturnType<typeof createClient>,
  | 'summary'
  | 'history'
  | 'status'
  | 'credentials'
  | 'check'
  | 'webhook'
  | 'createCollection'
  | 'collection'
> & { reconcile(keepGoing?: () => boolean): Promise<void> };
const stores = new Map<string, ReturnType<typeof journal>>();
export function sales(accountId: string) {
  ensure(/^[a-f0-9]{64}$/.test(accountId));
  if (!stores.has(accountId))
    stores.set(accountId, journal(openDatabaseSync('sales-' + accountId + '.db')));
  return stores.get(accountId)!;
}
function visible({ requestId, reference, ...value }: Sale): Collection {
  return value;
}
export function createLocalData(accountId: string): Local {
  const db = sales(accountId),
    key = 'local.factus.' + accountId;
  const token = () => secure.getItemAsync(key);
  const status = async (): Promise<Factus> => {
    const configured = !!(await token());
    return { configured, connection: configured ? 'connected' : 'not_checked', webhook: 'unknown' };
  };
  async function request(path: string, body?: object, bearer?: string) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch('https://pay-api-sandbox.factus.com.co' + path, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.redirected) throw Error();
      if (res.status === 401 && bearer && (await token()) === bearer)
        await secure.deleteItemAsync(key);
      if (res.status !== 200 && !(path === '/v1/collections' && res.status === 201)) throw Error();
      const raw = await res.text();
      ensure(raw.length <= 262144);
      return JSON.parse(raw);
    } catch {
      throw Error('No se pudo conectar con Factus. Revisa tu conexión y tus credenciales.');
    } finally {
      clearTimeout(timer);
    }
  }
  async function refresh(s: Sale, bearer: string, create = false) {
    const path = '/v1/collections';
    const result = await request(
      create ? path : path + '/' + s.reference,
      create ? { reference_code: s.reference, amount: s.amount, expiration: '1200' } : undefined,
      bearer,
    );
    const data = result?.data;
    ensure(
      result?.status === 'success' &&
        data?.reference_code === s.reference &&
        amount(data.amount) === s.amount,
    );
    ensure(data.status === 'paid' || data.status === 'ready');
    ensure(
      data.collected_at === null ||
        (typeof data.collected_at === 'string' &&
          data.collected_at.length > 0 &&
          data.collected_at.length <= 100),
    );
    db.update({
      ...s,
      status: data.status,
      qr: data.qr ?? null,
      expiresAt: expiry(data.qr_expires_at),
    });
  }
  async function read(id: string) {
    const sale = db.byId(uuid(id));
    ensure(sale);
    if (sale.status !== 'paid') {
      const bearer = await token();
      if (bearer) await refresh(sale, bearer);
    }
    const current = db.byId(id);
    ensure(current);
    return visible(current);
  }
  return {
    status,
    async credentials(_, email, password) {
      ensure(email.trim() && email.length <= 320 && password && password.length <= 1024);
      const result = await request('/auth', { email: email.trim(), password });
      ensure(typeof result?.token === 'string' && /^[!-~]{1,4096}$/.test(result.token));
      await secure.setItemAsync(key, result.token);
      return status();
    },
    async check() {
      const bearer = await token();
      const latest = db.items(Date.now())[0];
      if (bearer && latest) await refresh(db.byId(latest.id)!, bearer);
      return status();
    },
    async webhook() {
      throw Error('Los webhooks no están disponibles en Local.');
    },
    async createCollection(_, attempt) {
      const requestId = uuid(attempt.requestId),
        canonical = amount(attempt.amount),
        memo = note(attempt.note);
      const bearer = await token();
      const existing = db.byRequest(requestId);
      if (existing) {
        if (existing.amount !== canonical || existing.note !== memo)
          throw Error('El intento ya tiene otro monto o referencia.');
        return read(existing.id);
      }
      if (!bearer) throw Error('Conecta Factus antes de cobrar.');
      const sale: Sale = {
        requestId,
        amount: canonical,
        note: memo,
        id: randomUUID(),
        reference: randomUUID(),
        createdAt: new Date().toISOString(),
        status: 'pending_verification',
        expiresAt: null,
        qr: null,
      };
      db.insert(sale);
      try {
        await refresh(sale, bearer, true);
      } catch {
        /* An ambiguous POST must never be repeated. */
      }
      const current = db.byId(sale.id);
      ensure(current);
      return visible(current);
    },
    collection: (_, id) => read(id),
    async reconcile(keepGoing = () => true) {
      const bearer = await token();
      if (!bearer) return;
      const now = Date.now();
      for (const item of db.items(now)) {
        if (!keepGoing()) break;
        if (item.status === 'paid') continue;
        // Old expired charges remain available for manual lookup in History.
        if (item.status === 'expired' && item.expiresAt && Date.parse(item.expiresAt) < now - 86_400_000) continue;
        const sale = db.byId(item.id);
        if (!sale || (await token()) !== bearer) break;
        try {
          await refresh(sale, bearer);
        } catch {
          /* Keep the last confirmed state. */
        }
      }
    },
    async summary(_, period) {
      const now = Date.now();
      return summary(db.items(now, period), period, now);
    },
    async history(_, filters = {}) {
      const rows = db
        .items(Date.now(), filters.period, filters.q)
        .filter((s) => !filters.status || s.status === filters.status);
      const start = filters.cursor ? rows.findIndex((s) => s.id === filters.cursor) + 1 : 0;
      ensure(!filters.cursor || start > 0);
      return {
        items: rows.slice(start, start + 20),
        nextCursor: rows.length > start + 20 ? rows[start + 19].id : null,
      };
    },
  };
}
