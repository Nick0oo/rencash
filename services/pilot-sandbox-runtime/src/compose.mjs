import { createFactusAuthenticator } from '../../factus-sandbox/src/gateway.mjs';

const factoryNames = ['createPilotRuntime', 'createPostgresFactusAdapters', 'createFactusSandboxGateway', 'createFactusPorts', 'createCollections', 'createPostgresWebhookStore', 'createFactusWebhook', 'createMerchantHttp', 'createPilotHttpsServer'];
const requireMethods = (value, names) => {
  if (!value || names.some(name => typeof value[name] !== 'function')) throw new TypeError('Invalid composition dependency');
  return value;
};

// Factories are trusted server-side imports, never request or environment input.
function compose(options = {}, nodeServer = false) {
  const allowed = ['pool', 'secret', 'encryptionKey', 'origin', 'tls', 'expiration', 'factories', 'webhookStatus', 'processReceipt'];
  if (!options || typeof options !== 'object' || Object.keys(options).some(key => !allowed.includes(key))) throw new TypeError('Invalid configuration');
  const { pool, secret, encryptionKey, origin, tls, expiration, factories, webhookStatus, processReceipt } = options;
  let url;
  try { url = new URL(origin); } catch { throw new TypeError('Invalid HTTPS origin'); }
  if (typeof origin !== 'string' || url.protocol !== 'https:' || url.origin !== origin || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new TypeError('Invalid HTTPS origin');
  requireMethods(pool, ['query', 'connect']);
  requireMethods(factories, nodeServer ? factoryNames : factoryNames.filter(name => name !== 'createPilotHttpsServer'));
  if (typeof secret !== 'string' || secret.length < 32 || !(encryptionKey instanceof Uint8Array) || encryptionKey.byteLength !== 32 || (nodeServer && (!tls || typeof tls !== 'object' || Array.isArray(tls))) || (!nodeServer && tls !== undefined) || !Number.isInteger(expiration) || expiration < 1 || expiration > 525600 || (webhookStatus !== undefined && typeof webhookStatus !== 'function') || (processReceipt !== undefined && typeof processReceipt !== 'function')) throw new TypeError('Invalid configuration');

  const runtime = factories.createPilotRuntime({ pool, secret, origin });
  const merchant = requireMethods(runtime.merchant, ['register', 'signIn', 'verifySession', 'revokeSession', 'memberships']);
  const adapters = factories.createPostgresFactusAdapters({ pool, encryptionKey });
  const vault = requireMethods(adapters?.vault, ['get', 'put']);
  const repository = requireMethods(adapters?.repository, ['read', 'replace']);
  // The real Sandbox gateway factory is called with no transport override or origin.
  const gateway = requireMethods(factories.createFactusSandboxGateway(), ['authenticate', 'createCollection', 'getCollection']);
  const provider = createFactusAuthenticator(gateway);
  const collections = requireMethods(factories.createCollections({ pool, gateway, vault, settings: repository, expiration }), ['createCollection', 'getCollection', 'listCollections', 'summarizeCollections']);
  const store = requireMethods(factories.createPostgresWebhookStore({ pool }), ['rotate', 'findEndpoint', 'saveReceipt']);
  const processor = factories.createReceiptProcessor?.({ store, journal: collections });
  const readWebhookStatus = webhookStatus ?? processor?.webhookStatus;
  const settings = requireMethods(factories.createFactusPorts({ pool, repository, vault, provider, ...(readWebhookStatus && { webhookStatus: readWebhookStatus }) }), ['factusStatus', 'saveCredentials', 'checkFactus']);
  const webhook = requireMethods(factories.createFactusWebhook({ origin, store }), ['handle', 'issueWebhook']);
  const merchantHandler = factories.createMerchantHttp({ origin, ports: {
    ...(factories.reports && {
      registerWithDailyReport: merchant.registerWithDailyReport,
      getDailyReport: factories.reports.getDailyReport, putDailyReport: factories.reports.putDailyReport,
      verifyDailyReportCode: factories.reports.verifyDailyReportCode,
      requestDailyReportCode: factories.reports.requestDailyReportCode,
    }),
    register: merchant.register, signIn: merchant.signIn, verifySession: merchant.verifySession, revokeSession: merchant.revokeSession, memberships: merchant.memberships, factusStatus: settings.factusStatus, saveCredentials: settings.saveCredentials, checkFactus: settings.checkFactus, issueWebhook: webhook.issueWebhook, createCollection: collections.createCollection, getCollection: collections.getCollection, listCollections: collections.listCollections, summarizeCollections: collections.summarizeCollections } });
  if (typeof merchantHandler !== 'function') throw new TypeError('Invalid handler');
  return { merchant: merchantHandler, factus: webhook.handle, ...(processReceipt === undefined ? {} : { processReceipt }), ...(processor && { processPendingReceipts: processor.processPendingReceipts }) };
}

export function createSandboxHandlers(options = {}) {
  return compose(options);
}

export function createSandboxPilot(options = {}) {
  const handlers = compose(options, true);
  const server = options.factories.createPilotHttpsServer({ origin: options.origin, tls: options.tls, merchant: handlers.merchant, factus: handlers.factus });
  requireMethods(server, ['close']);
  return { server, ...(handlers.processReceipt === undefined ? {} : { processReceipt: handlers.processReceipt }) };
}
