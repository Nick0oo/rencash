import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Static assets have a per-file size limit. Publish immutable segments and
// stream them as a single signed download. Only include an explicitly selected APK.
export function packageApk(path, directory) {
  const apk = readFileSync(path);
  if (apk.readUInt32LE(0) !== 0x04034b50 || !apk.includes('APK Sig Block 42'))
    throw Error('Expected a signed APK');
  const hash = createHash('sha256').update(apk).digest('hex');
  const folder = join(directory, '_android', hash);
  mkdirSync(folder, { recursive: true });
  const size = 20 * 1024 * 1024;
  let parts = 0;
  for (let i = 0; i < apk.length; i += size) {
    writeFileSync(join(folder, parts++ + '.bin'), apk.subarray(i, i + size));
  }
  writeFileSync(join(folder, 'release.json'), JSON.stringify({ parts, bytes: apk.length }));
  return '/android/' + hash + '/Rencash.apk';
}
