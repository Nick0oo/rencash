# Factus Sandbox gateway

Node 24+ adapter for `https://pay-api-sandbox.factus.com.co`. Import `createFactusSandboxGateway` from `src/gateway.mjs`; the default uses Node's HTTPS fetch. The optional `fetch` injection is for isolated tests, not a configurable product endpoint. Keep this module, credentials and tokens on the server.

- `authenticate({ email, password })` returns the bearer token.
- `createCollection({ token, referenceCode, amount, expiration })` sends a single POST, accepting either 200 or 201 without inferring whether usage is new. Persist a unique stable reference per durable attempt before calling; after an ambiguous failure reconcile using `getCollection` rather than retrying the POST.
- `getCollection({ token, referenceCode })` reads the named collection. Both collection operations return validated provider fields, including the exact QR data URI, or throw a sanitized error. A ready collection requires a bounded PNG data URI with a complete chunk structure, CRCs and image data. This rejects truncated or corrupted payloads without decoding the pixels, validating that the image encodes a scannable QR, or authenticating the image separately from the provider response.

Amounts are COP from 1000 through 12100000 inclusive, at most two decimal places; pass a decimal string (or a finite number representable in that form). The wire amount is a two-decimal string and expiration is a decimal string converted from an integer between 1 and 525600. The provider documentation conflicts on string versus numeric JSON representations; acceptance of this choice, the expiration unit and range remain **unverified** pending an authorized real sandbox check. Do not interpret it as a provider-confirmed contract.

Requests reject redirects, have a 10-second deadline and a 256 KiB response limit, and never retry automatically. Errors contain no provider body or authentication material. No live sandbox test has been performed. Integration must provide secure onboarding, encrypted credential storage, authorization and provider reconciliation separately.

Run isolated tests: `node --test services/factus-sandbox/test/gateway.test.mjs`.
