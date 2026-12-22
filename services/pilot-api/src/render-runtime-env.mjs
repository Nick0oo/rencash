import { renderConfig } from './render-config.mjs';

try {
  const { appEnv } = renderConfig(process.env);
  process.stdout.write(`${appEnv.DATABASE_URL} ${appEnv.VAULT_KEY_HEX}`);
} catch {
  console.error('Invalid Render configuration');
  process.exitCode = 1;
}
