import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const android = join(root, 'android')
const windows = process.platform === 'win32'
const edition = process.argv[2] || process.env.RENCASH_EDITION || 'pro'
if (!['pro', 'local', 'libre'].includes(edition)) throw Error('Expected pro, local or libre')
const env = { ...process.env, RENCASH_EDITION: edition, EXPO_NO_DOTENV: '1', NODE_ENV: 'production' }

if (windows && !env.ANDROID_HOME && !env.ANDROID_SDK_ROOT && env.LOCALAPPDATA) {
  env.ANDROID_HOME = join(env.LOCALAPPDATA, 'Android', 'Sdk')
}
if (env.JAVA_HOME) {
  env.JAVA_HOME = resolve(env.JAVA_HOME)
}

function run(command, args, cwd) {
  const child = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  if (child.error) throw child.error
  if (child.status !== 0) {
    throw new Error(`${command} failed with ${child.signal ?? `exit code ${child.status}`}.`)
  }
}

function checkEdition() {
  // Expo config and Gradle manifests are generated separately. Check the merged
  // files so a stale variant or a permission removed by a plugin fails the build.
  const base = join(android, 'app', 'build', 'intermediates')
  const manifest = readFileSync(join(base, 'merged_manifests/release/processReleaseManifest/AndroidManifest.xml'), 'utf8')
  const config = JSON.parse(readFileSync(join(base, 'assets/release/mergeReleaseAssets/app.config'), 'utf8'))
  const id = edition === 'pro' ? 'com.rencash.app' : 'com.rencash.' + edition
  if (config.extra?.edition !== edition || config.android?.package !== id || !manifest.includes('package="' + id + '"')) {
    throw Error('The Android package and Expo edition do not match. Regenerate the native project.')
  }
  for (const entry of [
    'android.permission.CAMERA', 'android.permission.BLUETOOTH_CONNECT',
    'com.rencash.libreengine.LibreNotificationListener', 'com.rencash.libreengine.MailService',
    'com.rencash.librebluetooth.LibreBluetoothService',
  ]) {
    if (manifest.includes('android:name="' + entry + '"') !== (edition === 'libre')) {
      throw Error('Unexpected Android manifest entry for ' + edition + ' (' + entry + '). Regenerate the native project.')
    }
  }
}

try {
  const expo = join(root, 'node_modules', 'expo', 'bin', 'cli')
  if (!existsSync(expo)) throw new Error('Run pnpm install --frozen-lockfile first.')

  const variants = join(root, 'android-variants')
  const marker = join(android, '.rencash-edition')
  if (existsSync(android)) {
    if (!existsSync(marker)) throw Error('The existing android folder is unmanaged. Preserve it outside the project before building variants.')
    const current = readFileSync(marker, 'utf8').trim()
    if (!['pro', 'local', 'libre'].includes(current)) throw Error('Invalid native project marker')
    if (current !== edition) {
      mkdirSync(variants, { recursive: true })
      renameSync(android, join(variants, current))
    }
  }
  const saved = join(variants, edition)
  if (!existsSync(android) && existsSync(saved)) {
    if (readFileSync(join(saved, '.rencash-edition'), 'utf8').trim() !== edition) throw Error('Invalid saved edition')
    renameSync(saved, android)
  }
  if (!existsSync(android)) {
    // Expo prebuild can rewrite the starter scripts and dependency ranges.
    const manifestPath = join(root, 'package.json')
    const manifest = readFileSync(manifestPath)
    try {
      run(process.execPath, [expo, 'prebuild', '--platform', 'android', '--no-install'], root)
      writeFileSync(marker, edition)
    } finally {
      if (!readFileSync(manifestPath).equals(manifest)) writeFileSync(manifestPath, manifest)
    }
  }

  const legal = join(android, 'app', 'src', 'main', 'assets', 'legal')
  mkdirSync(legal, { recursive: true })
  for (const file of ['LICENSE', 'NOTICE']) copyFileSync(join(root, file), join(legal, file + '.txt'))
  if (windows) {
    // CMake 3.31.6 ships with a Ninja version that supports Windows long paths.
    env['ORG_GRADLE_PROJECT_android.cmakeVersion'] ??= '3.31.6'
    // A persistent Gradle file watcher can lock android/ across edition switches.
    run('cmd.exe', ['/d', '/c', '.\\gradlew.bat', ':app:assembleRelease', '--max-workers=2', '--no-daemon', '--no-watch-fs'], android)
  } else {
    run('sh', ['./gradlew', ':app:assembleRelease'], android)
  }

  checkEdition()
  const apk = join(root, 'dist', 'android', 'rencash-' + edition + '.apk')
  mkdirSync(dirname(apk), { recursive: true })
  copyFileSync(join(android, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'), apk)
  if (edition === 'pro') copyFileSync(apk, join(dirname(apk), 'rencash-preview.apk'))
  const table = ['# APK de prueba de Rencash', '', 'Firma de desarrollo. Para pruebas locales en Android.', '',
    '| Edición | SHA-256 |', '| --- | --- |']
  for (const name of ['Libre', 'Local', 'Pro']) {
    const filename = 'rencash-' + name.toLowerCase() + '.apk'
    const path = join(dirname(apk), filename)
    if (!existsSync(path)) continue
    const hash = createHash('sha256').update(readFileSync(path)).digest('hex')
    table.push('| [Rencash ' + name + '](' + filename + ') | `' + hash + '` |')
  }
  writeFileSync(join(dirname(apk), 'ediciones.md'), table.join('\n') + '\n')
  console.log(`\nAPK ready at ${apk}`)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
