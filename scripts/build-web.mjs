import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Each hosted frontend reaches its API through the same origin.
export function buildWeb(directory) {
  execFileSync(
    process.execPath,
    ['node_modules/expo/bin/cli', 'export', '--platform', 'web', '--clear', '--max-workers', '2', '--output-dir', directory],
    {
      stdio: 'inherit',
      env: { ...process.env, CI: '1', EXPO_PUBLIC_RENCASH_API_ORIGIN: '', EXPO_NO_DOTENV: '1' },
    },
  );
}

if (import.meta.main) {
  buildWeb(JSON.parse(readFileSync('wrangler.jsonc', 'utf8')).assets.directory);
}
