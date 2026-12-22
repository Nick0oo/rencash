import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { packageApk } from './package-apk.mjs';
import { buildWeb } from './build-web.mjs';

const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
const wrangler = 'node_modules/wrangler/bin/wrangler.js';
const dry = process.argv.includes('--dry-run');
const cmd = (args, capture = false) =>
  execFileSync(process.execPath, [wrangler, ...args], {
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'ignore'] : 'inherit',
    env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
  });
function readAuth(args) {
  try {
    return JSON.parse(cmd([...args, '--json'], true));
  } catch {
    throw Error('Inicia sesión con pnpm exec wrangler login.');
  }
}
const account =
  process.env.CLOUDFLARE_ACCOUNT_ID ||
  (() => {
    const accounts = readAuth(['whoami']).accounts;
    if (accounts?.length !== 1) throw Error('Elige la cuenta con CLOUDFLARE_ACCOUNT_ID.');
    return accounts[0].id;
  })();
if (!/^[a-f0-9]{32}$/i.test(account)) throw Error('Cuenta inválida.');
process.env.CLOUDFLARE_ACCOUNT_ID = account;
const token = process.env.CLOUDFLARE_API_TOKEN || readAuth(['auth', 'token']).token;
async function read(path, allowMissing = false) {
  const response = await fetch(
    'https://api.cloudflare.com/client/v4/accounts/' + account + '/workers/' + path,
    {
      headers: { authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    },
  );
  const result = await response.json();
  if (allowMissing && response.status === 404 && result.errors?.some((e) => e.code === 10007)) return null;
  if (!response.ok || !result.success)
    throw Error(
      'Cloudflare no pudo consultar ' +
        path +
        ' (' +
        response.status +
        '). Revisa permisos y el subdominio workers.dev.',
    );
  return result.result;
}
const { subdomain } = await read('subdomain');
if (!subdomain) throw Error('Activa tu subdominio workers.dev primero.');
const { name } = config;
const origin = 'https://' + name + '.' + subdomain + '.workers.dev';
const settings = await read('scripts/' + name + '/settings', true);
const args = ['deploy', '--config', 'wrangler.jsonc', '--var', 'RENCASH_ORIGIN:' + origin, '--no-autoconfig'];
if (settings) {
  if (!dry && settings.bindings.some((binding) => binding.name === 'REGISTRY'))
    throw Error('Este Worker tiene recursos adicionales. Usa su configuración de despliegue original.');
  const store = settings.bindings.find((binding) => binding.name === 'STORE');
  const key = settings.bindings.find((binding) => binding.name === 'VAULT_KEY_HEX');
  if (store?.class_name !== 'RencashStore' || key?.type !== 'secret_text')
    throw Error('El nombre está ocupado o falta la clave original. No se ha modificado el Worker.');
} else if (!dry) {
  const directory = join(homedir(), '.rencash', account);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, name + '.json');
  if (!existsSync(file))
    writeFileSync(file, JSON.stringify({ VAULT_KEY_HEX: randomBytes(32).toString('hex') }), {
      mode: 0o600,
      flag: 'wx',
    });
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (Object.keys(data).length !== 1 || !/^[a-f0-9]{64}$/i.test(data.VAULT_KEY_HEX))
    throw Error('Clave local inválida.');
  args.push('--secrets-file', file);
  console.log('Respalda en privado la clave de ' + file);
}
if (dry) args.push('--dry-run');
const web = config.assets.directory;
buildWeb(web);
const apkFlag = process.argv.indexOf('--apk');
const apk = apkFlag > 0 ? packageApk(process.argv[apkFlag + 1], web) : null;
cmd(args);
if (!dry) {
  console.log('Rencash · ' + origin + '/ingresar');
  if (apk) console.log('Android · ' + origin + apk);
}
