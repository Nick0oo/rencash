import test from 'node:test';
import assert from 'node:assert/strict';
import * as composition from '../src/compose.mjs';

test('exposes handler composition independently of Node HTTPS creation', () => {
  assert.equal(typeof composition.createSandboxHandlers, 'function');
});

test('composes the original ports without TLS or a Node server factory', () => {
  const fn = () => {}; const methods = names => Object.fromEntries(names.map(name => [name, fn]));
  const merchant = () => new Response('merchant'), factus = () => new Response('factus'), processReceipt = () => {};
  let merchantOptions;
  const factories = {
    createPilotRuntime: () => ({ merchant: methods(['register', 'signIn', 'verifySession', 'revokeSession', 'memberships']) }),
    createPostgresFactusAdapters: () => ({ vault: methods(['get', 'put']), repository: methods(['read', 'replace']) }),
    createFactusSandboxGateway: () => methods(['authenticate', 'createCollection', 'getCollection']),
    createFactusPorts: () => methods(['factusStatus', 'saveCredentials', 'checkFactus']),
    createCollections: () => methods(['createCollection', 'getCollection', 'listCollections', 'summarizeCollections']),
    createPostgresWebhookStore: () => methods(['rotate', 'findEndpoint', 'saveReceipt']),
    createFactusWebhook: () => ({ handle: factus, issueWebhook: fn }),
    createMerchantHttp: options => (merchantOptions = options, merchant),
  };
  const options = { origin: 'https://pilot.example', pool: methods(['query', 'connect']), secret: 's'.repeat(32), encryptionKey: new Uint8Array(32), expiration: 30, factories, processReceipt };
  assert.deepEqual(composition.createSandboxHandlers(options), { merchant, factus, processReceipt });
  assert.equal(merchantOptions.origin, options.origin);
  assert.equal(typeof merchantOptions.ports.issueWebhook, 'function');
  assert.equal(merchantOptions.ports.summarizeCollections, fn);
  assert.throws(() => composition.createSandboxHandlers({ ...options, tls: {} }), TypeError);
});
