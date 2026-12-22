# Local Sandbox pilot

Requires Node 24 and PostgreSQL. Install pinned dependencies with `npm install --prefix services/pilot-api`.

The launcher uses the real fixed-origin Factus Sandbox gateway. There is no mock provider fallback. The app saves encrypted credentials and requires an authenticated merchant session for settings and collections. A persisted collection request is reconciled with its original reference after uncertain provider responses.

## Initialize a fresh isolated database

Run `node services/pilot-api/src/bootstrap.mjs` locally with these environment variables:

- `DATABASE_OWNER_URL`: migration owner connection to a fresh database.
- `DATABASE_URL`: connection to the same database as `rencash_pilot_runtime`, with a new password. Bootstrap creates this restricted role; it must not exist yet.
- `RENCASH_ORIGIN`: canonical public HTTPS origin without trailing slash.
- `AUTH_SECRET`: at least 32 characters, retained for launch.

Bootstrap creates the Better Auth identity schema and the application tables, then restricts the runtime role. The default database starts with no users. Bootstrap refuses reused schemas. Keep credentials, keys, database backups and bootstrap files out of version control.

## Upgrade an existing pilot

Back up the database and retain the vault key. Run `node services/pilot-api/src/migrate.mjs` with the migration owner's `DATABASE_OWNER_URL` before launching the API. This idempotent migration adds notes, creation timestamps and an index for history, and normalizes QR expiry. Legacy records have no known creation time and appear last. The Windows launcher runs this step automatically.

## Start the API

Set `DATABASE_URL`, `RENCASH_ORIGIN`, `AUTH_SECRET`, `VAULT_KEY_HEX` (stable secret 32 bytes as 64 hex characters), and optional `PORT` (8788 default). Run `node services/pilot-api/src/launch.mjs`. Database readiness must pass before listening.

The listener binds to `127.0.0.1`. For a phone test, put a Cloudflare Quick Tunnel on that port and use its HTTPS origin for `RENCASH_ORIGIN`. `/healthz` reports process liveness after successful startup.

`pnpm pilot` runs this setup on Windows. It uses one tunnel for the API, Expo web and Expo Go, with localhost.run as a fallback to Cloudflare. For a manual web setup, export with `npx expo export --platform web --output-dir dist` and set `EXPO_WEB_DIR`. To use Expo Go on the same tunnel, set `EXPO_METRO_PORT` on the API and start Metro on that loopback port. Set `EXPO_PACKAGER_PROXY_URL` on Metro to the public HTTPS origin and enter that origin in the app when prompted.

Merchant onboarding uses `POST /v1/merchant/register`, followed by a separate sign-in. Anyone with the URL can register. The pilot accepts new Factus Sandbox collections from COP 10,000 and asks Factus for a 20-minute QR. After a callback, the launcher queries Factus for the matching paid collection before marking the webhook verified.

Offline checks: `node --test services/pilot-api/test/loopback.test.mjs` plus the respective integrated service test directories. Real PostgreSQL, ingress, phone and Sandbox checks are required to establish end-to-end operation.
