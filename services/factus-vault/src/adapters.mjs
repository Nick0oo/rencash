import { createCipheriv, createDecipheriv, createSecretKey, randomBytes, randomUUID } from 'node:crypto';

const envelopeVersion = 1;
const algorithm = 'aes-256-gcm';
const nonceSize = 12;
const tagSize = 16;
const headerSize = 1 + nonceSize + tagSize;
const maximumEnvelope = 8192;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const credentialFailure = () => new Error('Factus credentials unavailable');
const settingsFailure = () => new Error('Factus settings unavailable');
const context = (merchantId, ref) => Buffer.from(`rencash/factus/sandbox/${envelopeVersion}/${merchantId}/${ref}`, 'utf8');

function uuid(value, failure) {
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw failure();
  return value.toLowerCase();
}

function validateCredentials(value) {
  const { email, password } = value ?? {};
  if (typeof email !== 'string' || !email.trim() || email.length > 254 || typeof password !== 'string' || !password || password.length > 1024) {
    throw new Error('Invalid Factus credentials');
  }
  return { email, password };
}

/** Server only. The configured 256-bit key is supplied separately from the database. */
export function createFactusAdapters({ storage, encryptionKey }) {
  if (!(encryptionKey instanceof Uint8Array) || encryptionKey.byteLength !== 32) throw new TypeError('Expected a 256-bit key');
  const key = createSecretKey(encryptionKey);

  return {
    vault: {
      async put(merchantId, input) {
        const tenant = uuid(merchantId, credentialFailure);
        const credentials = validateCredentials(input);
        const ref = randomUUID();
        try {
          const nonce = randomBytes(nonceSize);
          const cipher = createCipheriv(algorithm, key, nonce, { authTagLength: tagSize });
          cipher.setAAD(context(tenant, ref));
          const payload = Buffer.concat([cipher.update(JSON.stringify(credentials), 'utf8'), cipher.final()]);
          const encrypted = Buffer.concat([Buffer.from([envelopeVersion]), nonce, cipher.getAuthTag(), payload]);
          if (encrypted.length > maximumEnvelope) throw credentialFailure();
          if (!await storage.insertSecret(tenant, ref, encrypted)) throw credentialFailure();
          return ref;
        } catch { throw credentialFailure(); }
      },
      async get(merchantId, secretRef) {
        const tenant = uuid(merchantId, credentialFailure);
        const ref = uuid(secretRef, credentialFailure);
        try {
          const encrypted = await storage.readSecret(tenant, ref);
          if (!Buffer.isBuffer(encrypted) || encrypted.length <= headerSize || encrypted.length > maximumEnvelope || encrypted[0] !== envelopeVersion) throw credentialFailure();
          const decipher = createDecipheriv(algorithm, key, encrypted.subarray(1, 1 + nonceSize), { authTagLength: tagSize });
          decipher.setAAD(context(tenant, ref));
          decipher.setAuthTag(encrypted.subarray(1 + nonceSize, headerSize));
          const plain = Buffer.concat([decipher.update(encrypted.subarray(headerSize)), decipher.final()]);
          try { return validateCredentials(JSON.parse(plain.toString('utf8'))); }
          finally { plain.fill(0); }
        } catch { throw credentialFailure(); }
      },
    },
    repository: {
      async read(merchantId) {
        const tenant = uuid(merchantId, settingsFailure);
        try {
          const row = await storage.readSettings(tenant);
          if (!row) return null;
          const { version, secret_ref, connection } = row;
          return { version, secretRef: secret_ref, connection };
        } catch { throw settingsFailure(); }
      },
      async replace(merchantId, expectedVersion, next) {
        const tenant = uuid(merchantId, settingsFailure);
        const version = uuid(next?.version, settingsFailure);
        const ref = uuid(next?.secretRef, settingsFailure);
        if (!['not_checked', 'connected', 'failed'].includes(next.connection)) throw settingsFailure();
        try {
          const expected = expectedVersion === null ? null : uuid(expectedVersion, settingsFailure);
          return await storage.replaceSettings(tenant, version, ref, next.connection, expected);
        } catch { throw settingsFailure(); }
      },
    },
  };
}

export function createPostgresFactusAdapters({ pool, encryptionKey }) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('Expected a PostgreSQL pool');
  return createFactusAdapters({ encryptionKey, storage: {
    async insertSecret(tenant, ref, encrypted) {
      const result = await pool.query('INSERT INTO rencash.factus_secret_versions (merchant_id, secret_ref, encrypted) VALUES ($1, $2, $3)', [tenant, ref, encrypted]);
      return result.rowCount === 1;
    },
    async readSecret(tenant, ref) {
      const result = await pool.query('SELECT encrypted FROM rencash.factus_secret_versions WHERE merchant_id = $1 AND secret_ref = $2', [tenant, ref]);
      return result.rows.length === 1 ? result.rows[0].encrypted : null;
    },
    async readSettings(tenant) {
      const { rows } = await pool.query('SELECT version, secret_ref, connection FROM rencash.factus_settings WHERE merchant_id = $1', [tenant]);
      return rows[0];
    },
    async replaceSettings(tenant, version, ref, connection, expected) {
      const args = [tenant, version, ref, connection];
      const result = expected === null
        ? await pool.query('INSERT INTO rencash.factus_settings (merchant_id, version, secret_ref, connection) VALUES ($1, $2, $3, $4) ON CONFLICT (merchant_id) DO NOTHING', args)
        : await pool.query('UPDATE rencash.factus_settings SET version = $2, secret_ref = $3, connection = $4 WHERE merchant_id = $1 AND version = $5', [...args, expected]);
      return result.rowCount === 1;
    },
  } });
}
