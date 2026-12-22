import { DurableObject } from 'cloudflare:workers';
import { createDailyReportService } from '../../daily-report/src/service.mjs';
import { createSqliteReportStore } from '../../daily-report/src/stores.mjs';
import { downloadAndroid } from './android.mjs';
import { createFetchHandler } from './fetch.mjs';
import { createSqliteAuth } from './sqlite-auth.mjs';
import { createSqliteCollections } from './sqlite-collections.mjs';
import { createSqliteFactus } from './sqlite-factus.mjs';
import { createMerchantHttp } from '../../pilot-merchant-http/src/http.mjs';
import { createFactusPorts } from '../../pilot-merchant-http/src/factus-ports.mjs';
import { createFactusAuthenticator, createFactusSandboxGateway } from '../../factus-sandbox/src/gateway.mjs';
import { createFactusWebhook, createReceiptProcessor } from '../../factus-webhook/src/webhook.mjs';
import { PILOT_MINIMUM_AMOUNT_COP } from '../../../shared/factus-sandbox.ts';

const shell = /^\/(?:(?:ingresar|settings|historial|conectar|cobrar|cobro\/[a-f0-9-]+)\/?)?$/i;
const api = /^\/(?:v1|integrations)(?:\/|$)/;
const fail = (status, code) =>
  Response.json({ error: { code } }, { status, headers: { 'cache-control': 'no-store' } });

export class RencashStore extends DurableObject {
  constructor(ctx, env, registerEmail, { authorizeRegistration, templatesApproved, protectAuth } = {}) {
    super(ctx, env);
    const origin = env.RENCASH_ORIGIN;
    if (!/^[a-f0-9]{64}$/i.test(env.VAULT_KEY_HEX || '')) throw Error('Vault key missing');
    const sql = ctx.storage.sql;
    const localAuth = createSqliteAuth(sql);
    const auth = protectAuth ? protectAuth(localAuth, sql) : localAuth;
    const { repository, vault, store } = createSqliteFactus({
      sql,
      encryptionKey: Buffer.from(env.VAULT_KEY_HEX, 'hex'),
    });
    const gateway = createFactusSandboxGateway();
    const collections = createSqliteCollections({
      sql,
      gateway,
      vault,
      settings: repository,
      expiration: 1200,
      minimumAmount: PILOT_MINIMUM_AMOUNT_COP,
    });
    this.processor = createReceiptProcessor({ store, journal: collections });
    const settings = createFactusPorts({
      repository,
      vault,
      loadAccess: auth.loadAccess,
      webhookStatus: this.processor.webhookStatus,
      provider: createFactusAuthenticator(gateway),
    });
    const webhook = createFactusWebhook({ origin, store });
    this.reports = createDailyReportService({ store: createSqliteReportStore(sql), env, templatesApproved });
    const merchant = createMerchantHttp({
      origin,
      registerEmail,
      authorizeRegistration,
      ports: { ...auth, ...settings, ...collections, ...this.reports, issueWebhook: webhook.issueWebhook },
    });
    this.dispatch = createFetchHandler({
      origin,
      merchant,
      factus: async (request) => {
        const response = await webhook.handle(request);
        if (response.ok) {
          // Schedule only after a durable receipt. No idle polling between payments.
          await ctx.storage.put('retry', 0);
          await ctx.storage.setAlarm(Date.now() + 1000);
        }
        return response;
      },
    });
  }
  async sendReports() {
    return this.reports.sendDue();
  }
  async alarm() {
    const result = await this.processor.processPendingReceipts(5);
    if (result.attempted === 0) return;
    const retries = result.verified ? 0 : ((await this.ctx.storage.get('retry')) || 0) + 1;
    if (retries <= 8) {
      await this.ctx.storage.put('retry', retries);
      await this.ctx.storage.setAlarm(Date.now() + Math.min(300000, 2000 * 2 ** retries));
    }
  }
  async fetch(request) {
    if (new URL(request.url).pathname === '/healthz') {
      return Response.json({ status: 'ok' }, { headers: { 'cache-control': 'no-store' } });
    }
    return this.dispatch(request);
  }
}

export default {
  async scheduled(_event, env) {
    if (env.KAPSO_API_KEY) await env.STORE.getByName('rencash-v1').sendReports();
  },
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (
        url.origin !== env.RENCASH_ORIGIN ||
        url.username ||
        url.password ||
        /%(?:2f|5c|2e|00)/i.test(url.pathname)
      )
        return fail(400, 'invalid_input');
      if (url.pathname === '/healthz' || api.test(url.pathname)) {
        if (request.method === 'POST' && /^\/v1\/merchant\/(session|register)$/.test(url.pathname)) {
          const key = request.headers.get('CF-Connecting-IP') || 'local';
          const { success } = await env.AUTH_LIMITER.limit({ key });
          if (!success) return fail(429, 'rate_limited');
        }
        return await env.STORE.getByName('rencash-v1').fetch(request);
      }
      if (!['GET', 'HEAD'].includes(request.method)) return fail(405, 'invalid_input');
      if (decodeURIComponent(url.pathname).startsWith('/_android/')) return fail(404, 'not_found');
      const android = /^\/android\/([0-9a-f]{64})\/Rencash\.apk$/.exec(url.pathname);
      if (android) return await downloadAndroid(request, env.ASSETS, android[1]);
      if (shell.test(url.pathname)) url.pathname = '/';
      url.search = '';
      return await env.ASSETS.fetch(new Request(url, { method: request.method }));
    } catch {
      return fail(503, 'unavailable');
    }
  },
};
