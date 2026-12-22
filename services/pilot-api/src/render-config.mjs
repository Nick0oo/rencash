export function renderConfig(env) {
  const ownerUrl = new URL(env.DATABASE_OWNER_URL);
  const origin = env.RENCASH_ORIGIN || env.RENDER_EXTERNAL_URL;
  const parsedOrigin = new URL(origin);
  const runtimePassword = env.DATABASE_RUNTIME_PASSWORD;
  const secret = env.AUTH_SECRET || '';
  const vaultKey = env.VAULT_KEY_BASE64 || '';
  if (!['postgres:', 'postgresql:'].includes(ownerUrl.protocol) || !ownerUrl.username ||
      decodeURIComponent(ownerUrl.username) === 'rencash_pilot_runtime' || !ownerUrl.password || !runtimePassword ||
      parsedOrigin.protocol !== 'https:' || parsedOrigin.origin !== origin || secret.length < 32 ||
      !/^[a-z\d+/_-]{43}=?$/i.test(vaultKey)) {
    throw new Error('Invalid Render configuration');
  }

  const runtimeUrl = new URL(ownerUrl);
  runtimeUrl.username = 'rencash_pilot_runtime';
  runtimeUrl.password = encodeURIComponent(runtimePassword);
  return {
    ownerUrl: ownerUrl.href,
    runtimePassword,
    appEnv: {
      AUTH_SECRET: secret,
      DATABASE_URL: runtimeUrl.href,
      RENCASH_ORIGIN: origin,
      VAULT_KEY_HEX: Buffer.from(vaultKey, 'base64').toString('hex'),
    },
  };
}
