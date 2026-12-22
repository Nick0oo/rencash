import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const config = JSON.parse(readFileSync(new URL('../../../wrangler.jsonc', import.meta.url), 'utf8'));
const gateway = readFileSync(new URL('../../factus-sandbox/src/gateway.mjs', import.meta.url), 'utf8');

test('the deployed Workers runtime can authenticate, validate a QR and reject a provider redirect', async (t) => {
  const calls = [];
  const qr =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'factus-check',
          modules: true,
          compatibilityDate: config.compatibility_date,
          compatibilityFlags: config.compatibility_flags,
          script:
            gateway +
            `
      export default {
        async fetch() {
          const client = createFactusSandboxGateway();
          const credentials = {email:'fixture@example.test', password:'fake-password'};
          const token = await client.authenticate(credentials);
          const record = await client.getCollection({ token, referenceCode: 'fixture' });
          let rejected = false;
          const cached = await client.authenticate(credentials);
          try { await client.authenticate(credentials, { refresh: true }); } catch { rejected = true; }
          return Response.json({qr:record.qr, reused:cached === token, rejected});
        }
      };
    `,
          outboundService: async (request) => {
            calls.push(request.url);
            if (calls.length === 1) return Response.json({ token: 'test-token' });
            if (calls.length === 2) {
              assert.equal(request.headers.get('authorization'), 'Bearer test-token');
              return Response.json({
                status: 'success',
                data: {
                  reference_code: 'fixture',
                  amount: '10000.00',
                  status: 'ready',
                  qr,
                  qr_expires_at: null,
                  collected_at: null,
                },
              });
            }
            return Response.redirect('https://example.test/should-not-follow', 307);
          },
        },
      ],
    }),
  );
  t.after(() => mf.dispose());
  const response = await mf.dispatchFetch('https://shop.example.test');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { qr, reused: true, rejected: true });
  const origin = 'https://pay-api-sandbox.factus.com.co';
  assert.deepEqual(calls, [origin + '/auth', origin + '/v1/collections/fixture', origin + '/auth']);
});
