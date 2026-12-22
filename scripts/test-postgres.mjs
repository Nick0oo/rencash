import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const temp = resolve(tmpdir());
const home = mkdtempSync(join(temp, 'rencash-test-'));
const password = randomBytes(24).toString('hex');
const env = { ...process.env, PGPASSWORD: password };
const clusters = [];

function run(command, args, options = {}) {
  const child = spawnSync(command, args, { cwd: root, env, stdio: 'inherit', ...options });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(command + ' failed');
}

async function freePort() {
  const probe = createServer();
  await new Promise((done, fail) => probe.once('error', fail).listen(0, '127.0.0.1', done));
  const { port } = probe.address();
  await new Promise(done => probe.close(done));
  return [55443, 55449].includes(port) ? freePort() : port;
}

async function fixture(name) {
  const data = join(home, name);
  run('initdb', ['-D', data, '-U', 'fixture', '-A', 'scram-sha-256',
    '--pwfile=' + join(home, 'password'), '--no-locale', '--encoding=UTF8'], { stdio: ['ignore', 'ignore', 'inherit'] });
  const port = await freePort();
  clusters.push(data);
  run('pg_ctl', ['start', '-D', data, '-l', join(home, name + '.log'), '-o', '-p ' + port + ' -h 127.0.0.1', '-w']);
  return String(port);
}

try {
  writeFileSync(join(home, 'password'), password, { mode: 0o600 });
  const accessPort = await fixture('access');
  run('psql', ['-X', '-w', '-h', '127.0.0.1', '-p', accessPort, '-U', 'fixture', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
    '-f', 'db/migrations/001_pilot_access.sql', '-f', 'tests/postgres/pilot-access.test.sql']);
  env.RENCASH_REGISTRATION_FIXTURE_PORT = await fixture('registration');
  env.RENCASH_DAILY_REPORT_FIXTURE_PORT = await fixture('daily-report');
  run(process.execPath, ['--test', 'tests/*.test.mjs', 'services/*/test/*.test.mjs']);
} finally {
  let stopped = true;
  for (const data of clusters) {
    const status = spawnSync('pg_ctl', ['status', '-D', data], { stdio: 'ignore' }).status;
    if (status === 3) continue;
    try { run('pg_ctl', ['stop', '-D', data, '-m', 'fast', '-w']); }
    catch { stopped = false; }
  }
  if (!stopped) throw new Error('Check temporary PostgreSQL instances in ' + home);
  if (dirname(home) === temp) rmSync(home, { recursive: true, maxRetries: 3 });
}
