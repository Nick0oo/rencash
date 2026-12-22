import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Each hosted frontend reaches its API through the same origin.
export function buildWeb(directory) {
  execFileSync(
    process.execPath,
    ['node_modules/expo/bin/cli', 'export', '--platform', 'web', '--clear', '--max-workers', '2', '--output-dir', directory],
    {
      stdio: 'inherit',
      env: { ...process.env, CI: '1', EXPO_NO_DOTENV: '1' },
    },
  );
  for (const file of ['LICENSE', 'NOTICE']) copyFileSync(file, join(directory, file + '.txt'));
}

if (import.meta.main) {
  buildWeb(JSON.parse(readFileSync('wrangler.jsonc', 'utf8')).assets.directory);
}
