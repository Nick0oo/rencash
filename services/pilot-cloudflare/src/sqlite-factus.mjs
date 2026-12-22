import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createFactusAdapters } from '../../factus-vault/src/adapters.mjs';

function initialize(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS factus_secret_versions (
    merchant_id TEXT NOT NULL, secret_ref TEXT NOT NULL, encrypted BLOB NOT NULL,
    PRIMARY KEY (merchant_id, secret_ref)
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS factus_settings (
    merchant_id TEXT PRIMARY KEY NOT NULL, version TEXT NOT NULL, secret_ref TEXT NOT NULL,
    connection TEXT NOT NULL CHECK (connection IN ('not_checked', 'connected', 'failed')),
    FOREIGN KEY (merchant_id, secret_ref) REFERENCES factus_secret_versions (merchant_id, secret_ref)
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS factus_webhook_endpoints (
    merchant_id TEXT PRIMARY KEY NOT NULL, endpoint_id TEXT UNIQUE NOT NULL,
    key_digest BLOB NOT NULL CHECK (length(key_digest) = 32), generation TEXT NOT NULL
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS factus_webhook_receipts (
    id TEXT PRIMARY KEY NOT NULL, merchant_id TEXT NOT NULL, generation TEXT NOT NULL,
    reference_code TEXT NOT NULL, amount TEXT NOT NULL,
    received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, processed_at TEXT,
    UNIQUE (merchant_id, generation, reference_code, amount)
  )`);
  sql.exec(`CREATE INDEX IF NOT EXISTS factus_pending ON factus_webhook_receipts (received_at, id)
    WHERE processed_at IS NULL`);
}

// Bind exactly the bytes of a Buffer, excluding its backing allocator's other data.
const blob = bytes => Uint8Array.from(bytes).buffer;

export function createSqliteFactus({ sql, encryptionKey }) {
  const rows = (query, ...args) => sql.exec(query, ...args).toArray();
  const { repository, vault } = createFactusAdapters({ encryptionKey, storage: {
    insertSecret(tenant, ref, encrypted) {
      return rows(`INSERT INTO factus_secret_versions (merchant_id, secret_ref, encrypted)
        VALUES (?, ?, ?) RETURNING secret_ref`, tenant, ref, blob(encrypted)).length === 1;
    },
    readSecret(tenant, ref) {
      const [row] = rows('SELECT encrypted FROM factus_secret_versions WHERE merchant_id = ? AND secret_ref = ?', tenant, ref);
      return row ? Buffer.from(row.encrypted) : null;
    },
    readSettings(tenant) {
      return rows('SELECT version, secret_ref, connection FROM factus_settings WHERE merchant_id = ?', tenant)[0];
    },
    replaceSettings(tenant, version, ref, connection, expected) {
      const changed = expected === null
        ? rows(`INSERT INTO factus_settings (merchant_id, version, secret_ref, connection)
            VALUES (?, ?, ?, ?) ON CONFLICT (merchant_id) DO NOTHING RETURNING version`, tenant, version, ref, connection)
        : rows(`UPDATE factus_settings SET version = ?, secret_ref = ?, connection = ?
            WHERE merchant_id = ? AND version = ? RETURNING version`, version, ref, connection, tenant, expected);
      return changed.length === 1;
    },
  } });
  initialize(sql);

  const store = {
    async rotate({ merchantId, endpointId, keyDigest }) {
      const [row] = rows(`INSERT INTO factus_webhook_endpoints (merchant_id, endpoint_id, key_digest, generation)
        VALUES (?, ?, ?, ?) ON CONFLICT (merchant_id) DO UPDATE
        SET key_digest = excluded.key_digest, generation = excluded.generation
        RETURNING endpoint_id`, merchantId, endpointId, blob(keyDigest), randomUUID());
      return { endpointId: row.endpoint_id };
    },
    async findEndpoint(endpointId) {
      const [row] = rows('SELECT key_digest FROM factus_webhook_endpoints WHERE endpoint_id = ?', endpointId.toLowerCase());
      return row ? { keyDigest: Buffer.from(row.key_digest) } : null;
    },
    async saveReceipt({ endpointId, keyDigest, referenceCode, amount }) {
      // Recheck after the request body was read. Synchronous DO SQL cannot interleave with rotation.
      const [row] = rows(`SELECT merchant_id, generation, key_digest FROM factus_webhook_endpoints
        WHERE endpoint_id = ?`, endpointId.toLowerCase());
      if (!row || keyDigest.length !== 32 || !timingSafeEqual(Buffer.from(row.key_digest), keyDigest)) return false;
      rows(`INSERT INTO factus_webhook_receipts (id, merchant_id, generation, reference_code, amount)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT (merchant_id, generation, reference_code, amount) DO NOTHING`,
      randomUUID(), row.merchant_id, row.generation, referenceCode, amount);
      return true;
    },
    async getReceipt(id) {
      const [row] = rows(`SELECT id, merchant_id, generation, reference_code, amount FROM factus_webhook_receipts
        WHERE id = ? AND processed_at IS NULL`, id);
      return row ? { id, merchantId: row.merchant_id, generation: row.generation, referenceCode: row.reference_code, amount: row.amount } : null;
    },
    async listPending(limit) {
      return rows(`SELECT r.id FROM factus_webhook_receipts r JOIN factus_webhook_endpoints e USING (merchant_id, generation)
        WHERE r.processed_at IS NULL ORDER BY r.received_at, r.id LIMIT ?`, limit).map(row => row.id);
    },
    async completeReceipt(receipt) {
      return rows(`UPDATE factus_webhook_receipts SET processed_at = CURRENT_TIMESTAMP
        WHERE id = ? AND merchant_id = ? AND generation = ? AND reference_code = ? AND amount = ?
        AND processed_at IS NULL AND EXISTS (SELECT 1 FROM factus_webhook_endpoints WHERE merchant_id = ? AND generation = ?)
        RETURNING id`, receipt.id, receipt.merchantId, receipt.generation, receipt.referenceCode, receipt.amount,
      receipt.merchantId, receipt.generation).length === 1;
    },
    async webhookStatus(merchantId) {
      // Derive verification from completed receipts, so rotating keys resets status atomically.
      const verified = rows(`SELECT 1 FROM factus_webhook_receipts r JOIN factus_webhook_endpoints e USING (merchant_id, generation)
        WHERE e.merchant_id = ? AND r.processed_at IS NOT NULL LIMIT 1`, merchantId);
      return verified.length ? 'verified' : 'unknown';
    },
  };
  return { repository, vault, store };
}
