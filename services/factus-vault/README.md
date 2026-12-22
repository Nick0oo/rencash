# Factus Sandbox credential storage

`createPostgresFactusAdapters({ pool, encryptionKey })` provides the existing server-only `vault` and `repository` ports. Supply a 32-byte cryptographically generated key from the server's secret manager. Never use the database as the key store. This draft accepts a single key; it does not implement key rotation, key recovery, or orphan cleanup. Stable key management and backups are required before storing real credentials.

Apply `db/settings.sql` after the `rencash` merchant-access migration in an authorized database. Grant the runtime only the table permissions it needs: read/insert sealed versions, and read/insert/update settings metadata. Do not expose the schema to clients or grant update/delete for sealed versions to the runtime. Never pass credentials to the application anywhere except through authenticated, write-only HTTPS onboarding.

The database stores immutable sealed credentials, merchant- and reference-bound authenticated encryption, and compare-and-swap settings metadata. The API using these ports still owns tenant authorization, provider checks, webhook status, audit policy and secure transport. Secrets left unreferenced by a concurrent update are not automatically removed.

Run `node --test services/factus-vault/test/adapters.test.mjs` for offline adapter checks.
