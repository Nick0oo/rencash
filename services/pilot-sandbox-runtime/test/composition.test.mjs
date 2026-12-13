import test from 'node:test';
import assert from 'node:assert/strict';
import { createSandboxPilot } from '../src/compose.mjs';

function fixture() {
  const seen = {};
  const fn = () => {};
  const merchantHandler = () => {}, webhookHandler = () => {}, issueWebhook = () => {};
  const pool = { query: fn, connect: fn };
  const identity = { merchant: { register: fn, signIn: fn, verifySession: fn, revokeSession: fn, memberships: fn } };
  const repository = { read: fn, replace: fn }, vault = { get: fn, put: fn };
  const gateway = { authenticate: async c => { seen.credentials = c; return 'private-token'; }, createCollection: fn, getCollection: fn };
  const store = { rotate: fn, findEndpoint: fn, saveReceipt: fn };
  const factories = {
    createPilotRuntime: x => (seen.runtime = x, identity),
    createPostgresFactusAdapters: x => (seen.adapters = x, { repository, vault }),
    createFactusSandboxGateway: (...x) => (seen.gatewayArgs = x, gateway),
    createFactusPorts: x => (seen.settings = x, { factusStatus: fn, saveCredentials: fn, checkFactus: fn }),
    createCollections: x => (seen.collections = x, { createCollection: fn, getCollection: fn, listCollections: fn, summarizeCollections: fn }),
    createPostgresWebhookStore: x => (seen.store = x, store),
    createFactusWebhook: x => (seen.webhook = x, { handle: webhookHandler, issueWebhook }),
    createMerchantHttp: x => (seen.merchant = x, merchantHandler),
    createPilotHttpsServer: x => (seen.host = x, { close: fn }),
  };
  return { seen, identity, repository, vault, gateway, store, factories, merchantHandler, webhookHandler, issueWebhook, config: { pool, secret: 's'.repeat(32), encryptionKey: new Uint8Array(32), origin: 'https://pilot.example', tls: { secureContext: {} }, expiration: 30, factories } };
}

test('composes trusted ports, authorization, and distinct provider and webhook status', async () => {
  const f = fixture(); const hook = () => {}; const webhookStatus = () => 'verified';
  const result = createSandboxPilot({ ...f.config, webhookStatus, processReceipt: hook });
  assert.equal(result.processReceipt, hook);
  assert.deepEqual(f.seen.gatewayArgs, []);
  assert.equal(f.seen.runtime.origin, f.config.origin);
  assert.equal(f.seen.adapters.encryptionKey, f.config.encryptionKey);
  assert.equal(f.seen.settings.repository, f.repository);
  assert.equal(f.seen.settings.vault, f.vault);
  assert.equal(f.seen.settings.webhookStatus, webhookStatus);
  assert.equal(await f.seen.settings.provider.authenticate({ environment: 'sandbox', credentials: { email: 'a', password: 'b' } }), 'authenticated');
  assert.deepEqual(f.seen.credentials, { email: 'a', password: 'b' });
  await assert.rejects(f.seen.settings.provider.authenticate({ environment: 'production', credentials: {} }));
  assert.equal(f.seen.collections.gateway, f.gateway);
  assert.equal(f.seen.collections.settings, f.repository);
  assert.equal(f.seen.webhook.store, f.store);
  assert.equal(f.seen.host.tls, f.config.tls);
  assert.equal(f.seen.host.origin, f.config.origin);
  assert.equal(f.seen.host.merchant, f.merchantHandler);
  assert.equal(f.seen.host.factus, f.webhookHandler);
  assert.equal(f.seen.merchant.ports.issueWebhook, f.issueWebhook);
  assert.equal(f.seen.merchant.ports.register, f.identity.merchant.register);
  assert.equal(f.seen.merchant.ports.signIn, f.identity.merchant.signIn);
  assert.equal(f.seen.merchant.ports.verifySession, f.identity.merchant.verifySession);
  assert.equal(f.seen.merchant.ports.revokeSession, f.identity.merchant.revokeSession);
  assert.equal(f.seen.merchant.ports.memberships, f.identity.merchant.memberships);
});

test('provider failures never return tokens and optional hooks are absent', async () => {
  const f = fixture(); f.gateway.authenticate = async () => { throw new Error('private'); };
  const result = createSandboxPilot(f.config);
  assert.equal(result.processReceipt, undefined);
  assert.equal(f.seen.settings.webhookStatus, undefined);
  await assert.rejects(f.seen.settings.provider.authenticate({ environment: 'sandbox', credentials: {} }));
});

test('rejects unsafe or incomplete configuration before composition', () => {
  for (const patch of [{ origin: 'http://localhost' }, { origin: 'https://pilot.example/' }, { origin: 'https://user@pilot.example' }, { tls: null }, { expiration: 0 }, { secret: 'short' }, { encryptionKey: new Uint8Array(31) }, { pool: {} }, { factories: {} }, { webhookStatus: 'verified' }, { processReceipt: true }, { providerOrigin: 'https://evil.example' }]) {
    const f = fixture(); assert.throws(() => createSandboxPilot({ ...f.config, ...patch }), TypeError); assert.equal(f.seen.runtime, undefined);
  }
});
